import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { ProviderMutationId } from "../contracts/action.js";

const execFileAsync = promisify(execFile);

export type ProviderProcessResult =
  | { status: "idle"; pids: [] }
  | { status: "busy"; pids: number[] }
  | { status: "unknown"; pids: []; reason: string };

export type ProviderProcessOptions = {
  runPs?: () => Promise<string>;
};

const COMMAND_PATTERNS: Record<ProviderMutationId, RegExp[]> = {
  openclaw: [
    /^(?:\S*[/\\])?openclaw(?:-gateway|-node|\.mjs|\.exe)?(?:\s|$)/iu,
    /(?:^|[\s/\\])openclaw\.mjs(?:\s|$)/iu,
    /(?:^|[/\\])(?:\.bin|bin)[/\\]openclaw(?:\.exe)?(?:\s|$)/iu,
    /(?:^|[/\\])openclaw[/\\](?:dist|src)[/\\]entry\.[mc]?[jt]s(?:\s|$)/iu,
    /(?:^|[/\\])OpenClaw\.app[/\\]Contents[/\\]MacOS[/\\]OpenClaw(?:\s|$)/iu,
  ],
  claude: [
    /(?:^|\s)(?:\S*[/\\])?claude(?:\.exe)?(?:\s|$)/iu,
    /(?:^|\s)(?:\S*[/\\])?claude-code(?:\.exe)?(?:\s|$)/iu,
    /@anthropic-ai[/\\]claude-code/iu,
    /Claude\.app[/\\]Contents[/\\]MacOS[/\\]Claude/iu,
  ],
  cursor: [
    /(?:^|\s)(?:\S*[/\\])?cursor(?:\.exe)?(?:\s|$)/iu,
    /cursor-agent/iu,
    /Cursor\.app[/\\]Contents[/\\]MacOS[/\\]Cursor/iu,
    /Cursor Helper/iu,
  ],
  copilot: [
    /(?:^|\s)(?:\S*[/\\])?copilot(?:\.exe)?(?:\s|$)/iu,
    /@github[/\\]copilot/iu,
    /github-copilot/iu,
  ],
  zed: [
    /(?:^|\s)(?:\S*[/\\])?zed(?:\.exe)?(?:\s|$)/iu,
    /zed-editor/iu,
    /Zed\.app[/\\]Contents[/\\]MacOS[/\\]zed/iu,
  ],
  opencode: [
    /(?:^|\s)(?:\S*[/\\])?opencode(?:2|-desktop|-cli)?(?:\.cjs|\.exe)?(?:\s|$)/iu,
    /OpenCode\.app[/\\]Contents[/\\]MacOS[/\\]/iu,
  ],
  hermes: [
    /(?:^|\s)(?:\S*[/\\])?hermes(?:-agent)?(?:\.exe)?(?:\s|$)/iu,
    /(?:^|[\s/\\])hermes_cli(?:[./\\]|\s|$)/iu,
    /[/\\]hermes-agent[/\\](?:gateway[/\\]run|cli)\.py(?:\s|$)/iu,
  ],
  pi: [
    /(?:^|\s)(?:\S*[/\\])?pi(?:\.exe)?(?:\s|$)/iu,
    /(?:@earendil-works|@mariozechner)[/\\]pi-coding-agent[/\\]/iu,
    /[/\\]packages[/\\]coding-agent[/\\](?:src|dist(?:[/\\]bundle)?)[/\\]cli\.[jt]s(?:\s|$)/iu,
  ],
  gemini: [
    /(?:^|\s)(?:\S*[/\\])?gemini(?:\.exe)?(?:\s|$)/iu,
    /@google[/\\]gemini-cli(?:[/\\]|\s|$)/iu,
    /[/\\]bundle[/\\]gemini\.js(?:\s|$)/iu,
    /(?:^|\s)(?:\S*[/\\])?(?:agy|antigravity)(?:\.exe)?(?:\s|$)/iu,
    /Antigravity\.app[/\\]Contents[/\\]/iu,
  ],
  t3: [
    /(?:^|\s)(?:\S*[/\\])?t3(?:code)?(?:\.exe)?(?:\s|$)/iu,
    /[/\\]t3[/\\]dist[/\\]bin\.mjs(?:\s|$)/iu,
    /T3 Code(?: \([^)]+\))?\.app[/\\]Contents[/\\]/iu,
    /(?:^|\s)(?:\S*[/\\])?t3code-server(?:\s|$)/iu,
  ],
  cline: [
    /(?:^|\s)(?:\S*[/\\])?cline(?:-cli|-hub)?(?:\.exe)?(?:\s|$)/iu,
    /@cline[/\\]cli[/\\]/iu,
    /[/\\]apps[/\\]cli[/\\]dist[/\\]cline\.js(?:\s|$)/iu,
  ],
  qwen: [
    /(?:^|\s)(?:\S*[/\\])?qwen(?:-code)?(?:\.exe)?(?:\s|$)/iu,
    /@qwen-code[/\\]qwen-code[/\\]/iu,
    /[/\\]qwen-code[/\\](?:bundle[/\\])?cli\.js(?:\s|$)/iu,
  ],
  goose: [
    /(?:^|\s)(?:\S*[/\\])?goose(?:d|-cli)?(?:\.exe)?(?:\s|$)/iu,
    /Goose\.app[/\\]Contents[/\\]/iu,
  ],
  crush: [/(?:^|\s)(?:\S*[/\\])?crush(?:\.exe)?(?:\s|$)/iu],
  kimi: [
    /(?:^|\s)(?:\S*[/\\])?kimi(?:-code)?(?:\.exe)?(?:\s|$)/iu,
    /@moonshot-ai[/\\]kimi-code[/\\]/iu,
    /Kimi Code\.app[/\\]Contents[/\\]/iu,
  ],
  omp: [
    /(?:^|\s)(?:\S*[/\\])?omp(?:\.exe)?(?:\s|$)/iu,
    /@oh-my-pi[/\\]pi-coding-agent[/\\]/iu,
    /[/\\]oh-my-pi[/\\]packages[/\\]coding-agent[/\\]src[/\\]cli\.ts(?:\s|$)/iu,
  ],
  dsh: [
    /(?:^|\s)(?:\S*[/\\])?dsh(?:\.exe)?(?:\s|$)/iu,
    /@deepseek-ai[/\\]dsh(?:-desktop)?[/\\]/iu,
    /DeepSeek Harness\.app[/\\]Contents[/\\]/iu,
  ],
  nanobot: [
    /(?:^|\s)(?:\S*[/\\])?nanobot(?:\.exe)?(?:\s|$)/iu,
    /(?:^|\s)-m\s+nanobot(?:\.\w+)*(?:\s|$)/iu,
  ],
  continue: [
    /(?:^|\s)(?:\S*[/\\])?cn(?:\.exe)?(?:\s|$)/iu,
    /(?:^|\s)(?:\S*[/\\])?@continuedev[/\\]cli[/\\]dist[/\\]cn\.js(?:\s|$)/iu,
  ],
  kilo: [/(?:^|\s)(?:\S*[/\\])?kilo(?:code)?(?:\.exe)?(?:\s|$)/iu, /[/\\]bin[/\\]\.kilo(?:\s|$)/iu],
  vibe: [
    /(?:^|\s)(?:\S*[/\\])?vibe(?:-acp|-rs|-app-server)?(?:\.exe)?(?:\s|$)/iu,
    /(?:^|\s)-m\s+vibe(?:\.\w+)*(?:\s|$)/iu,
  ],
  deepagents: [
    /(?:^|\s)(?:\S*[/\\])?(?:deepagents-code|dcode)(?:\.exe)?(?:\s|$)/iu,
    /(?:^|\s)-m\s+deepagents_code(?:\.\w+)*(?:\s|$)/iu,
  ],
  grok: [/(?:^|\s)(?:\S*[/\\])?grok(?:\.exe)?(?:\s|$)/iu, /grok-build/iu],
};

function commandMatches(provider: ProviderMutationId, commandLine: string): boolean {
  return COMMAND_PATTERNS[provider].some((pattern) => pattern.test(commandLine));
}

export function providerProcessListArguments(): string[] {
  return ["-ww", "-axo", "pid=,args="];
}

async function defaultPs(): Promise<string> {
  const result = await execFileAsync("ps", providerProcessListArguments(), {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    timeout: 10_000,
  });
  if (result.stderr !== "") {
    throw new Error(`ps reported incomplete process data: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

export async function inspectProviderProcesses(
  provider: ProviderMutationId,
  options: ProviderProcessOptions = {},
): Promise<ProviderProcessResult> {
  try {
    const output = await (options.runPs ?? defaultPs)();
    const pids: number[] = [];
    let observed = 0;
    let incomplete = false;
    for (const line of output.split("\n")) {
      if (line.trim() === "") {
        continue;
      }
      const match = /^\s*(\d+)\s+(.+?)\s*$/u.exec(line);
      if (match === null) {
        incomplete = true;
        continue;
      }
      observed += 1;
      const pid = Number.parseInt(match[1]!, 10);
      if (pid !== process.pid && commandMatches(provider, match[2]!)) {
        pids.push(pid);
      }
    }
    if (pids.length > 0) {
      return { status: "busy", pids };
    }
    if (observed === 0 || incomplete) {
      return {
        status: "unknown",
        pids: [],
        reason:
          observed === 0
            ? "ps returned no process records"
            : "ps returned an unparseable process record",
      };
    }
    return { status: "idle", pids: [] };
  } catch (error) {
    return {
      status: "unknown",
      pids: [],
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
