import { join } from "node:path";
import type { ProviderSpec } from "../provider.js";

export const deepagentsRuleset: ProviderSpec = {
  id: "deepagents",
  displayName: "Deep Agents Code",
  defaultRoot(home, platform) {
    const cache =
      platform === "darwin"
        ? ["Library", "Caches"]
        : platform === "win32"
          ? ["AppData", "Local"]
          : [".cache"];
    return join(home, ...cache, "deepagents-code");
  },

  resources: [
    {
      relativePath: "update_logs",
      displayName: "Deep Agents Code update logs",
      kind: "agent-log-store",
    },
  ],
};
