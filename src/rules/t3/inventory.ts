import { homePath, type ProviderSpec } from "../provider.js";

export const t3Ruleset: ProviderSpec = {
  id: "t3",
  displayName: "T3 Code",
  defaultRoot: homePath(".t3"),
  environmentRoot: "T3CODE_HOME",
  resources: [{ relativePath: "userdata", displayName: "T3 Code server data", kind: "agent-home" }],
};
