import { homePath, type ProviderSpec } from "../provider.js";

export const continueRuleset: ProviderSpec = {
  id: "continue",
  displayName: "Continue CLI",
  defaultRoot: homePath(".continue"),
  environmentRoot: "CONTINUE_GLOBAL_DIR",
  resources: [{ relativePath: "logs", displayName: "Continue CLI logs", kind: "agent-log-store" }],
};
