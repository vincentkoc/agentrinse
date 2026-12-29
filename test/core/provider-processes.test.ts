import { describe, expect, it } from "vitest";

import {
  inspectProviderProcesses,
  providerProcessListArguments,
} from "../../src/core/provider-processes.js";

describe("provider process inspection", () => {
  it("requests untruncated process command lines", () => {
    expect(providerProcessListArguments()).toContain("-ww");
  });

  it("detects a provider launched through an interpreter", async () => {
    await expect(
      inspectProviderProcesses("claude", {
        runPs: async () =>
          [
            "  101 /usr/bin/node /opt/node_modules/@anthropic-ai/claude-code/cli.js",
            "  102 /usr/bin/python worker.py",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [101] });
  });

  it("detects native application and helper processes", async () => {
    await expect(
      inspectProviderProcesses("cursor", {
        runPs: async () =>
          [
            "  201 /Applications/Cursor.app/Contents/MacOS/Cursor",
            "  202 /Applications/Cursor.app/Contents/Frameworks/Cursor Helper",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [201, 202] });
  });

  it("detects Zed application and headless processes", async () => {
    await expect(
      inspectProviderProcesses("zed", {
        runPs: async () =>
          [
            "  211 /Applications/Zed.app/Contents/MacOS/zed",
            "  212 /usr/local/bin/zed-editor --headless",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [211, 212] });
  });

  it("recognizes Hermes Agent owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("hermes", {
        runPs: async () =>
          [
            "410 /opt/bin/hermes gateway run",
            "411 python -m hermes_cli.main",
            "412 python /opt/hermes-agent/gateway/run.py",
            "420 node inspect.js /data/hermes/logs/agent.log.2",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Pi owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("pi", {
        runPs: async () =>
          [
            "410 /opt/bin/pi --continue",
            "411 node /opt/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
            "412 node /opt/@mariozechner/pi-coding-agent/dist/cli.js",
            "413 node /pi/packages/coding-agent/src/cli.ts",
            "420 node inspect.js /data/pi/bin/fd-v10.3.0-x86_64-apple-darwin.tar.gz",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412, 413] });
  });

  it("recognizes Gemini CLI owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("gemini", {
        runPs: async () =>
          [
            "410 /opt/bin/gemini --resume",
            "411 node /opt/@google/gemini-cli/dist/index.js",
            "412 node /opt/tools/bundle/gemini.js",
            "420 node inspect.js /data/gemini/tmp/background-processes/background-4000001.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("treats Antigravity CLI and app processes as Gemini root owners", async () => {
    const agyHome = "/var/lib/openclaw-native/.openclaw/acpx/agy-contained/gemini";
    await expect(
      inspectProviderProcesses("gemini", {
        runPs: async () =>
          [
            "430 agy acp --gemini-dir " + agyHome + " --include-default-customizations=false",
            "431 /home/me/.local/bin/agy --prompt-interactive",
            "432 antigravity acp --process-per-session",
            "433 /Applications/Antigravity.app/Contents/MacOS/Electron",
            "440 tail -f " + agyHome + "/antigravity-cli/agy.log",
            "441 node /opt/agy-acp/dist/index.js",
            "442 /usr/bin/agyle",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [430, 431, 432, 433] });
  });

  it("recognizes T3 Code owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("t3", {
        runPs: async () =>
          [
            "410 /opt/bin/t3 serve",
            "411 node /opt/t3/dist/bin.mjs",
            "412 /Applications/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta)",
            "413 t3code-server",
            "420 node inspect.js /data/t3/userdata/logs/server.trace.ndjson.1",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412, 413] });
  });

  it("recognizes Cline CLI owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("cline", {
        runPs: async () =>
          [
            "410 /opt/bin/cline --version",
            "411 node /opt/lib/node_modules/@cline/cli/dist/index.js",
            "412 cline-hub serve",
            "420 node inspect.js /data/cline/logs/cline.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Qwen Code owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("qwen", {
        runPs: async () =>
          [
            "410 /opt/bin/qwen --version",
            "411 node /opt/lib/node_modules/@qwen-code/qwen-code/cli.js",
            "412 qwen-code serve",
            "420 node inspect.js /data/qwen/debug/3ac474e7-b6bb-407e-b15e-d04afcdcb477.txt",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Goose owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("goose", {
        runPs: async () =>
          [
            "410 /opt/bin/goose session",
            "411 goosed serve",
            "412 /Applications/Goose.app/Contents/MacOS/Goose",
            "420 node inspect.js /data/goose/logs/cli/2024-01-01/20240101_135425.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Crush owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("crush", {
        runPs: async () =>
          [
            "410 /opt/bin/crush",
            "411 crush run",
            "420 node inspect.js /data/crush/logs/crush-2024-01-02T15-04-05.123.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411] });
  });

  it("recognizes Kimi Code owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("kimi", {
        runPs: async () =>
          [
            "410 /opt/bin/kimi",
            "411 node /lib/node_modules/@moonshot-ai/kimi-code/dist/main.mjs",
            "412 /Applications/Kimi Code.app/Contents/MacOS/Kimi Code",
            "420 node inspect.js /data/kimi/logs/kimi-code.log.1",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes oh-my-pi owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("omp", {
        runPs: async () =>
          [
            "410 /opt/bin/omp",
            "411 bun /lib/node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts",
            "420 node inspect.js /data/omp/logs/omp.2024-02-29.4000001.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411] });
  });

  it("recognizes DeepSeek Harness owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("dsh", {
        runPs: async () =>
          [
            "410 /usr/bin/dsh",
            "411 node /lib/node_modules/@deepseek-ai/dsh/lib/bin.js",
            "412 /Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness",
            "420 node inspect.js /data/dsh/logs/startup-2024-02-29T10-15-48.012Z-7a3dc37c-c8a4-46ed-8299-10f44792079c.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes nanobot owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("nanobot", {
        runPs: async () =>
          [
            "410 /opt/bin/nanobot gateway",
            "411 python -m nanobot gateway",
            "412 python -m nanobot.cli.commands gateway",
            "420 node inspect.js /data/nanobot/logs/gateway.log.1",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Continue CLI owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("continue", {
        runPs: async () =>
          [
            "410 /opt/bin/cn",
            "411 node /lib/node_modules/@continuedev/cli/dist/cn.js",
            "420 node inspect.js /data/continue/logs/cn1.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411] });
  });

  it("recognizes Kilo Code owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("kilo", {
        runPs: async () =>
          [
            "410 /opt/bin/kilo serve",
            "411 kilocode",
            "412 /pkg/bin/.kilo run",
            "420 node inspect.js /data/kilo/log/2024-01-01T120000.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes Mistral Vibe owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("vibe", {
        runPs: async () =>
          [
            "410 /opt/bin/vibe",
            "411 vibe-acp",
            "412 vibe-app-server",
            "413 /pkg/_bin/vibe-rs",
            "414 python -m vibe.cli.launcher",
            "420 node inspect.js /data/vibe/logs/vibe.log.1",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412, 413, 414] });
  });

  it("recognizes Deep Agents Code owners and ignores log readers", async () => {
    await expect(
      inspectProviderProcesses("deepagents", {
        runPs: async () =>
          [
            "410 /opt/bin/deepagents-code",
            "411 dcode update",
            "412 python -m deepagents_code",
            "420 node inspect.js /data/deepagents/update_logs/20240229-143011-update.log",
          ].join("\n"),
      }),
    ).resolves.toEqual({ status: "busy", pids: [410, 411, 412] });
  });

  it("recognizes OpenCode CLI wrappers and desktop owners", async () => {
    expect(
      await inspectProviderProcesses("opencode", {
        runPs: async () =>
          [
            "501 /opt/bin/opencode serve",
            "502 node /opt/packages/cli/bin/opencode2.cjs",
            "503 /Applications/OpenCode.app/Contents/MacOS/OpenCode",
            "504 opencode-desktop",
            "505 node inspect.js /data/opencode/log/opencode.log",
          ].join("\n"),
      }),
    ).toEqual({ status: "busy", pids: [501, 502, 503, 504] });
  });

  it("fails closed on incomplete process evidence", async () => {
    await expect(
      inspectProviderProcesses("opencode", {
        runPs: async () => "not-a-process-record",
      }),
    ).resolves.toMatchObject({ status: "unknown" });
  });

  it("distinguishes OpenClaw owners from tools reviewing the repository", async () => {
    const processes = [
      "401 openclaw-gateway",
      "402 /usr/bin/node /opt/node_modules/openclaw/openclaw.mjs agent",
      "403 /Applications/OpenClaw.app/Contents/MacOS/OpenClaw",
      "404 node review.js --target-repo /project/openclaw --target-dir /tmp/checks",
      "405 bash stage-runtime.sh /staging/OpenClaw.app/Contents/Resources",
    ];
    expect(
      await inspectProviderProcesses("openclaw", { runPs: async () => processes.join("\n") }),
    ).toEqual({ status: "busy", pids: [401, 402, 403] });
  });

  it("reports idle only after parsing a complete nonmatching process list", async () => {
    await expect(
      inspectProviderProcesses("grok", {
        runPs: async () => "  301 /usr/bin/ssh host\n  302 /usr/bin/git status\n",
      }),
    ).resolves.toEqual({ status: "idle", pids: [] });
  });
});
