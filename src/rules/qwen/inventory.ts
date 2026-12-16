import { homePath, type ProviderSpec } from "../provider.js";

export const qwenRuleset: ProviderSpec = {
  id: "qwen",
  displayName: "Qwen Code",
  defaultRoot: homePath(".qwen"),

  resources: [
    { relativePath: "debug", displayName: "Qwen Code debug logs", kind: "agent-log-store" },
    {
      relativePath: "projects",
      displayName: "Qwen Code project histories",
      kind: "agent-session-store",
    },
  ],
};
