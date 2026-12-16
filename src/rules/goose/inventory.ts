import { homePath, type ProviderSpec } from "../provider.js";

export const gooseRuleset: ProviderSpec = {
  id: "goose",
  displayName: "Goose",
  defaultRoot: homePath(".local", "state", "goose"),

  resources: [{ relativePath: "logs", displayName: "Goose logs", kind: "agent-log-store" }],
};
