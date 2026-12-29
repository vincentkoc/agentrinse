import { open, opendir, readlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createOwnedFixture } from "../../scripts/owned-fixture.mjs";
import { findProcessesUsingPath } from "../../src/core/process-ownership.js";

function errorCategory(error: unknown): string {
  const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
  return ["ENOENT", "ESRCH", "EACCES", "EPERM", "EIO", "ENOTDIR"].includes(code) ? code : "other";
}

// Global setup runs before test workers. This is a real observation of an empty
// fixture, independent of concurrent test fixtures, and never a cleanup permit.
export default async function sampleNativeProcessOwnership(): Promise<void> {
  if (process.platform !== "linux" || process.env.CI !== "true") return;
  const fixture = createOwnedFixture(join(tmpdir(), "agentrinse-process-sample-"));
  try {
    const result = await findProcessesUsingPath(fixture.path);
    const report: Record<string, unknown> = {
      diagnostic: "native-process-baseline",
      phase: "before-workers",
      outcome: result.status,
      matches: result.matches.length,
    };
    if (result.status === "unknown") {
      report.gap = result.reason.includes("unavailable") ? "missing" : "inspection-error";
      report.sources = result.reason.match(/\b(?:cwd|exe|fd|status)\b/gu) ?? [];
    }
    const pid =
      result.status === "unknown" ? result.reason.match(/Linux PID (\d+)/u)?.[1] : undefined;
    if (pid !== undefined) {
      const file = await open(`/proc/${pid}/status`, "r").catch((error: unknown) => {
        report.freshStatus = { error: errorCategory(error) };
        return undefined;
      });
      if (file) {
        try {
          const buffer = Buffer.alloc(16 * 1024);
          const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
          const status = buffer.toString("utf8", 0, bytesRead);
          const uid = status.match(/^Uid:\s+(\d+)\s+(\d+)/m);
          report.freshStatus = {
            bounded: bytesRead < buffer.length,
            realUid:
              uid?.[1] === undefined
                ? "unknown"
                : Number(uid[1]) === process.getuid?.()
                  ? "same"
                  : "foreign",
            effectiveUid:
              uid?.[2] === undefined
                ? "unknown"
                : Number(uid[2]) === process.getuid?.()
                  ? "same"
                  : "foreign",
            lsof: /^Name:\s+lsof\s*$/m.test(status),
            zombie: /^State:\s+Z/m.test(status),
            singleThread: /^Threads:\s+1\s*$/m.test(status),
          };
        } catch (error) {
          report.freshStatus = { error: errorCategory(error) };
        } finally {
          await file.close();
        }
      }
      report.freshSources = await Promise.all(
        ["cwd", "exe", "fd"].map(async (source) => {
          try {
            if (source === "fd") await (await opendir(`/proc/${pid}/fd`)).close();
            else await readlink(`/proc/${pid}/${source}`);
            return { source, result: "readable" };
          } catch (error) {
            return { source, result: errorCategory(error) };
          }
        }),
      );
    }
    console.info(JSON.stringify(report));
  } finally {
    fixture.dispose();
  }
}
