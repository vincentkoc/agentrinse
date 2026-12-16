import { ompStateRoot } from "../rules/omp/state-root.js";
import { isOpenClawProfileName } from "../rules/openclaw/profile.js";
import { isAbsolute, join, resolve } from "node:path";

import type { ProviderSpec } from "./provider-specs.js";

export type ProviderRootOptions = {
  root?: string;
  environment?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
};

function resolveAbsoluteEnvironmentPath(
  name: string,
  value: string | undefined,
): string | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  if (!isAbsolute(value)) {
    throw new Error(`${name} must be an absolute path`);
  }
  return resolve(value);
}

export function resolveProviderRoot(
  spec: ProviderSpec,
  home: string,
  options: ProviderRootOptions = {},
): string {
  if (options.root !== undefined) {
    if (spec.id === "openclaw" && !isAbsolute(options.root)) {
      throw new Error("OpenClaw adapter root must be an absolute path");
    }
    return resolve(options.root);
  }
  if (spec.id === "openclaw") {
    const environment = options.environment ?? process.env;
    const stateDir = resolveAbsoluteEnvironmentPath(
      "OPENCLAW_STATE_DIR",
      environment.OPENCLAW_STATE_DIR?.trim(),
    );
    if (stateDir !== undefined) {
      return stateDir;
    }
    const ownerHome =
      resolveAbsoluteEnvironmentPath("OPENCLAW_HOME", environment.OPENCLAW_HOME?.trim()) ?? home;
    const profile = environment.OPENCLAW_PROFILE?.trim();
    if (!profile || profile.toLowerCase() === "default") {
      return spec.defaultRoot(ownerHome, options.platform ?? process.platform);
    }
    if (!isOpenClawProfileName(profile)) {
      throw new Error("Invalid OPENCLAW_PROFILE");
    }
    return join(ownerHome, `.openclaw-${profile}`);
  }
  if (spec.id === "omp")
    return ompStateRoot(
      home,
      options.environment ?? process.env,
      options.platform ?? process.platform,
    );
  if (spec.id === "deepagents") {
    const platform = options.platform ?? process.platform;
    const env = options.environment ?? process.env;
    // The updater ignores relative XDG paths and uses the OS cache even for custom profiles.
    if (platform === "win32") {
      const data = resolveAbsoluteEnvironmentPath("LOCALAPPDATA", env.LOCALAPPDATA);
      if (data) return join(data, "deepagents-code");
    } else if (platform !== "darwin" && env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME))
      return join(env.XDG_CACHE_HOME, "deepagents-code");
  }
  if (spec.id === "goose") {
    const env = options.environment ?? process.env;
    const root = resolveAbsoluteEnvironmentPath("GOOSE_PATH_ROOT", env.GOOSE_PATH_ROOT);
    if (root) return join(root, "state");
    const stateHome = resolveAbsoluteEnvironmentPath("XDG_STATE_HOME", env.XDG_STATE_HOME);
    if (stateHome) return join(stateHome, "goose");
  }
  if (spec.id === "qwen") {
    const env = options.environment ?? process.env;
    const root =
      resolveAbsoluteEnvironmentPath("QWEN_RUNTIME_DIR", env.QWEN_RUNTIME_DIR) ??
      resolveAbsoluteEnvironmentPath("QWEN_HOME", env.QWEN_HOME);
    if (root) return root;
  }
  if (spec.id === "cline") {
    const env = options.environment ?? process.env;
    const data = resolveAbsoluteEnvironmentPath("CLINE_DATA_DIR", env.CLINE_DATA_DIR?.trim());
    if (data) return data;
    const dir = resolveAbsoluteEnvironmentPath("CLINE_DIR", env.CLINE_DIR?.trim());
    if (dir) return join(dir, "data");
  }
  if (spec.id === "gemini") {
    // GEMINI_CLI_HOME replaces the home directory, not the .gemini directory.
    const ownerHome = resolveAbsoluteEnvironmentPath(
      "GEMINI_CLI_HOME",
      (options.environment ?? process.env).GEMINI_CLI_HOME,
    );
    if (ownerHome !== undefined)
      return spec.defaultRoot(ownerHome, options.platform ?? process.platform);
  }
  if (spec.id === "opencode" || spec.id === "kilo") {
    const value = (options.environment ?? process.env).XDG_DATA_HOME;
    // Kilo strips line breaks in XDG paths before joining the app name.
    const dataHome = resolveAbsoluteEnvironmentPath(
      "XDG_DATA_HOME",
      spec.id === "kilo" ? value?.replace(/[\r\n]+/gu, "") : value,
    );
    if (dataHome !== undefined) return join(dataHome, spec.id);
  }
  if (
    spec.id === "zed" &&
    (options.platform ?? process.platform) !== "darwin" &&
    (options.platform ?? process.platform) !== "win32"
  ) {
    const environment = options.environment ?? process.env;
    const dataHome =
      resolveAbsoluteEnvironmentPath("FLATPAK_XDG_DATA_HOME", environment.FLATPAK_XDG_DATA_HOME) ??
      resolveAbsoluteEnvironmentPath("XDG_DATA_HOME", environment.XDG_DATA_HOME);
    if (dataHome !== undefined) {
      return join(dataHome, "zed");
    }
  }
  const environmentVariable = spec.environmentRoot;
  if (environmentVariable !== undefined) {
    const configuredRoot = resolveAbsoluteEnvironmentPath(
      environmentVariable,
      options.environment?.[environmentVariable],
    );
    if (configuredRoot !== undefined) {
      return configuredRoot;
    }
  }
  return resolve(spec.defaultRoot(resolve(home), options.platform ?? process.platform));
}
