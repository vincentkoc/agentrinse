import { spawn } from "node:child_process";
import { release } from "node:os";
import { fileURLToPath } from "node:url";
import { runBoundedCommand } from "../../core/bounded-command.js";

const format =
  "${Package}\\t${Architecture}\\t${db:Status-Abbrev}\\t${Installed-Size}\\t${Version}\\t" +
  "${Essential}\\t${Protected}\\t${Priority}\\t${Section}\\n";
const guardFile = fileURLToPath(new URL("../../../resources/apt-review.conf", import.meta.url));
const config = ["-c", guardFile, "-o", "Dir::Cache::pkgcache=", "-o", "Dir::Cache::srcpkgcache="];
const id = /^[a-z0-9][a-z0-9+.-]+(?::[a-z0-9][a-z0-9-]*)?$/u;
const arch = /^[a-z0-9][a-z0-9-]*$/u;

export class AptSelectionError extends Error {
  constructor(
    message: string,
    readonly exitCode: 2 | 5 = 2,
  ) {
    super(message);
  }
}

export function aptTarget(input?: string | string[]) {
  if (Array.isArray(input) && input.length > 1)
    throw new AptSelectionError("Select only one package.");
  const target = Array.isArray(input) ? input[0] : input;
  if (target !== undefined && (!id.test(target) || target.length > 255))
    throw new AptSelectionError(
      "Expected one literal Debian package name, optionally followed by :architecture.",
    );
  return target;
}

function requireEvidence(value: unknown): asserts value {
  if (!value) throw new Error("Incomplete APT evidence");
}

function records(text: string) {
  if (!text) return [];
  requireEvidence(text.endsWith("\n"));
  return text.slice(0, -1).split("\n");
}

function inventory(raw: string, native: string) {
  requireEvidence(arch.test(native));
  const installed: Package[] = [];
  const residual = new Set<string>();
  const aliases = new Map<string, Package>();
  for (const line of records(raw)) {
    const row = line.split("\t");
    const [name, cpu, state, size, version, essential, protectedField, priority, section] = row;
    requireEvidence(
      row.length === 9 && name && id.test(name) && !name.includes(":") && cpu && arch.test(cpu),
    );
    const key = name + ":" + cpu;
    requireEvidence(!aliases.has(key) && !residual.has(key));
    if (state === "rc ") {
      residual.add(key);
      continue;
    }
    requireEvidence(
      (state === "ii " || state === "hi ") &&
        version &&
        /^[0-9][a-zA-Z0-9.+:~-]*$/u.test(version) &&
        size !== undefined &&
        /^\d*$/u.test(size) &&
        Number.isSafeInteger(Number(size)) &&
        (essential === "yes" || essential === "no") &&
        (protectedField === "yes" || protectedField === "no"),
    );
    const category = section?.split("/").at(-1) ?? "";
    let guard: Package["guard"];
    if (
      category === "kernel" ||
      /^linux-(?:image|headers|modules|kbuild|tools|signed|base)(?:-|$)/u.test(name)
    )
      guard = "kernel";
    else if (state === "hi ") guard = "held";
    else if (
      essential === "yes" ||
      protectedField === "yes" ||
      priority === "required" ||
      priority === "important"
    )
      guard = "system";
    const pkg = { name, key, version, installedKiB: size ? Number(size) : null, guard, category };
    installed.push(pkg);
    aliases.set(key, pkg);
    if (cpu === native || cpu === "all") {
      requireEvidence(!aliases.has(name));
      aliases.set(name, pkg);
    }
  }
  requireEvidence(installed.length);
  return { installed, aliases, residual };
}

type Package = {
  key: string;
  name: string;
  version: string;
  installedKiB: number | null;
  guard: "held" | "system" | "kernel" | undefined;
  category: string;
};

export async function reviewPackages(
  target: string | undefined,
  redact: boolean,
  old: Set<string> | null | undefined,
  run = runBoundedCommand,
) {
  async function read(tool: string, args: string[]) {
    const result = await run("/usr/bin/" + tool, args, {
      timeoutMs: 15000,
      maxOutputBytes: 4 * 1024 * 1024,
      spawnCommand: (exe, argv, opts) =>
        spawn(exe, argv, {
          ...opts,
          cwd: "/usr/bin",
          env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin", LC_ALL: "C" },
        }),
    });
    requireEvidence(!result.stderr);
    return result.stdout;
  }
  const query = () => read("dpkg-query", ["-W", "-f=" + format]);
  const marks = () => read("apt-mark", [...config, "showauto"]);
  const native = await read("dpkg", ["--print-architecture"]);
  const before = await query();
  const { installed, aliases, residual } = inventory(before, native.trim());
  const requested = target === undefined ? undefined : aliases.get(target);
  const ambiguous = new Set(installed.filter((p) => aliases.get(p.name) !== p).map((p) => p.name));
  if (target !== undefined && (!requested || ambiguous.has(target)))
    throw new AptSelectionError(
      "Select one installed package. Specify :architecture for a multi-arch package.",
    );
  if (requested?.guard)
    throw new AptSelectionError(
      "Refusing to preview removal of a held, system or kernel package.",
      5,
    );
  function resolvePackage(name: string) {
    const pkg = aliases.get(name);
    requireEvidence(pkg);
    return pkg;
  }
  const markedPackages = (text: string) => new Set(records(text).map(resolvePackage));
  const marked = await marks();
  const auto = markedPackages(marked);
  if (old) {
    const manual = markedPackages(await read("apt-mark", [...config, "showmanual"]));
    for (const pkg of installed) requireEvidence(auto.has(pkg) !== manual.has(pkg));
  }
  // apt-get(8) documents Remv/Inst/Conf simulation records. Never parse the localized summary.
  async function simulate(pkg?: Package) {
    const output = await read("apt-get", [
      "--simulate",
      "--no-download",
      "--quiet=2",
      // APT can still write eipp.log.xz during simulations on writable systems.
      "-o",
      "Dir::Log::Planner=",
      ...config,
      ...(pkg ? ["--autoremove", "remove", "--", pkg.key] : ["autoremove"]),
    ]);
    const result = new Set<Package>();
    const breaks = new Set<Package>();
    for (const line of records(output)) {
      // During a cycle APT appends transiently broken dependents: [name:arch ... ].
      const match = /^Remv (\S+) \[([^\]]+)\](?: \[([^\]]+ )\])?$/u.exec(line);
      requireEvidence(match);
      const row = resolvePackage(match[1]!);
      requireEvidence(row.version === match[2] && !result.has(row));
      result.add(row);
      if (match[3])
        for (const name of match[3].slice(0, -1).split(" ")) breaks.add(resolvePackage(name));
    }
    for (const dependent of breaks) requireEvidence(result.has(dependent));
    return result;
  }
  const baseline = await simulate();
  for (const pkg of baseline) requireEvidence(auto.has(pkg));
  const label = (key: string) => (redact ? {} : { package: key });
  let impact;
  if (requested) {
    const combined = await simulate(requested);
    requireEvidence(combined.has(requested));
    for (const pkg of baseline) requireEvidence(combined.has(pkg));
    impact = {
      ...group([...combined].filter((p) => !baseline.has(p))),
      alreadyInAutoremove: baseline.has(requested),
    };
  }
  // Simulations do not take the package database lock.
  requireEvidence((await marks()) === marked && (await query()) === before);
  function group(packages: Package[]) {
    const rows = packages.sort(
      (a, b) => (b.installedKiB ?? -1) - (a.installedKiB ?? -1) || a.key.localeCompare(b.key),
    );
    const total = rows.reduce((sum, p) => sum + (p.installedKiB ?? 0), 0);
    return {
      installedKiB:
        rows.some((p) => p.installedKiB === null) || !Number.isSafeInteger(total) ? null : total,
      packages: rows.map((p) => ({
        ...label(p.key),
        installedKiB: p.installedKiB,
        automatic: auto.has(p),
        ...(p.guard ? { protected: p.guard } : {}),
        ...(p === requested ? { requested: true } : {}),
      })),
    };
  }
  const kernel = release();
  const images = installed.filter((p) => /^linux-image-(?:unsigned-)?\d/u.test(p.name));
  const candidates =
    old &&
    installed.filter(
      (p) =>
        old.has(p.name) &&
        !p.guard &&
        !auto.has(p) &&
        !ambiguous.has(p.name) &&
        !/^(?:firmware|linux)-/u.test(p.name) &&
        !!p.category &&
        !/^(?:libs|libdevel|admin|metapackages|kernel|oldlibs)$/u.test(p.category),
    );
  return {
    actionable: false,
    reclaimableBytes: null,
    autoremove: group([...baseline]),
    impact,
    residualConfig: [...residual].map(label),
    kernelImages: images.map((p) => ({
      ...label(p.key),
      runningImageName:
        p.name === "linux-image-" + kernel ||
        p.name === "linux-image-unsigned-" + kernel ||
        p.name === "linux-image-" + kernel + "-unsigned",
    })),
    oldManual: candidates ? group(candidates) : candidates,
  };
}
