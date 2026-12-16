import {
  rename,
  chmod,
  mkdir,
  readFile,
  realpath,
  utimes,
  writeFile,
  symlink,
  readdir,
} from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanProviderFiles } from "../../src/commands/clean-provider-files.js";
import { cleanCommandExitCode } from "../../src/commands/clean.js";
import { executeUndoCommand } from "../../src/commands/undo.js";
import * as identity from "../../src/core/process-identity.js";
import * as processes from "../../src/core/provider-processes.js";
import * as ownership from "../../src/core/process-ownership.js";
import * as confirmation from "../../src/commands/confirmation.js";
import { buildProgram } from "../../src/main.js";
import { stateLayout } from "../../src/state/layout.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

async function fixture() {
  const home = await realpath(createFixtureDirectory(join(tmpdir(), "agentrinse-file-clean-")));
  const stateDir = join(home, "state");
  const config = join(home, "config.json");
  const adapters = {
    zed: { enabled: true, root: join(home, "zed") },
    claude: { enabled: true, root: join(home, "claude") },
    openclaw: { enabled: true, root: join(home, "openclaw") },
    hermes: { enabled: true, root: join(home, "hermes") },
    pi: { enabled: true, root: join(home, "pi") },
    gemini: { enabled: true, root: join(home, "gemini") },
    t3: { enabled: true, root: join(home, "t3") },
    cline: { enabled: true, root: join(home, "cline") },
    qwen: { enabled: true, root: join(home, "qwen") },
    goose: { enabled: true, root: join(home, "goose") },
    crush: { enabled: true, root: join(home, "crush") },
    kimi: { enabled: true, root: join(home, "kimi") },
    cursor: { enabled: true, root: join(home, "cursor") },
    grok: { enabled: true, root: join(home, "grok") },
    omp: { enabled: true, root: join(home, "omp") },
    dsh: { enabled: true, root: join(home, "dsh") },
    nanobot: { enabled: true, root: join(home, "nanobot") },
    continue: { enabled: true, root: join(home, "continue") },
    kilo: { enabled: true, root: join(home, "kilo") },
    vibe: { enabled: true, root: join(home, "vibe") },
    deepagents: { enabled: true, root: join(home, "deepagents") },
    opencode: { enabled: true, root: join(home, "opencode") },
  };
  const update = async (extra = {}) =>
    writeFile(config, JSON.stringify({ schemaVersion: 1, adapters, ...extra }));
  await update();
  await writeFile(join(home, ".claude.json"), JSON.stringify({ projects: {} }));
  const old = async (file: string, content: string | Buffer = "old") => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
    await utimes(file, new Date(0), new Date(0));
    return file;
  };
  const zed = await old(join(adapters.zed.root, "logs", "Zed.log.old"));
  const keep = await old(join(adapters.zed.root, "logs", "Zed.log"));
  const debug = await old(join(adapters.claude.root, "debug", "old.txt"));
  const changelog = await old(join(adapters.claude.root, "cache", "changelog.md"));
  const session = await old(join(adapters.claude.root, "projects", "sentinel.jsonl"));
  const snapshot = await old(
    join(adapters.openclaw.root, "cache", "shell-snapshots", "a".repeat(64) + ".sh"),
    "# OpenClaw exec shell snapshot. Generated; do not edit.\ntrue\n",
  );
  const options = { home, stateDir, config, provider: "zed", apply: true, json: true, yes: true };
  const idle = vi
    .spyOn(processes, "inspectProviderProcesses")
    .mockResolvedValue({ status: "idle", pids: [] });
  const handles = vi
    .spyOn(ownership, "findProcessesUsingFile")
    .mockResolvedValue({ status: "idle", matches: [] });
  return {
    options,
    zed,
    keep,
    debug,
    changelog,
    session,
    snapshot,
    update,
    old,
    idle,
    handles,
    layout: stateLayout(stateDir),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe.skipIf(process.platform === "win32")("clean --remove-provider-files", () => {
  it("previews exact filenames without state and frees bytes for just one provider at a time", async () => {
    const { options, zed, keep, debug, changelog, session, snapshot, layout } = await fixture();
    const preview = await cleanProviderFiles({ ...options, yes: false, apply: false });
    expect(JSON.parse(preview.output)).toMatchObject({
      command: "clean",
      status: "ok",
      data: {
        risk: "destructive",
        preview: [{ path: zed, bytes: 3, policyId: "zed.rotated-log" }],
        removed: [],
        reclaimedBytes: 0,
      },
    });
    await expect(readdir(layout.root)).rejects.toMatchObject({ code: "ENOENT" });
    const removed = await cleanProviderFiles(options);
    expect(JSON.parse(removed.output).data).toMatchObject({ removed: [zed], reclaimedBytes: 3 });
    await expect(readFile(zed)).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of [keep, debug, changelog, session])
      expect(await readFile(file, "utf8")).toBe("old");
    const run = removed.run!;
    const journal = JSON.parse(await readFile(join(layout.runs, run.runId + ".json"), "utf8"));
    expect(journal.actions).toMatchObject([{ status: "applied", quarantinedBytes: 3 }]);
    const entry = JSON.parse(
      await readFile(
        join(layout.providerQuarantine, journal.actions[0].quarantineEntryId + ".json"),
        "utf8",
      ),
    );
    expect(entry).toMatchObject({ status: "purged", originalPath: zed, runId: run.runId });
    const claude = await cleanProviderFiles({ ...options, provider: "claude" });
    expect(JSON.parse(claude.output).data.removed.sort()).toEqual([debug, changelog].sort());
    expect(await readFile(session, "utf8")).toBe("old");
    const openclaw = await cleanProviderFiles({ ...options, provider: "openclaw" });
    expect(JSON.parse(openclaw.output).data.removed).toEqual([snapshot]);
    expect(JSON.parse((await cleanProviderFiles(options)).output).data.removed).toEqual([]);
  });

  it("keeps the entire staging run recoverable on a stale action and never purges earlier runs", async () => {
    const { options, debug, changelog, handles } = await fixture();
    handles.mockResolvedValueOnce({ status: "unknown", matches: [], reason: "unavailable" });
    const pending = await cleanProviderFiles({ ...options, provider: "claude" });
    expect(cleanCommandExitCode(pending)).toBe(1);
    expect(JSON.parse(pending.output).data).toMatchObject({ removed: [], reclaimedBytes: 0 });
    expect(pending.run?.actions.map((a) => a.status)).toEqual(["skipped-stale", "applied"]);
    const next = await cleanProviderFiles({ ...options, provider: "claude" });
    expect(JSON.parse(next.output).data.removed).toHaveLength(1);
    const restored = await executeUndoCommand({ ...options, runId: pending.run!.runId });
    expect(restored.entries).toHaveLength(1);
    const original = restored.entries[0]!.originalPath;
    expect([debug, changelog]).toContain(original);
    expect(await readFile(original, "utf8")).toBe("old");
  });

  it("removes only the eligible Hermes Agent file and leaves protected neighbors intact", async () => {
    const { options, old, idle } = await fixture();
    const root = join(options.home, "hermes");
    const target = await old(join(root, "logs/agent.log.2"));
    const keep = await Promise.all(
      [
        "logs/agent.log",
        "logs/agent.log.4",
        "logs/old.log.1",
        "sessions/agent.log.2",
        "state.db",
      ].map((path) => old(join(root, path))),
    );
    const selection = { ...options, provider: "hermes" };
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    expect(await readFile(target, "utf8")).toBe("old");
    idle.mockResolvedValue({ status: "idle", pids: [] });
    const result = await cleanProviderFiles(selection);
    expect(JSON.parse(result.output).data).toMatchObject({ removed: [target], reclaimedBytes: 3 });
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of keep) expect(await readFile(file, "utf8")).toBe("old");
  });

  it("removes only the eligible Pi file and leaves protected neighbors intact", async () => {
    const { options, old, idle } = await fixture();
    const root = join(options.home, "pi");
    const payload = gzipSync("synthetic tool archive");
    const target = await old(join(root, "bin/fd-v10.3.0-x86_64-apple-darwin.tar.gz"), payload);
    const keep = await Promise.all(
      ["bin/fd", "bin/rg", "pi-debug.log", "sessions/old.jsonl", "bin/user.tar.gz"].map((path) =>
        old(join(root, path)),
      ),
    );
    const selection = { ...options, provider: "pi" };
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    expect(await readFile(target)).toEqual(payload);
    idle.mockResolvedValue({ status: "idle", pids: [] });
    const result = await cleanProviderFiles(selection);
    expect(JSON.parse(result.output).data).toMatchObject({
      removed: [target],
      reclaimedBytes: payload.length,
    });
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of keep) expect(await readFile(file, "utf8")).toBe("old");
  });

  it("keeps Pi archive lookalikes without a gzip header", async () => {
    const { options, old } = await fixture();
    const file = await old(join(options.home, "pi", "bin/fd-v10.3.0-x86_64-apple-darwin.tar.gz"));
    const result = await cleanProviderFiles({ ...options, provider: "pi" });
    expect(result.run).toBeUndefined();
    expect(await readFile(file, "utf8")).toBe("old");
  });

  it("removes only the eligible Gemini CLI file and leaves protected neighbors intact", async () => {
    const { options, old, idle } = await fixture();
    vi.spyOn(identity, "probePid").mockReturnValue("dead");
    const root = join(options.home, "gemini");
    const target = await old(join(root, "tmp/background-processes/background-4000001.log"));
    const keep = await Promise.all(
      [
        "tmp/background-processes/custom.log",
        "tmp/background-processes/background-0.log",
        "tmp/project/chats/session.json",
        "tmp/project/logs.json",
        "history/sentinel",
        "settings.json",
      ].map((path) => old(join(root, path))),
    );
    const selection = { ...options, provider: "gemini" };
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    expect(await readFile(target, "utf8")).toBe("old");
    idle.mockResolvedValue({ status: "idle", pids: [] });
    const result = await cleanProviderFiles(selection);
    expect(JSON.parse(result.output).data).toMatchObject({ removed: [target], reclaimedBytes: 3 });
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of keep) expect(await readFile(file, "utf8")).toBe("old");
  });

  it("refuses lookalike diagnostics without the owner's header", async () => {
    const { options, old } = await fixture();
    const target = await old(
      join(
        options.home,
        "dsh",
        "logs/startup-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
      ),
      "manual notes",
    );
    const selection = { ...options, provider: "dsh" };
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    expect(await readFile(target, "utf8")).toBe("manual notes");
  });

  it("leaves numbered Continue files with invalid headers alone", async () => {
    const { options, old } = await fixture();
    const logs = join(options.home, "continue", "logs");
    const files = await Promise.all(
      [
        "personal notes",
        "2024-02-31 11:13:24.423 [e42f0ab3] [info]: startup",
        "2024-01-23 11:13:24.423 [unknown] [info]: startup",
      ].map((content, index) => old(join(logs, `cn${index + 1}.log`), content)),
    );
    expect((await cleanProviderFiles({ ...options, provider: "continue" })).run).toBeUndefined();
    for (const file of files) expect((await readFile(file)).length).toBeGreaterThan(0);
  });

  it("keeps oh-my-pi logs when a PID is live or becomes unverifiable during removal", async () => {
    const { options, old, handles, layout } = await fixture();
    const target = await old(join(options.home, "omp", "logs/omp.2024-02-29.4000001.log"));
    const pid = vi.spyOn(identity, "probePid").mockReturnValue("alive");
    const selection = { ...options, provider: "omp" };
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    expect(pid).toHaveBeenCalledWith(4000001);
    pid.mockReturnValue("dead");
    handles.mockImplementation(async (path) => {
      if (path.endsWith(".payload.purging")) pid.mockReturnValue("unknown");
      return { status: "idle", matches: [] };
    });
    await expect(cleanProviderFiles(selection)).rejects.toThrow(/confirmed inactive/);
    const [name] = (await readdir(layout.providerQuarantine)).filter((file) =>
      file.endsWith(".json"),
    );
    const entry = JSON.parse(await readFile(join(layout.providerQuarantine, name!), "utf8"));
    expect(entry.status).toBe("quarantined");
    await executeUndoCommand({ ...options, runId: entry.runId });
    expect(await readFile(target, "utf8")).toBe("old");
  });

  it("restores a Gemini log when its PID becomes uncertain before permanent removal", async () => {
    const { options, old, handles, layout } = await fixture();
    const target = await old(
      join(options.home, "gemini", "tmp/background-processes/background-4000001.log"),
    );
    const pid = vi.spyOn(identity, "probePid").mockReturnValue("dead");
    handles.mockImplementation(async (path) => {
      if (path.endsWith(".payload.purging")) pid.mockReturnValue("unknown");
      return { status: "idle", matches: [] };
    });

    await expect(cleanProviderFiles({ ...options, provider: "gemini" })).rejects.toThrow(
      /confirmed inactive/,
    );
    const [name] = (await readdir(layout.providerQuarantine)).filter((file) =>
      file.endsWith(".json"),
    );
    const entry = JSON.parse(await readFile(join(layout.providerQuarantine, name!), "utf8"));
    expect(entry.status).toBe("quarantined");
    await executeUndoCommand({ ...options, runId: entry.runId });
    expect(await readFile(target, "utf8")).toBe("old");
  });

  it("retains the log of a live background process after Gemini exits", async () => {
    const { options, old } = await fixture();
    const log = await old(
      join(options.home, "gemini", "tmp", "background-processes", `background-${process.pid}.log`),
    );
    expect((await cleanProviderFiles({ ...options, provider: "gemini" })).run).toBeUndefined();
    expect(await readFile(log, "utf8")).toBe("old");
  });

  it.each([
    {
      provider: "cline",
      relativePath: "logs/cline.log",
      neighbors: [
        "logs/cline.log.1",
        "logs/connectors/slack/cline.log",
        "sessions/cline.log",
        "db/sessions.db",
        "logs/custom.log",
      ],
    },
    {
      provider: "qwen",
      payload: "2026-01-23T06:58:02.011Z [DEBUG] startup",
      relativePath: "debug/3ac474e7-b6bb-407e-b15e-d04afcdcb477.txt",
      neighbors: [
        "debug/notes.txt",
        "debug/backup/3ac474e7-b6bb-407e-b15e-d04afcdcb477.txt",
        "projects/example/chats/session.jsonl",
        "settings.json",
        "workflows/runs/journal.jsonl",
      ],
    },
    {
      provider: "goose",
      relativePath: "logs/cli/2024-01-01/20240101_135425.log",
      neighbors: [
        "logs/cli/2024-01-01/20240101_232200-mcp-dev.log",
        "logs/cli/2024-01-01/notes.log",
        "logs/server/2024-01-01/20240101_135425.log",
        "logs/cli/2024-01-01/20240102_130000.log",
        "logs/cli/2024-01-01/sub/20240101_135425.log",
        "sessions/session.jsonl",
      ],
    },
    {
      provider: "crush",
      relativePath: "logs/crush-2024-01-02T15-04-05.123.log",
      neighbors: [
        "logs/crush.log",
        "logs/crush-panic.log",
        "logs/crush-2024-01-02T15-04-05.123.log.gz",
        "logs/crush-2024-02-30T15-04-05.123.log",
        "logs/crush-2099-01-02T15-04-05.123.log",
        "crush.db",
        "logs/nested/crush-2024-01-02T15-04-05.123.log",
      ],
    },
    {
      provider: "kimi",
      relativePath: "logs/kimi-code.log.1",
      neighbors: [
        "logs/kimi-code.log",
        "logs/kimi.log.1",
        "logs/kimi-code.log.5",
        "logs/kimi-code.log.01",
        "sessions/project/id/logs/kimi-code.log.1",
        "sessions/project/id/context.jsonl",
        "config.toml",
      ],
    },
    {
      provider: "omp",
      relativePath: "logs/omp.2024-02-29.4000001.log",
      neighbors: [
        "logs/omp.2024-02-29.log",
        "logs/omp.2024-02-29.0.log",
        "logs/omp.2024-02-29.4000001.log.gz",
        "logs/omp.2024-02-30.4000001.log",
        "logs/omp.2099-01-01.4000001.log",
        "logs/sub/omp.2024-02-29.4000001.log",
        "agent/sessions/test.jsonl",
      ],
    },
    {
      payload:
        "WARNING: Raw diagnostics may contain configuration or credential values from plugin errors.",
      provider: "dsh",
      relativePath:
        "logs/startup-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
      neighbors: [
        "logs/startup.log",
        "logs/startup-2023-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
        "logs/startup-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-16ed-8299-10f44792079c.log",
        "logs/error-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
        "logs/nested/startup-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
        "sessions/example.jsonl",
        "config.yaml",
      ],
    },
    {
      provider: "nanobot",
      relativePath: "logs/gateway.log.1",
      neighbors: [
        "logs/gateway.log",
        "logs/gateway.abcd1234abcd1234.log",
        "logs/gateway.log.6",
        "logs/gateway.abcd.log.1",
        "logs/gateway.log.01",
        "logs/nanobot.launchd.log",
        "logs/agent.log.1",
        "workspace/sessions/chat.jsonl",
        "workspace/memory/history.jsonl",
      ],
    },
    {
      payload: "2024-01-23 11:13:24.423 [e42f0ab3] [info]: startup",
      provider: "continue",
      relativePath: "logs/cn1.log",
      neighbors: [
        "logs/cn.log",
        "logs/cn0.log",
        "logs/cn01.log",
        "logs/cn1.log.gz",
        "logs/nested/cn1.log",
        "sessions/example.json",
        "config.yaml",
      ],
    },
    {
      provider: "kilo",
      relativePath: "log/2024-01-01T120000.log",
      neighbors: [
        "log/2024-02-01T120000.log",
        "log/2024-02-02T120000.log",
        "log/2024-02-03T120000.log",
        "log/2024-02-04T120000.log",
        "log/2024-02-05T120000.log",
        "log/2024-02-06T120000.log",
        "log/2024-02-07T120000.log",
        "log/2024-02-08T120000.log",
        "log/2024-02-09T120000.log",
        "log/2024-02-10T120000.log",
        "log/dev.log",
        "log/kilo.log",
        "log/.log-history",
        "log/2024-02-30T000000.log",
        "log/2024-01-01T120000.log.1",
        "log/sub/2024-01-01T120000.log",
        "kilo.db",
        "storage/session/chat.json",
      ],
    },
    {
      provider: "vibe",
      relativePath: "logs/vibe.log.1",
      neighbors: [
        "logs/vibe.log",
        "logs/vibe.log.2",
        "logs/vibe.log.01",
        "logs/vibe.log.1.gz",
        "logs/session/vibe.log.1",
        "logs/session/chat/messages.jsonl",
        "config.toml",
        "projects.toml",
      ],
    },
    {
      provider: "deepagents",
      relativePath: "update_logs/20240229-143011-update.log",
      neighbors: [
        "update_logs/20240230-143011-update.log",
        "update_logs/20240229-240000-update.log",
        "update_logs/20240229-143011-update.log.1",
        "update_logs/20240229-143011.log",
        "update_logs/nested/20240229-143012-update.log",
        "update_logs/custom.log",
        "install.log",
        "threads/session.log",
        "update_logs/29990101-000000-update.log",
      ],
    },
    {
      provider: "t3",
      relativePath: "userdata/logs/server.trace.ndjson.1",
      neighbors: [
        "userdata/logs/server.trace.ndjson",
        "userdata/logs/server.trace.ndjson.11",
        "userdata/logs/terminals/run.log",
        "userdata/logs/provider/events.log.1",
        "userdata/statev2.sqlite",
        "dev/logs/server.trace.ndjson.1",
      ],
    },
  ])(
    "removes only eligible $provider files and refuses active owners",
    async ({ provider, relativePath, neighbors, payload = "old" }) => {
      const { options, old, idle } = await fixture();
      const root = join(options.home, provider);
      const target = await old(join(root, relativePath), payload);
      const keep = await Promise.all(neighbors.map((path) => old(join(root, path))));
      const selection = { ...options, provider };
      idle.mockResolvedValue({ status: "busy", pids: [123] });
      expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
        "PROVIDER_ACTIVE",
      );
      expect(await readFile(target, "utf8")).toBe(payload);
      idle.mockResolvedValue({ status: "idle", pids: [] });
      const result = await cleanProviderFiles(selection);
      expect(JSON.parse(result.output).data).toMatchObject({
        removed: [target],
        reclaimedBytes: Buffer.byteLength(payload),
      });
      await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
      for (const file of keep) expect(await readFile(file, "utf8")).toBe("old");
    },
  );

  async function grokFixture() {
    const { options, old, idle, handles, layout } = await fixture();
    const selection = { ...options, provider: "grok" };
    const root = join(options.home, "grok");
    const line =
      '{"timestamp":"2024-02-29T14:02:03.042Z","level":"INFO","fields":{"message":"process started"},"target":"xai_grok_instrumentation"}\n';
    const target = await old(join(root, "logs", "instrumentation.log"), line);
    const launcher = join(root, "bin", "grok");
    async function install(revision: string) {
      await mkdir(dirname(launcher), { recursive: true });
      await writeFile(
        launcher,
        '#!/bin/sh\n[ "$1" = --version ] || exit 1\necho \'grok 0.2.112 (' +
          revision +
          ") [stable]'\n",
      );
      await chmod(launcher, 0o700);
    }
    return { selection, old, root, line, target, idle, handles, layout, install };
  }

  it("requires the pinned Grok revision and its default structured instrumentation log", async () => {
    const { selection, old, root, line, target, idle, install } = await grokFixture();
    const keep = await Promise.all(
      [
        "logs/instrumentation.trace.json",
        "logs/unified.jsonl",
        "logs/other.log",
        "logs/archive/instrumentation.log",
        "sessions/example.jsonl",
        "debug/sample.txt",
        "memory/notes.md",
        "config.toml",
      ].map((path) => old(join(root, path))),
    );
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await install("1234567");
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await install("5da6962");
    vi.stubEnv("GROK_INSTRUMENTATION_LOG", target);
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    vi.unstubAllEnvs();
    await old(target, line.replace("xai_grok_instrumentation", "other"));
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await old(target, line);
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    idle.mockResolvedValue({ status: "idle", pids: [] });
    expect(JSON.parse((await cleanProviderFiles(selection)).output).data.removed).toEqual([target]);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    for (const path of keep) expect(await readFile(path, "utf8")).toBe("old");
  });

  it("keeps the Grok log recoverable if the installed build changes during removal", async () => {
    const { selection, target, line, install, layout, handles } = await grokFixture();
    await install("2a81857");
    handles.mockImplementation(async (path) => {
      if (path.endsWith(".payload.purging")) await install("1234567");
      return { status: "idle", matches: [] };
    });
    await expect(cleanProviderFiles(selection)).rejects.toThrow(/version or revision/);
    const [name] = (await readdir(layout.providerQuarantine)).filter((file) =>
      file.endsWith(".json"),
    );
    const entry = JSON.parse(await readFile(join(layout.providerQuarantine, name!), "utf8"));
    expect(entry.status).toBe("quarantined");
    await executeUndoCommand({ ...selection, runId: entry.runId });
    expect(await readFile(target, "utf8")).toBe(line);
  });

  it("protects the newest Cursor launch, non-log content and editor state", async () => {
    const { options, old, idle } = await fixture();
    const selection = { ...options, provider: "cursor" };
    const root = join(options.home, "cursor");
    const line = "2024-02-29 08:26:01.123 [info] startup";
    const target = await old(join(root, "logs/20240229T082601/main.log"), line);
    const alias = join(root, "logs", "20240403T000000");
    const outside = await old(join(options.home, "outside", "main.log"), line);
    await symlink(dirname(outside), alias);
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await rename(alias, join(root, "logs", "20240215T000000"));
    const keep = await Promise.all(
      [
        "logs/20240315T090000/main.log",
        "logs/20240229T082601/window1/main.log",
        "logs/20240229T082601/sharedprocess.log",
        "logs/20240230T080000/main.log",
        "User/globalStorage/state.vscdb",
        "User/workspaceStorage/fixture/state.vscdb",
      ].map((path) => old(join(root, path), line)),
    );
    const unrelated = await old(join(root, "logs", "20240120T000000", "main.log"));
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    expect(await readFile(unrelated, "utf8")).toBe("old");
    await rename(unrelated, unrelated + ".saved");
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(selection)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    idle.mockResolvedValue({ status: "idle", pids: [] });
    const result = await cleanProviderFiles(selection);
    expect(JSON.parse(result.output).data.removed).toEqual([target]);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    for (const file of [...keep, outside]) expect(await readFile(file, "utf8")).toBe(line);
    expect(await readFile(unrelated + ".saved", "utf8")).toBe("old");
  });

  it("requires a newer Cursor launch again at permanent removal", async () => {
    const { options, old, handles, layout } = await fixture();
    const root = join(options.home, "cursor");
    const line = "2024-02-29 08:26:01.123 [info] startup";
    const target = await old(join(root, "logs/20240229T082601/main.log"), line);
    const latest = await old(join(root, "logs/20240315T090000/main.log"), line);
    handles.mockImplementation(async (path) => {
      if (path.endsWith(".payload.purging")) await rename(dirname(latest), join(root, "moved"));
      return { status: "idle", matches: [] };
    });
    await expect(cleanProviderFiles({ ...options, provider: "cursor" })).rejects.toThrow(
      /newer launch/,
    );
    const [name] = (await readdir(layout.providerQuarantine)).filter((file) =>
      file.endsWith(".json"),
    );
    const entry = JSON.parse(await readFile(join(layout.providerQuarantine, name!), "utf8"));
    expect(entry.status).toBe("quarantined");
    await executeUndoCommand({ ...options, runId: entry.runId });
    expect(await readFile(target, "utf8")).toBe(line);
  });

  it("shares the Goose entry budget across days and skips linked day folders", async () => {
    const { options, old, update } = await fixture();
    const selection = { ...options, provider: "goose" };
    const cli = join(options.home, "goose", "logs", "cli");
    const first = await old(join(cli, "2024-01-01", "20240101_000000.log"));
    const second = await old(join(cli, "2024-01-02", "20240102_010000.log"));
    await update({ audit: { maxEntries: 3 } });
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    for (const path of [first, second]) expect(await readFile(path, "utf8")).toBe("old");
    await update();
    const other = await old(join(options.home, "outside", "20240103_010000.log"));
    await symlink(dirname(other), join(cli, "2024-01-03"));
    const preview = await cleanProviderFiles({ ...selection, apply: false, yes: false });
    expect(
      JSON.parse(preview.output)
        .data.preview.map((entry: { path: string }) => entry.path)
        .sort(),
    ).toEqual([first, second]);
    expect(await readFile(other, "utf8")).toBe("old");
  });

  it("retains the Qwen latest target and refuses unexpected aliases or malformed headers", async () => {
    const { options, old } = await fixture();
    const selection = { ...options, provider: "qwen" };
    const logs = join(options.home, "qwen", "debug");
    const name = "3ac474e7-b6bb-407e-b15e-d04afcdcb477.txt";
    const log = await old(join(logs, name), "2026-01-23T06:58:02.011Z [INFO] startup");
    const latest = join(logs, "latest");
    await symlink(name, latest);
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await rename(latest, join(logs, "old-link"));
    await symlink("../other", latest);
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    await rename(latest, join(logs, "other-link"));
    await old(log, "notes");
    expect((await cleanProviderFiles(selection)).run).toBeUndefined();
    expect(await readFile(log, "utf8")).toBe("notes");
  });

  it("leaves Cline logs alone when a custom destination is configured", async () => {
    const { options, old } = await fixture();
    const log = await old(join(options.home, "cline", "logs", "cline.log"));
    const other = await old(join(options.home, "custom.log"));
    vi.stubEnv("CLINE_LOG_PATH", other);
    expect((await cleanProviderFiles({ ...options, provider: "cline" })).run).toBeUndefined();
    for (const file of [log, other]) expect(await readFile(file, "utf8")).toBe("old");
  });

  it("keeps a numbered path configured as the active T3 Code trace", async () => {
    const { options, old } = await fixture();
    const path = await old(join(options.home, "t3", "userdata/logs/server.trace.ndjson.1"));
    vi.stubEnv("T3CODE_TRACE_FILE", path);
    expect((await cleanProviderFiles({ ...options, provider: "t3" })).run).toBeUndefined();
    expect(await readFile(path, "utf8")).toBe("old");
  });

  it.each(["opencode", "kilo"] as const)(
    "keeps the dated log recoverable when %s loses a newer log during removal",
    async (provider) => {
      const { options, old, handles, layout } = await fixture();
      const directory = join(options.home, provider, "log");
      const candidate = await old(join(directory, "2024-01-01T120000.log"));
      for (let i = 0; i < 10; i++) await old(join(directory, `2025-01-01T12000${i}.log`));
      const server = await old(join(directory, `${provider}.log`));
      handles.mockImplementation(async (path) => {
        if (path.endsWith(".payload.purging"))
          await rename(join(directory, "2025-01-01T120009.log"), join(directory, "retired.log"));
        return { status: "idle", matches: [] };
      });
      await expect(cleanProviderFiles({ ...options, provider })).rejects.toThrow(
        /ten newer dated logs/,
      );
      const [name] = await readdir(layout.providerQuarantine).then((names) =>
        names.filter((n) => n.endsWith(".json")),
      );
      const saved = JSON.parse(await readFile(join(layout.providerQuarantine, name!), "utf8"));
      expect(saved.status).toBe("quarantined");
      await executeUndoCommand({ ...options, runId: saved.runId });
      expect(await readFile(candidate, "utf8")).toBe("old");
      expect(await readFile(server, "utf8")).toBe("old");
      expect((await cleanProviderFiles({ ...options, provider })).run).toBeUndefined();
    },
  );

  it("rolls a claimed file back for undo if the rule changes just before truncation", async () => {
    const { options, zed, handles, update, layout } = await fixture();
    handles.mockImplementation(async (path) => {
      if (path.endsWith(".payload.purging"))
        await update({ providerRules: { "zed.rotated-log": { enabled: false } } });
      return { status: "idle", matches: [] };
    });
    await expect(cleanProviderFiles(options)).rejects.toThrow(/Inspect run .*policy changed/);
    const [manifest] = await readdir(layout.providerQuarantine).then((names) =>
      names.filter((n) => n.endsWith(".json")),
    );
    const saved = JSON.parse(await readFile(join(layout.providerQuarantine, manifest!), "utf8"));
    expect(saved.status).toBe("quarantined");
    await executeUndoCommand({ ...options, runId: saved.runId });
    expect(await readFile(zed, "utf8")).toBe("old");
  });

  it("requires explicit consent and honors cancellation, pins, disabled rules and active providers", async () => {
    const { options, zed, update, idle } = await fixture();
    await expect(cleanProviderFiles({ ...options, yes: false })).rejects.toThrow(/requires --yes/);
    const prompt = vi.spyOn(confirmation, "confirmMutation").mockResolvedValue(false);
    await expect(cleanProviderFiles({ ...options, yes: false, json: false })).rejects.toThrow(
      /cancelled/,
    );
    expect(prompt).toHaveBeenCalledWith(expect.stringContaining("cannot be undone"));
    await update({ pins: [{ path: dirname(zed) }] });
    await expect(cleanProviderFiles(options)).rejects.toThrow(/pinned/);
    await update({ providerRules: { "zed.rotated-log": { enabled: false } } });
    expect((await cleanProviderFiles(options)).run).toBeUndefined();
    await update({ adapters: { zed: { enabled: false } } });
    await expect(cleanProviderFiles(options)).rejects.toThrow(/disabled/);
    await update();
    idle.mockResolvedValue({ status: "busy", pids: [123] });
    expect((await cleanProviderFiles(options)).run?.actions[0]?.diagnostic?.code).toBe(
      "PROVIDER_ACTIVE",
    );
    expect(await readFile(zed, "utf8")).toBe("old");
  });

  it("refuses to act on a changed file after confirmation or a symlink", async () => {
    const { options, zed, old, debug } = await fixture();
    vi.spyOn(confirmation, "confirmMutation").mockImplementation(async () => {
      await writeFile(zed, "replaced");
      return true;
    });
    const result = await cleanProviderFiles({ ...options, json: false, yes: false });
    expect(result.status).toBe("degraded");
    expect(await readFile(zed, "utf8")).toBe("replaced");
    const neighbor = await old(join(options.home, "other"));
    await symlink(neighbor, join(dirname(debug), "linked.txt"));
    const result2 = await cleanProviderFiles({ ...options, provider: "claude" });
    expect(JSON.parse(result2.output).data.removed).not.toContain(neighbor);
    expect(await readFile(neighbor, "utf8")).toBe("old");
  });

  it("rejects multiple providers, inventory-only providers and mixed repository flags before discovery", async () => {
    const { options } = await fixture();
    for (const args of [
      ["--repo", options.home],
      ["--max-risk", "safe"],
      ["--profile", "fleet"],
      ["--remove-finished-worktrees"],
      ["--remove-provider-files", "claude"],
    ]) {
      await expect(
        buildProgram().parseAsync(
          ["clean", "--home", options.home, "--remove-provider-files", "zed", ...args],
          { from: "user" },
        ),
      ).rejects.toThrow(/without --repo|only one provider/);
    }
    for (const provider of ["zed,claude", "missing", "all", ""])
      await expect(cleanProviderFiles({ ...options, provider })).rejects.toThrow(/one provider/);
  });
});
