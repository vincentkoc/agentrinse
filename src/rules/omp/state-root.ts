import { lstatSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

export function ompStateRoot(home: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  const config = env.PI_CONFIG_DIR || ".omp";
  const profile = (env.OMP_PROFILE ?? env.PI_PROFILE)?.trim();
  const named = profile && profile !== "default";
  if (!/^[\w.-]+$/u.test(config) || config === "." || config === "..")
    throw new Error("Set adapters.omp.root for a custom PI_CONFIG_DIR path");
  if (
    named &&
    (!/^[a-z0-9][a-z0-9._-]{0,63}$/u.test(profile) ||
      profile.endsWith(".") ||
      /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/u.test(profile))
  )
    throw new Error("Invalid oh-my-pi profile");
  const parts = named ? ["profiles", profile] : [];
  const root = resolve(home, config, ...parts);
  // omp only selects a migrated XDG state directory for the active profile.
  // A standalone agent-dir override disables XDG for the default profile.
  const state = env.XDG_STATE_HOME;
  if (
    !state ||
    (platform !== "linux" && platform !== "darwin") ||
    (!named && env.PI_CODING_AGENT_DIR && resolve(env.PI_CODING_AGENT_DIR) !== join(root, "agent"))
  )
    return root;
  if (!isAbsolute(state)) throw new Error("XDG_STATE_HOME must be an absolute path");
  const migrated = join(state, "omp", ...parts);
  const entry = lstatSync(migrated, { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new Error("Expected a direct oh-my-pi state directory");
  return entry ? migrated : root;
}
