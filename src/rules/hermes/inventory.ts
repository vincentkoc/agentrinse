import { homePath, type ProviderSpec } from "../provider.js";

export const hermesRuleset: ProviderSpec = {
  id: "hermes",
  displayName: "Hermes Agent",
  defaultRoot: homePath(".hermes"),
  environmentRoot: "HERMES_HOME",
  resources: [
    { relativePath: "logs", displayName: "Hermes Agent logs", kind: "agent-log-store" },
    { relativePath: "sessions", displayName: "Hermes Agent sessions", kind: "agent-session-store" },
    {
      relativePath: "state.db",
      displayName: "Hermes Agent state database",
      kind: "agent-database",
    },
  ],
};
