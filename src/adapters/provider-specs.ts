import { DEFAULT_CONFIG } from "../config/defaults.js";
import type { AgentRinseConfig } from "../config/schema.js";
import type { ProviderAdapterId, ProviderSpec } from "../rules/provider.js";
import { codexRuleset } from "../rules/codex/inventory.js";
import { claudeRuleset } from "../rules/claude/inventory.js";
import { cursorRuleset } from "../rules/cursor/inventory.js";
import { copilotRuleset } from "../rules/copilot/inventory.js";
import { zedRuleset } from "../rules/zed/inventory.js";
import { opencodeRuleset } from "../rules/opencode/inventory.js";
import { hermesRuleset } from "../rules/hermes/inventory.js";
import { piRuleset } from "../rules/pi/inventory.js";
import { geminiRuleset } from "../rules/gemini/inventory.js";
import { t3Ruleset } from "../rules/t3/inventory.js";
import { clineRuleset } from "../rules/cline/inventory.js";
import { qwenRuleset } from "../rules/qwen/inventory.js";
import { gooseRuleset } from "../rules/goose/inventory.js";
import { crushRuleset } from "../rules/crush/inventory.js";
import { kimiRuleset } from "../rules/kimi/inventory.js";
import { ompRuleset } from "../rules/omp/inventory.js";
import { dshRuleset } from "../rules/dsh/inventory.js";
import { nanobotRuleset } from "../rules/nanobot/inventory.js";
import { continueRuleset } from "../rules/continue/inventory.js";
import { kiloRuleset } from "../rules/kilo/inventory.js";
import { vibeRuleset } from "../rules/vibe/inventory.js";
import { deepagentsRuleset } from "../rules/deepagents/inventory.js";
import { grokRuleset } from "../rules/grok/inventory.js";
import { openclawRuleset } from "../rules/openclaw/inventory.js";
export type { ProviderAdapterId, ProviderSpec } from "../rules/provider.js";

export const PROVIDER_SPECS: Record<ProviderAdapterId, ProviderSpec> = {
  codex: codexRuleset,
  claude: claudeRuleset,
  cursor: cursorRuleset,
  copilot: copilotRuleset,
  zed: zedRuleset,
  opencode: opencodeRuleset,
  hermes: hermesRuleset,
  pi: piRuleset,
  gemini: geminiRuleset,
  t3: t3Ruleset,
  cline: clineRuleset,
  qwen: qwenRuleset,
  goose: gooseRuleset,
  crush: crushRuleset,
  kimi: kimiRuleset,
  omp: ompRuleset,
  dsh: dshRuleset,
  nanobot: nanobotRuleset,
  continue: continueRuleset,
  kilo: kiloRuleset,
  vibe: vibeRuleset,
  deepagents: deepagentsRuleset,
  grok: grokRuleset,
  openclaw: openclawRuleset,
};

export const PROVIDER_IDS = Object.freeze(Object.keys(PROVIDER_SPECS) as ProviderAdapterId[]);

export function isProviderEnabled(config: AgentRinseConfig, id: ProviderAdapterId): boolean {
  return config.adapters[id]?.enabled ?? DEFAULT_CONFIG.adapters[id]?.enabled ?? false;
}
