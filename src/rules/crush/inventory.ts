import { homePath, type ProviderSpec } from "../provider.js";

export const crushRuleset: ProviderSpec = {
  id: "crush",
  displayName: "Crush",
  defaultRoot: homePath(".crush"),

  resources: [
    { relativePath: "logs", displayName: "Crush logs", kind: "agent-log-store" },
    { relativePath: "crush.db", displayName: "Crush database", kind: "agent-database" },
  ],
};
