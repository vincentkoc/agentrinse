import { z } from "zod";

const record = z.object({
  timestamp: z.iso.datetime(),
  level: z.enum(["ERROR", "WARN", "INFO", "DEBUG", "TRACE"]),
  fields: z.record(z.string(), z.unknown()),
  target: z.literal("xai_grok_instrumentation"),
});

// Grok appends one tracing event per line. A truncated or oversized first
// record cannot identify a generated log, even at the default path.
export const grokInstrumentationPrefix = {
  length: 4096,
  matches(prefix: string) {
    const end = prefix.indexOf("\n");
    if (end < 0) return false;
    try {
      return record.safeParse(JSON.parse(prefix.slice(0, end))).success;
    } catch {
      return false;
    }
  },
};

export function grokLogPathOverridden(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.GROK_INSTRUMENTATION_LOG?.trim() || env.GROK_LOG_FILE?.trim() || env.GROK_DEBUG_LOG?.trim(),
  );
}
