import { homePath, type ProviderSpec } from "../provider.js";

export const nanobotRuleset: ProviderSpec = {
  id: "nanobot",
  displayName: "nanobot",
  defaultRoot: homePath(".nanobot"),

  resources: [
    { relativePath: "logs", displayName: "nanobot gateway logs", kind: "agent-log-store" },
  ],
};
