import { homePath, type ProviderSpec } from "../provider.js";

export const piRuleset: ProviderSpec = {
  id: "pi",
  displayName: "Pi",
  defaultRoot: homePath(".pi", "agent"),
  environmentRoot: "PI_CODING_AGENT_DIR",
  resources: [
    { relativePath: "sessions", displayName: "Pi sessions", kind: "agent-session-store" },
    { relativePath: "bin", displayName: "Pi tools", kind: "agent-runtime" },
  ],
};
