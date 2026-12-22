import { execFile } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { executeAptReview } from "../../src/commands/apt-review.js";
import { oldUsage } from "../../src/rules/apt/usage.js";
import type { runBoundedCommand } from "../../src/core/bounded-command.js";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";

vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  release: () => "6.9-demo",
}));

const row = (name: string, size = "10", state = "ii ", arch = "amd64", flags = "no\tno") =>
  [name, arch, state, size, "1.0", flags, "optional", "utils"].join("\t") + "\n";
const status =
  row("editor", "20") +
  row("suite") +
  row("librewolf", "15").replace("utils", "web") +
  row("libdemo").replace("utils", "contrib/libs") +
  row("libwidget") +
  row("orphan") +
  row("old-data", "999", "rc ") +
  row("held", "10", "hi ") +
  row("protected-data", "10", "ii ", "amd64", "no\tyes") +
  row("essential", "10", "ii ", "amd64", "yes\tno") +
  row("linux-image-6.1") +
  row("multi") +
  row("multi", "10", "ii ", "i386");
const protectedNames = ["held", "protected-data", "essential", "linux-image-6.1"];
const marks = "orphan\nlibwidget\nlinux-image-6.1\nmulti:i386\n";
const manual = "editor\nlibrewolf\nlibdemo\nsuite\nheld\nprotected-data\nessential\nmulti\n";
const baseline = "Remv orphan [1.0]\nRemv linux-image-6.1 [1.0]\n";
const cascade = baseline + "Remv suite [1.0]\nRemv editor [1.0]\nRemv libwidget [1.0]\n";
function fixture({
  db = status,
  db2 = db,
  auto2 = marks,
  plan = baseline,
  error = "",
}: Record<string, string> = {}) {
  const calls: string[][] = [];
  const database = [db, db2];
  const automatic = [marks, auto2];
  const run: typeof runBoundedCommand = async (tool, args) => {
    calls.push([tool, ...args]);
    let stdout;
    if (tool === "/usr/bin/dpkg") stdout = "amd64\n";
    else if (tool === "/usr/bin/dpkg-query") stdout = database.shift() ?? db2;
    else if (args.includes("showauto")) stdout = automatic.shift() ?? auto2;
    else if (args.includes("showmanual")) stdout = manual;
    else if (tool === "/usr/bin/apt-get") stdout = args.includes("remove") ? cascade : plan;
    else throw new Error(tool);
    return { stdout, stderr: error };
  };
  const usage = async () =>
    new Set([...protectedNames, "editor", "orphan", "multi", "librewolf", "libdemo"]);
  const deps = { platform: "linux" as const, run, usage };
  const json = async (options = {}) =>
    JSON.parse(await executeAptReview({ ...options, json: true }, deps));
  return { calls, json, deps };
}

it("separates autoremove from the additional cascade, protects kernels and never runs a transaction", async () => {
  const { calls, json, deps } = fixture();
  const { data, status } = await json({ package: "editor", usage: true });
  expect(status).toBe("ok");
  expect(data).toMatchObject({
    reclaimableBytes: null,
    autoremove: {
      installedKiB: 20,
      packages: expect.arrayContaining([expect.objectContaining({ protected: "kernel" })]),
    },
    residualConfig: [{ package: "old-data:amd64" }],
    impact: { installedKiB: 40 },
    oldManual: {
      packages: [
        { package: "editor:amd64", installedKiB: 20, automatic: false, requested: true },
        { package: "librewolf:amd64", installedKiB: 15, automatic: false },
      ],
    },
  });
  expect(data.impact.packages).toContainEqual({
    package: "suite:amd64",
    installedKiB: 10,
    automatic: false,
  });
  const plans = calls.filter((c) => c[0] === "/usr/bin/apt-get");
  expect(plans.map((c) => [c[1], c.at(-1)])).toEqual([
    ["--simulate", "autoremove"],
    ["--simulate", "editor:amd64"],
  ]);
  const flags = [
    "--no-download",
    "Dir::Log::Planner=",
    "Dir::Cache::pkgcache=",
    "Dir::Cache::srcpkgcache=",
  ];
  for (const args of plans) expect(args).toEqual(expect.arrayContaining(flags));
  for (const args of calls.filter((c) => c[0]?.startsWith("/usr/bin/apt-")))
    expect(args[args.indexOf("-c") + 1]).toMatch(/resources[\\/]apt-review\.conf$/u);
  const text = await executeAptReview({ package: "editor" }, deps);
  expect(text).toContain("other manually installed");
  expect(text).toContain("protected packages");
  for (const machine of [true, false])
    expect(
      await executeAptReview({ json: machine, redact: true, package: "editor", usage: true }, deps),
    ).not.toMatch(/editor|suite|libwidget|librewolf|libdemo|old-data|orphan|amd64|linux-image/u);
});

it("distinguishes invalid arguments, protected targets and failed evidence from a valid empty report", async () => {
  for (const [name, expected] of [
    ["bad name", 2],
    ["missing", 2],
    ["multi", 2],
    ["held", 5],
    ["editor", 0],
    [undefined, 1],
  ] as const) {
    const { calls, deps } = fixture(name ? {} : { db: "" });
    const setExitCode = vi.fn();
    const text = await executeAptReview(name ? { package: name } : {}, { ...deps, setExitCode });
    expect(setExitCode.mock.lastCall?.[0] ?? 0, text).toBe(expected);
    if (name === "bad name") expect(calls).toHaveLength(0);
  }
  const setExitCode = vi.fn();
  const text = await executeAptReview({}, { ...fixture({ plan: "" }).deps, setExitCode });
  expect(text).toContain("simulation: 0 (0 B)");
  expect(setExitCode).not.toHaveBeenCalled();
});

it("counts a dependency cycle once and does not confuse temporary breaks with removals", async () => {
  const plan =
    "Remv orphan [1.0] [libwidget:amd64 multi:i386 ]\nRemv libwidget [1.0] [multi:i386 ]\nRemv multi:i386 [1.0]\n";
  const { status, data } = await fixture({ plan }).json();
  expect(status).toBe("ok");
  expect(data.autoremove.installedKiB).toBe(30);
  expect(data.autoremove.packages).toHaveLength(3);
});

it("reports unavailable usage separately and recognizes both unsigned image names", async () => {
  const db = status + row("linux-image-unsigned-6.9-demo") + row("linux-image-6.9-demo-unsigned");
  const { deps } = fixture({ db });
  const output = await executeAptReview(
    { usage: true, json: true },
    { ...deps, usage: async () => null },
  );
  const parsed = JSON.parse(output);
  expect(parsed.status).toBe("degraded");
  expect(parsed.diagnostics[0]?.code).toBe("apt-usage-unavailable");
  expect(parsed.data.oldManual).toBeNull();
  expect(
    parsed.data.kernelImages.map((p: { runningImageName: boolean }) => p.runningImageName),
  ).toEqual([false, true, true]);
});

it("rejects selectors, held and ambiguous targets before simulation", async () => {
  const invalid = ["-o", "./file", "lib.*", "editor=1", "editor+", "multi", "missing"];
  for (const name of [...invalid, ...protectedNames]) {
    const { json, calls } = fixture();
    expect((await json({ package: name })).status, name).toBe("degraded");
    expect(calls.some((c) => c[0] === "/usr/bin/apt-get")).toBe(false);
  }
  const { deps, calls } = fixture();
  await expect(executeAptReview({}, { ...deps, platform: "darwin" })).rejects.toThrow("Linux");
  expect(calls).toHaveLength(0);
});

it("withholds missing, broken, active, contradictory or changing evidence instead of reporting zero", async () => {
  const invalid = [
    "Inst new [1.0]",
    "Conf app",
    "Remv unknown [1.0]",
    "Remv editor [1.0]",
    "Remv orphan [9]",
    "Remv orphan [1.0] [garbage ]",
    "Remv orphan [1.0] [libwidget:amd64 ]",
    "Remv orphan [1.0] [libwidget ] trailing",
    "Purg orphan [1.0]",
  ];
  const plans = [...invalid.map((s) => s + "\n"), baseline + baseline, baseline.trimEnd()];
  for (const failure of [
    { db: "" },
    { db: status + row("editor") },
    { db: status.replace("ii ", "iF ") },
    { db2: status + row("changed") },
    { auto2: "" },
    { error: "private failure" },
    ...plans.map((plan) => ({ plan })),
  ]) {
    const result = await fixture(failure).json();
    expect(result.status).toBe("degraded");
    expect(result.data).toEqual({ actionable: false, reclaimableBytes: null });
    expect(JSON.stringify(result)).not.toContain("private");
  }
  const empty = await fixture({ plan: "" }).json();
  expect(empty.status).toBe("ok");
  expect(empty.data.autoremove.packages).toEqual([]);
  const missing = await fixture({
    db: status.replace("orphan\tamd64\tii \t10", "orphan\tamd64\tii \t"),
  }).json();
  expect(missing.data.autoremove.installedKiB).toBeNull();
});

it.skipIf(process.platform !== "linux" || !existsSync("/usr/bin/apt-get"))(
  "uses the real APT guard: no hooks, purge, cache, or planner log in a disposable database",
  async () => {
    const root = createFixtureDirectory(join(tmpdir(), "agentrinse-apt-"));
    for (const dir of [
      "etc/apt/apt.conf.d",
      "etc/apt/sources.list.d",
      "etc/apt/preferences.d",
      "var/lib/apt/lists/partial",
      "var/lib/dpkg/updates",
      "var/cache/apt/archives/partial",
      "var/log/apt",
    ])
      mkdirSync(join(root, dir), { recursive: true });
    const config = join(root, "fixture.conf");
    const db = join(root, "var/lib/dpkg");
    expect(root).not.toMatch(/["\\\n\r]/u);
    writeFileSync(
      config,
      `Dir "${root}/";
Dir::State::status "${db}/status";
APT::Get::Purge "true";
APT::Install::Pre-Invoke { "exit 37"; };
APT::Solver "fixture-external";
APT::Planner "fixture-external";`,
    );
    writeFileSync(join(root, "etc/apt/sources.list"), "");
    writeFileSync(
      join(db, "status"),
      `Package: demo-build-tool
Status: install ok installed
Architecture: all
Version: 1.0
Section: devel
Priority: optional
Installed-Size: 42
Maintainer: Test <test@example.invalid>
Description: synthetic build tool

`,
    );
    // Only the test runner redirects the system tools. Keep the real CLI arguments and guard.
    const snapshot = () => readdirSync(root, { recursive: true }).sort();
    const before = snapshot();
    const run: typeof runBoundedCommand = (tool, args) =>
      promisify(execFile)(tool, args, {
        cwd: root,
        timeout: 5000,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin", LC_ALL: "C", APT_CONFIG: config, DPKG_ADMINDIR: db },
      });
    const output = await executeAptReview({ package: "demo-build-tool", json: true }, { run });
    expect(JSON.parse(output).data.impact?.installedKiB, output).toBe(42);
    expect(snapshot()).toEqual(before);
  },
);

it.skipIf(process.platform !== "linux")(
  "only accepts recent complete local usage samples without following links",
  async () => {
    const base = createFixtureDirectory(join(tmpdir(), "agentrinse-popcon-"));
    const root = join(base, "root");
    const dir = join(root, "var/log");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "popularity-contest");
    const t = 1800000000,
      old = t - 40 * 86400;
    const sample = [
      "POPULARITY-CONTEST-0 TIME:" + t + " ID:private",
      old + " " + old + " editor /usr/bin/app <OLD>",
      "0 0 missing <NOFILES>",
      old + " " + old + " recent /bin/run <RECENT-CTIME>",
      old + " " + old + " daemon /usr/sbin/daemon <OLD>",
      "END-POPULARITY-CONTEST-0 TIME:" + t,
    ].join("\n");
    const read = (now = t) => oldUsage(root, now).catch(() => null);
    expect(await read()).toBeNull();
    writeFileSync(path, sample);
    expect(await read()).toEqual(new Set(["editor"]));
    expect(await read(t + 9 * 86400)).toBeNull();
    expect(await read(t - 1)).toBeNull();
    for (const bad of [
      sample.split("END-")[0]!,
      sample.replace("missing", "editor"),
      sample.replace("0 0", "oops"),
    ]) {
      writeFileSync(path, bad);
      expect(await read()).toBeNull();
    }
    writeFileSync(path, sample);
    linkSync(path, join(dir, "second"));
    expect(await read()).toBeNull();
    renameSync(path, join(dir, "original"));
    writeFileSync(path, sample);
    renameSync(dir, dir + "-elsewhere");
    symlinkSync(dir + "-elsewhere", dir);
    expect(await read()).toBeNull();
  },
);
