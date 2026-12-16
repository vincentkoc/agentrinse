import { homePath, type ProviderSpec } from "../provider.js";

export const ompRuleset: ProviderSpec = {
  id: "omp",
  displayName: "oh-my-pi",
  defaultRoot: homePath(".omp"),

  resources: [{ relativePath: "logs", displayName: "oh-my-pi logs", kind: "agent-log-store" }],
};
