import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureDirectory } from "../helpers/fixture-directory.js";
import { describe, expect, it, vi } from "vitest";

import { resolveProviderRoot } from "../../src/adapters/provider-root.js";
import { PROVIDER_SPECS } from "../../src/adapters/provider-specs.js";

describe("resolveProviderRoot", () => {
  it("only uses a generic environment override when the caller supplies it", () => {
    vi.stubEnv("KIMI_CODE_HOME", "/fixture/ambient");
    try {
      expect(resolveProviderRoot(PROVIDER_SPECS.kimi, "/fixture/home")).toBe(
        "/fixture/home/.kimi-code",
      );
      expect(
        resolveProviderRoot(PROVIDER_SPECS.kimi, "/fixture/home", { environment: process.env }),
      ).toBe("/fixture/ambient");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the Kimi Code home independently of legacy Kimi locations", () => {
    const spec = PROVIDER_SPECS.kimi;
    const home = "/fixture/home";
    const environment = { KIMI_CODE_HOME: "/fixture/kimi" };
    expect(
      resolveProviderRoot(spec, home, { environment: { KIMI_SHARE_DIR: "/fixture/legacy" } }),
    ).toBe("/fixture/home/.kimi-code");
    expect(resolveProviderRoot(spec, home, { environment })).toBe("/fixture/kimi");
    expect(resolveProviderRoot(spec, home, { environment, root: "/fixture/selected" })).toBe(
      "/fixture/selected",
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { KIMI_CODE_HOME: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("uses the selected oh-my-pi profile and its own migration state", () => {
    const spec = PROVIDER_SPECS.omp;
    const home = createFixtureDirectory(join(tmpdir(), "agentrinse-omp-"));
    const state = join(home, "state");
    const environment = { XDG_STATE_HOME: state, PI_PROFILE: "work" };
    const current = (env: NodeJS.ProcessEnv) =>
      resolveProviderRoot(spec, home, { platform: "linux", environment: env });
    const profile = join("profiles", "work");
    mkdirSync(join(state, "omp"), { recursive: true });
    expect(current(environment)).toBe(join(home, ".omp", profile));
    expect(current({ ...environment, OMP_PROFILE: "" })).toBe(join(state, "omp"));
    expect(
      current({ ...environment, OMP_PROFILE: "default", PI_CODING_AGENT_DIR: join(home, "other") }),
    ).toBe(join(home, ".omp"));
    mkdirSync(join(state, "omp", profile), { recursive: true });
    expect(current(environment)).toBe(join(state, "omp", profile));
    expect(() => current({ OMP_PROFILE: "../other" })).toThrow(/profile/);
    expect(() => current({ PI_CONFIG_DIR: "../other" })).toThrow(/root/);
    expect(() => current({ XDG_STATE_HOME: "relative" })).toThrow(/absolute/);
  });

  it("resolves the Goose state directory separately from data and configuration", () => {
    const spec = PROVIDER_SPECS.goose;
    const environment = { GOOSE_PATH_ROOT: "/fixture/other", XDG_STATE_HOME: "/fixture/state" };
    const home = "/fixture/home";
    expect(resolveProviderRoot(spec, home, { environment: {} })).toBe(
      "/fixture/home/.local/state/goose",
    );
    expect(
      resolveProviderRoot(spec, home, {
        environment: { XDG_STATE_HOME: environment.XDG_STATE_HOME },
      }),
    ).toBe("/fixture/state/goose");
    expect(resolveProviderRoot(spec, home, { environment })).toBe("/fixture/other/state");
    expect(resolveProviderRoot(spec, home, { environment, root: "/fixture/selected" })).toBe(
      "/fixture/selected",
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { GOOSE_PATH_ROOT: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("uses Qwen's runtime override before its global home", () => {
    const spec = PROVIDER_SPECS.qwen;
    const environment = { QWEN_HOME: "/fixture/other", QWEN_RUNTIME_DIR: "/fixture/runtime" };
    const home = "/fixture/home";
    expect(
      resolveProviderRoot(spec, home, { environment: { QWEN_HOME: environment.QWEN_HOME } }),
    ).toBe("/fixture/other");
    expect(resolveProviderRoot(spec, home, { environment })).toBe("/fixture/runtime");
    expect(resolveProviderRoot(spec, home, { environment, root: "/fixture/selected" })).toBe(
      "/fixture/selected",
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { QWEN_RUNTIME_DIR: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("distinguishes the Cline home from the data directory", () => {
    const spec = PROVIDER_SPECS.cline;
    const environment = { CLINE_DIR: "/fixture/other", CLINE_DATA_DIR: "/fixture/data" };
    const home = "/fixture/home";
    expect(resolveProviderRoot(spec, home, { environment: {} })).toBe("/fixture/home/.cline/data");
    expect(
      resolveProviderRoot(spec, home, { environment: { CLINE_DIR: environment.CLINE_DIR } }),
    ).toBe("/fixture/other/data");
    expect(resolveProviderRoot(spec, home, { environment })).toBe("/fixture/data");
    expect(resolveProviderRoot(spec, home, { environment, root: "/fixture/selected" })).toBe(
      "/fixture/selected",
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { CLINE_DATA_DIR: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("treats GEMINI_CLI_HOME as the parent and an explicit root as the data directory", () => {
    const spec = PROVIDER_SPECS.gemini;
    const environment = { GEMINI_CLI_HOME: "/fixture/other" };
    expect(resolveProviderRoot(spec, "/fixture/home", { environment: {} })).toBe(
      "/fixture/home/.gemini",
    );
    expect(resolveProviderRoot(spec, "/fixture/home", { environment })).toBe(
      "/fixture/other/.gemini",
    );
    expect(
      resolveProviderRoot(spec, "/fixture/home", { environment, root: "/fixture/selected" }),
    ).toBe("/fixture/selected");
    expect(() =>
      resolveProviderRoot(spec, "/fixture/home", { environment: { GEMINI_CLI_HOME: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("resolves one OpenClaw state directory in profile, state and explicit-root order", () => {
    const spec = PROVIDER_SPECS.openclaw;
    const home = "/fixture/home";
    const environment = { OPENCLAW_HOME: "/fixture/custom", OPENCLAW_PROFILE: "Work-2" };
    expect(resolveProviderRoot(spec, home, { environment: {} })).toBe("/fixture/home/.openclaw");
    expect(
      resolveProviderRoot(spec, home, {
        environment: { ...environment, OPENCLAW_PROFILE: "DEFAULT" },
      }),
    ).toBe("/fixture/custom/.openclaw");
    expect(resolveProviderRoot(spec, home, { environment })).toBe(
      "/fixture/custom/.openclaw-Work-2",
    );
    const overrides = { ...environment, OPENCLAW_STATE_DIR: "/fixture/state" };
    expect(resolveProviderRoot(spec, home, { environment: overrides })).toBe("/fixture/state");
    expect(
      resolveProviderRoot(spec, home, { environment: overrides, root: "/fixture/explicit" }),
    ).toBe("/fixture/explicit");
  });

  it.each([
    { OPENCLAW_STATE_DIR: "relative" },
    { OPENCLAW_HOME: "relative" },
    { OPENCLAW_PROFILE: "../other" },
  ])("refuses an ambiguous OpenClaw root (%j)", (environment) => {
    expect(() =>
      resolveProviderRoot(PROVIDER_SPECS.openclaw, "/fixture/home", { environment }),
    ).toThrow();
  });

  it("prefers an explicit root over the Claude environment", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.claude, "/fixture/home", {
        root: "/fixture/configured-claude",
        environment: { CLAUDE_CONFIG_DIR: "/fixture/environment-claude" },
      }),
    ).toBe("/fixture/configured-claude");
  });

  it("uses an absolute CLAUDE_CONFIG_DIR before the default", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.claude, "/fixture/home", {
        environment: { CLAUDE_CONFIG_DIR: "/fixture/environment-claude" },
      }),
    ).toBe("/fixture/environment-claude");
  });

  it("falls back to the Claude directory under the audited home", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.claude, "/fixture/home", {
        environment: {},
      }),
    ).toBe("/fixture/home/.claude");
  });

  it("rejects a relative CLAUDE_CONFIG_DIR", () => {
    expect(() =>
      resolveProviderRoot(PROVIDER_SPECS.claude, "/fixture/home", {
        environment: { CLAUDE_CONFIG_DIR: "relative/claude" },
      }),
    ).toThrow("CLAUDE_CONFIG_DIR must be an absolute path");
  });

  it("prefers an explicit root over COPILOT_HOME", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.copilot, "/fixture/home", {
        root: "/fixture/configured-copilot",
        environment: { COPILOT_HOME: "/fixture/environment-copilot" },
      }),
    ).toBe("/fixture/configured-copilot");
  });

  it("uses an absolute COPILOT_HOME before the default", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.copilot, "/fixture/home", {
        environment: { COPILOT_HOME: "/fixture/environment-copilot" },
      }),
    ).toBe("/fixture/environment-copilot");
  });

  it("falls back to the Copilot directory under the audited home", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.copilot, "/fixture/home", {
        environment: {},
      }),
    ).toBe("/fixture/home/.copilot");
  });

  it("rejects a relative COPILOT_HOME", () => {
    expect(() =>
      resolveProviderRoot(PROVIDER_SPECS.copilot, "/fixture/home", {
        environment: { COPILOT_HOME: "relative/copilot" },
      }),
    ).toThrow("COPILOT_HOME must be an absolute path");
  });

  it("prefers an explicit root over GROK_HOME", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.grok, "/fixture/home", {
        root: "/fixture/configured-grok",
        environment: { GROK_HOME: "/fixture/environment-grok" },
      }),
    ).toBe("/fixture/configured-grok");
  });

  it("uses an absolute GROK_HOME before the default", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.grok, "/fixture/home", {
        environment: { GROK_HOME: "/fixture/environment-grok" },
      }),
    ).toBe("/fixture/environment-grok");
  });

  it("falls back to the Grok directory under the audited home", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.grok, "/fixture/home", {
        environment: {},
      }),
    ).toBe("/fixture/home/.grok");
  });

  it("rejects a relative GROK_HOME", () => {
    expect(() =>
      resolveProviderRoot(PROVIDER_SPECS.grok, "/fixture/home", {
        environment: { GROK_HOME: "relative/grok" },
      }),
    ).toThrow("GROK_HOME must be an absolute path");
  });

  it("uses the Deep Agents Code updater cache independently of the selected profile", () => {
    const spec = PROVIDER_SPECS.deepagents;
    const home = "/fixture/home";
    const environment = {
      DEEPAGENTS_HOME: "/fixture/profile",
      XDG_CACHE_HOME: "/fixture/cache",
      LOCALAPPDATA: "/fixture/local",
    };
    const root = (platform: NodeJS.Platform) =>
      resolveProviderRoot(spec, home, { platform, environment });
    expect(root("darwin")).toBe("/fixture/home/Library/Caches/deepagents-code");
    expect(root("linux")).toBe("/fixture/cache/deepagents-code");
    expect(root("win32")).toBe("/fixture/local/deepagents-code");
    expect(
      resolveProviderRoot(spec, home, {
        platform: "linux",
        environment: { XDG_CACHE_HOME: "relative" },
      }),
    ).toBe("/fixture/home/.cache/deepagents-code");
  });

  it("keeps Kilo and OpenCode data roots separate", () => {
    const home = "/fixture/home";
    const spec = PROVIDER_SPECS.kilo;
    const environment = { XDG_DATA_HOME: "/fixture/data" };
    expect(resolveProviderRoot(spec, home, { environment: {} })).toBe(
      "/fixture/home/.local/share/kilo",
    );
    expect(
      resolveProviderRoot(spec, home, { environment: { XDG_DATA_HOME: "/fixture/data\r\n" } }),
    ).toBe("/fixture/data/kilo");
    expect(resolveProviderRoot(PROVIDER_SPECS.opencode, home, { environment })).toBe(
      "/fixture/data/opencode",
    );
    expect(() =>
      resolveProviderRoot(spec, home, { environment: { XDG_DATA_HOME: "relative" } }),
    ).toThrow(/absolute/);
  });

  it("uses FLATPAK_XDG_DATA_HOME for Zed before XDG_DATA_HOME", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.zed, "/fixture/home", {
        platform: "linux",
        environment: {
          FLATPAK_XDG_DATA_HOME: "/fixture/flatpak-data",
          XDG_DATA_HOME: "/fixture/xdg-data",
        },
      }),
    ).toBe("/fixture/flatpak-data/zed");
  });

  it("uses XDG_DATA_HOME for Zed on Linux", () => {
    expect(
      resolveProviderRoot(PROVIDER_SPECS.zed, "/fixture/home", {
        platform: "linux",
        environment: { XDG_DATA_HOME: "/fixture/xdg-data" },
      }),
    ).toBe("/fixture/xdg-data/zed");
  });

  it("rejects a relative Zed XDG data root", () => {
    expect(() =>
      resolveProviderRoot(PROVIDER_SPECS.zed, "/fixture/home", {
        platform: "linux",
        environment: { XDG_DATA_HOME: "relative/zed-data" },
      }),
    ).toThrow("XDG_DATA_HOME must be an absolute path");
  });
});
