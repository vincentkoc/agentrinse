import { homePath, type ProviderSpec } from "../provider.js";

export const dshRuleset: ProviderSpec = {
  id: "dsh",
  displayName: "DeepSeek Harness",
  defaultRoot: homePath(".dsh"),
  environmentRoot: "DSH_HOME",
  resources: [
    { relativePath: "logs", displayName: "DeepSeek Harness diagnostics", kind: "agent-log-store" },
  ],
};
