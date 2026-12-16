import { homePath, type ProviderSpec } from "../provider.js";

export const geminiRuleset: ProviderSpec = {
  id: "gemini",
  displayName: "Gemini CLI",
  defaultRoot: homePath(".gemini"),

  resources: [
    {
      relativePath: "tmp",
      displayName: "Gemini CLI project data and background logs",
      kind: "agent-home",
    },
    {
      relativePath: "history",
      displayName: "Gemini CLI project history",
      kind: "agent-snapshot-store",
    },
  ],
};
