import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

import { sha256Json } from "../../core/digest.js";
import { readProjectFile } from "../../core/project-file.js";
import { writeJsonAtomic } from "../../state/json-file.js";
import { worktreeGit } from "./inventory-command.js";

// Directory events include edits that leave HEAD, the index and the root
// directory's mtime unchanged. No stream is kept alive between previews.
async function directoryHistory(
  roots: string[],
  device: number,
  previous: Snapshot | undefined,
  timeoutMs: number,
) {
  const { default: koffi } = await import("koffi");
  const fs = koffi.load("/System/Library/Frameworks/CoreServices.framework/CoreServices");
  const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const release = cf.func("void CFRelease(void *)");
  const uuid = fs.func("void *FSEventsCopyUUIDForDevice(int)")(device);
  if (!uuid) return;
  const uuidString = cf.func("void *CFUUIDCreateString(void *, void *)")(null, uuid);
  if (!uuidString) {
    release(uuid);
    return;
  }
  const bytes = Buffer.alloc(64);
  const copied = cf.func("bool CFStringGetCString(void *, void *, long, uint32_t)")(
    uuidString,
    bytes,
    bytes.length,
    0x08000100,
  );
  release(uuidString);
  release(uuid);
  if (!copied) return;
  const volume = bytes.toString("hex");
  // Start the next interval before inspecting anything, including this replay.
  const since = Number(fs.func("uint64_t FSEventsGetCurrentEventId()")());
  if (!Number.isSafeInteger(since) || since <= 0) return;
  const checkpoint = { volume, since };
  if (
    !previous ||
    previous.volume !== volume ||
    !Number.isSafeInteger(previous.since) ||
    previous.since <= 0 ||
    previous.since > since
  )
    return { checkpoint };

  const loop = cf.func("void *CFRunLoopGetCurrent()")();
  const mode = koffi.decode(cf.symbol("kCFRunLoopDefaultMode"), "void *");
  const stop = cf.func("void CFRunLoopStop(void *)");
  const list = cf.func("void *CFArrayCreateMutable(void *, long, void *)")(
    null,
    0,
    cf.symbol("kCFTypeArrayCallBacks"),
  );
  const string = cf.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
  const append = cf.func("void CFArrayAppendValue(void *, void *)");
  const fold = (path: string) => path.normalize("NFD").toLowerCase();
  const watched = new Set(roots.map(fold));
  const changed = new Set<string>();
  let complete = false;
  let lost = false;
  const callback = koffi.register(
    (_: unknown, _context: unknown, count: number, paths: bigint, flags: bigint) => {
      try {
        for (let i = 0; i < count; i++) {
          const flag = koffi.decode(flags, i * 4, "uint32_t");
          // MustScanSubDirs, dropped events, wrapped IDs, root or mount changes.
          if (flag & 0xef) lost = true;
          if (flag & 0x10) {
            complete = true;
            continue;
          } // HistoryDone
          const path = fold(koffi.decode(paths, i * 8, "const char *"));
          for (let dir = path; dir !== dirname(dir); dir = dirname(dir))
            if (watched.has(dir)) changed.add(dir);
        }
      } catch {
        lost = true;
      }
      if (complete || lost) stop(loop);
    },
    koffi.pointer(
      koffi.proto("void", ["void *", "void *", "size_t", "void *", "void *", "void *"]),
    ),
  );
  let stream: bigint | null = null;
  let started = false;
  try {
    for (const root of roots) {
      const path = string(null, root, 0x08000100);
      if (!path) return { checkpoint };
      append(list, path);
      release(path);
    }
    // FullHistory replays overlapping events at the checkpoint boundary.
    stream = fs.func(
      "void *FSEventStreamCreate(void *, void *, void *, void *, uint64_t, double, uint32_t)",
    )(null, callback, null, list, previous.since, 0.01, 0x80);
    if (!stream) return { checkpoint };
    fs.func("void FSEventStreamScheduleWithRunLoop(void *, void *, void *)")(stream, loop, mode);
    started = fs.func("bool FSEventStreamStart(void *)")(stream);
    if (started)
      cf.func("int CFRunLoopRunInMode(void *, double, bool)")(mode, timeoutMs / 1000, false);
    if (!complete || lost) return { checkpoint };
    return {
      checkpoint,
      unchanged: (path: string) => watched.has(fold(path)) && !changed.has(fold(path)),
    };
  } finally {
    if (stream) {
      if (started) fs.func("void FSEventStreamStop(void *)")(stream);
      fs.func("void FSEventStreamInvalidate(void *)")(stream);
      fs.func("void FSEventStreamRelease(void *)")(stream);
    }
    koffi.unregister(callback);
    release(list);
  }
}

type Snapshot = { volume: string; since: number; changes: Record<string, string> };

async function stamp(path: string) {
  try {
    const st = await lstat(path, { bigint: true });
    if (st.isSymbolicLink()) throw new Error("indirect preview input");
    return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join("/");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

// Only protected rows use this cache, after the audit and plan have been
// saved. No eligibility, process, provider or reachability result is cached.
export async function previewCache(
  state: string,
  roots: string[],
  timeoutMs: number,
  signal: AbortSignal,
) {
  if (process.platform !== "darwin" || !roots.length || signal.aborted) return;
  try {
    const file = join(state, "worktree-preview.json");
    const device = (await lstat(state)).dev;
    const raw = await readProjectFile(file, device, { maxBytes: 4 * 1024 * 1024 });
    let previous: Snapshot | undefined;
    if (raw) {
      try {
        previous = JSON.parse(raw.toString("utf8"));
      } catch {
        /* cold start */
      }
    }
    const history = await directoryHistory(roots, device, previous, timeoutMs);
    if (!history) return;
    const next: Snapshot = { ...history.checkpoint, changes: {} };
    return {
      async key(path: string, facts: Record<string, unknown>) {
        if (facts.device !== device || signal.aborted || (await realpath(path)) !== path) return;
        const git = (...args: string[]) => worktreeGit(["-C", path, ...args], timeoutMs, signal);
        const [index, common, ...extra] = (
          await git(
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "index",
            "--git-common-dir",
          )
        )
          .trimEnd()
          .split("\n");
        if (!index || !common || extra.length || (await realpath(index)) !== index) return;
        const config = await git("config", "--null", "--name-only", "--list");
        if (
          /(?:^|\0)(?:filter\.|core\.(?:excludesfile|attributesfile|sparsecheckout)|include)/iu.test(
            config,
          )
        )
          return;
        const home = process.env.HOME;
        if (!home) return;
        const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
        const stamps = await Promise.all(
          [
            path,
            index,
            join(path, ".git"),
            join(dirname(index), "config.worktree"),
            join(common, "config"),
            join(common, "info/exclude"),
            join(common, "info/attributes"),
            join(home, ".gitconfig"),
            join(xdg, "git/config"),
            join(xdg, "git/ignore"),
            join(xdg, "git/attributes"),
          ].map(stamp),
        );
        if (!stamps[1]) return;
        return sha256Json([path, facts.head, facts.branch, facts.headTree, index, common, stamps]);
      },
      get(path: string, key: string) {
        const value = history.unchanged?.(path) ? previous?.changes?.[key] : undefined;
        return typeof value === "string" && ["clean", "dirty", "ignored", "hidden"].includes(value)
          ? value
          : undefined;
      },
      set(key: string, value: string) {
        next.changes[key] = value;
      },
      async save() {
        if (!signal.aborted)
          await writeJsonAtomic(file, next, { privateDirectories: [state] }).catch(() => {});
      },
    };
  } catch {
    return;
  }
}
