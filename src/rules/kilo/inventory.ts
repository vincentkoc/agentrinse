import { homePath, type ProviderSpec } from "../provider.js";

export const kiloRuleset: ProviderSpec = {
  id: "kilo",
  displayName: "Kilo Code",
  defaultRoot: homePath(".local", "share", "kilo"),

  resources: [{ relativePath: "log", displayName: "Kilo Code CLI logs", kind: "agent-log-store" }],
};
