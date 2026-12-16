import { homePath, type ProviderSpec } from "../provider.js";

export const kimiRuleset: ProviderSpec = {
  id: "kimi",
  displayName: "Kimi Code",
  defaultRoot: homePath(".kimi-code"),
  environmentRoot: "KIMI_CODE_HOME",
  resources: [
    { relativePath: "logs", displayName: "Kimi Code global logs", kind: "agent-log-store" },
    { relativePath: "sessions", displayName: "Kimi Code sessions", kind: "agent-session-store" },
  ],
};
