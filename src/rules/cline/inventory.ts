import { homePath, type ProviderSpec } from "../provider.js";

export const clineRuleset: ProviderSpec = {
  id: "cline",
  displayName: "Cline CLI",
  defaultRoot: homePath(".cline", "data"),

  resources: [
    { relativePath: "logs", displayName: "Cline CLI logs", kind: "agent-log-store" },
    { relativePath: "sessions", displayName: "Cline CLI sessions", kind: "agent-session-store" },
    { relativePath: "db", displayName: "Cline CLI databases", kind: "agent-home" },
  ],
};
