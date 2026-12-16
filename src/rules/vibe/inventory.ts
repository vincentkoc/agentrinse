import { homePath, type ProviderSpec } from "../provider.js";

export const vibeRuleset: ProviderSpec = {
  id: "vibe",
  displayName: "Mistral Vibe",
  defaultRoot: homePath(".vibe"),
  environmentRoot: "VIBE_HOME",
  resources: [{ relativePath: "logs", displayName: "Mistral Vibe logs", kind: "agent-log-store" }],
};
