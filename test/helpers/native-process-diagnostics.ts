import { afterAll, vi } from "vitest";

const observations = vi.hoisted(() => ({
  states: new Map<string, Record<string, string | boolean>>(),
  samples: new Map<string, number>(),
  omitted: 0,
}));

// Diagnostic-only observation for the three failing consumer suites. Native
// values and errors pass through unchanged, and no observation enters a decision.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  if (process.platform !== "linux" || process.env.CI !== "true") return actual;

  const observe = <T>(promise: Promise<T>, path: unknown): Promise<T> => {
    const match =
      typeof path === "string"
        ? /^\/proc\/(\d+)\/(status|cwd|exe|fd(?:\/\d+)?)$/u.exec(path)
        : null;
    if (!match) return promise;
    const [, pid, source] = match;
    return promise.then(
      (value) => {
        if (source === "status" && typeof value === "string" && observations.states.size < 4096) {
          const uid = value.match(/^Uid:\s+(\d+)\s+(\d+)/m);
          const relation = (value: string | undefined) =>
            value === undefined
              ? "unknown"
              : Number(value) === process.getuid?.()
                ? "same"
                : "foreign";
          const threads = value.match(/^Threads:\s+(\d+)/m)?.[1];
          const name = value.match(/^Name:\s+(.+)$/m)?.[1];
          observations.states.set(pid!, {
            realUid: relation(uid?.[1]),
            effectiveUid: relation(uid?.[2]),
            lsof: name === undefined ? "unknown" : name === "lsof" ? "yes" : "no",
            state: /^State:\s+Z/m.test(value)
              ? "zombie"
              : /^State:/m.test(value)
                ? "other"
                : "unknown",
            threads:
              threads === undefined
                ? "unknown"
                : threads === "1"
                  ? "one"
                  : threads === "0"
                    ? "zero"
                    : "many",
            kernel: /^Kthread:\s+1\s*$/m.test(value)
              ? "yes"
              : /^Kthread:\s+0\s*$/m.test(value)
                ? "no"
                : "unknown",
          });
        }
        return value;
      },
      (error: unknown) => {
        if (source === "status") observations.states.delete(pid!);
        const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
        const key = JSON.stringify({
          source: source!.startsWith("fd/") ? "fd-entry" : source,
          error: ["ENOENT", "ESRCH", "EACCES", "EPERM", "EIO", "ENOTDIR"].includes(code)
            ? code
            : "other",
          ...(observations.states.get(pid!) ?? {
            realUid: "unobserved",
            effectiveUid: "unobserved",
          }),
        });
        if (observations.samples.has(key) || observations.samples.size < 16)
          observations.samples.set(key, (observations.samples.get(key) ?? 0) + 1);
        else observations.omitted += 1;
        throw error;
      },
    );
  };

  return {
    ...actual,
    readFile: ((...args: Parameters<typeof actual.readFile>) =>
      observe(actual.readFile(...args), args[0])) as typeof actual.readFile,
    readlink: ((...args: Parameters<typeof actual.readlink>) =>
      observe(actual.readlink(...args), args[0])) as typeof actual.readlink,
    readdir: ((...args: Parameters<typeof actual.readdir>) =>
      observe(actual.readdir(...args), args[0])) as typeof actual.readdir,
  };
});

afterAll(() => {
  if (observations.samples.size)
    console.info(
      JSON.stringify({
        diagnostic: "native-process-read-failures",
        phase: "consumer-suite",
        samples: [...observations.samples].map(([sample, count]) => ({
          ...JSON.parse(sample),
          count,
        })),
        omitted: observations.omitted,
      }),
    );
});
