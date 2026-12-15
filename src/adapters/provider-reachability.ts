import { constants, type Stats } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve, parse } from "node:path";

import type { AuditContext } from "../contracts/adapter.js";
import type { Diagnostic } from "../contracts/diagnostic.js";
import { sha256 } from "../core/digest.js";
import {
  describeProjectRegistration,
  exactProjectRegistration,
  matchesClaudeProject,
} from "../rules/claude/project-registration.js";
import type { ReachabilityIndex, ReachabilityRoot } from "../core/reachability.js";
import { codexWorkspaces } from "./codex-database.js";
import type { ProviderAdapterId } from "./provider-specs.js";

const MAX_METADATA_BYTES = 4 * 1024 * 1024;
const METADATA_READ_CHUNK_BYTES = 64 * 1024;

type JsonObject = Record<string, unknown>;

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function diagnostic(adapter: ProviderAdapterId, code: string, message: string): Diagnostic {
  return {
    severity: "warning",
    code,
    message,
    adapter,
  };
}

function sameMetadataFile(before: Stats, after: Stats): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.mode === after.mode &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs
  );
}

async function readMetadataObject(
  path: string,
  signal?: AbortSignal,
): Promise<
  | { status: "absent" }
  | { status: "invalid"; message: string }
  | { status: "available"; value: JsonObject }
> {
  signal?.throwIfAborted();
  try {
    const stats = await lstat(path);
    signal?.throwIfAborted();
    if (stats.isSymbolicLink()) {
      return { status: "invalid", message: "Metadata symlinks are not followed." };
    }
    if (!stats.isFile()) {
      return { status: "invalid", message: "Metadata path is not a regular file." };
    }
    if (stats.size > MAX_METADATA_BYTES) {
      return { status: "invalid", message: "Metadata exceeds the 4 MiB read limit." };
    }
    const handle = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      signal?.throwIfAborted();
      if (!sameMetadataFile(stats, await handle.stat())) {
        return { status: "invalid", message: "Metadata changed before it could be read." };
      }

      // The extra byte detects growth without reading past the original size by more than one byte.
      const buffer = Buffer.allocUnsafe(stats.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(
          buffer,
          offset,
          Math.min(METADATA_READ_CHUNK_BYTES, buffer.length - offset),
          offset,
        );
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      signal?.throwIfAborted();

      if (
        offset !== stats.size ||
        !sameMetadataFile(stats, await handle.stat()) ||
        !sameMetadataFile(stats, await lstat(path))
      ) {
        return { status: "invalid", message: "Metadata changed while it was being read." };
      }
      signal?.throwIfAborted();

      let value: unknown;
      try {
        value = JSON.parse(buffer.toString("utf8", 0, offset));
      } catch {
        return { status: "invalid", message: "Metadata is not valid JSON." };
      }
      return isObject(value)
        ? { status: "available", value }
        : { status: "invalid", message: "Metadata root must be a JSON object." };
    } finally {
      await handle.close();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (isMissing(error)) {
      return { status: "absent" };
    }
    return {
      status: "invalid",
      message: "Metadata file could not be safely read.",
    };
  }
}

function addPathRoot(
  index: ReachabilityIndex,
  input: {
    path: string;
    code: string;
    source: ProviderAdapterId;
    detail: string;
    field: string;
    scope?: ReachabilityRoot["scope"];
    resourceKinds?: ReachabilityRoot["resourceKinds"];
    describeMatch?: ReachabilityRoot["describeMatch"];
  },
): boolean {
  if (!isAbsolute(input.path)) {
    return false;
  }
  const path = resolve(input.path);
  index.add({
    path,
    code: input.code,
    source: input.source,
    detail: input.detail,
    ...(input.describeMatch ? { describeMatch: input.describeMatch } : {}),
    evidenceRef: sha256(`${input.source}\0${input.field}\0${path}`),
    ...(input.scope === undefined ? {} : { scope: input.scope }),
    ...(input.resourceKinds ? { resourceKinds: input.resourceKinds } : {}),
  });
  return true;
}

async function addManagedRoot(
  adapter: ProviderAdapterId,
  root: string,
  index: ReachabilityIndex,
  signal?: AbortSignal,
): Promise<Diagnostic[]> {
  signal?.throwIfAborted();
  const worktrees = join(root, "worktrees");
  try {
    const stats = await lstat(worktrees);
    signal?.throwIfAborted();
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      index.addGlobal({
        code: "unknown-provider-state",
        source: adapter,
        detail: `${adapter} managed worktree ownership could not be proven.`,
      });
      return [
        diagnostic(
          adapter,
          "PROVIDER_WORKTREE_ROOT_UNSAFE",
          "The managed worktree root must be a real directory.",
        ),
      ];
    }
    addPathRoot(index, {
      path: worktrees,
      code: "provider-managed-worktree",
      source: adapter,
      detail: `${adapter} owns this managed worktree.`,
      field: "worktrees",
      scope: "subtree",
    });
    return [];
  } catch (error) {
    signal?.throwIfAborted();
    if (isMissing(error)) {
      return [];
    }
    index.addGlobal({
      code: "unknown-provider-state",
      source: adapter,
      detail: `${adapter} managed worktree ownership could not be proven.`,
    });
    return [
      diagnostic(
        adapter,
        "PROVIDER_WORKTREE_ROOT_UNREADABLE",
        "The managed worktree root could not be inspected.",
      ),
    ];
  }
}

function parsePathArray(
  value: unknown,
  add: (path: string) => void,
): "absent" | "valid" | "invalid" {
  if (value === undefined) {
    return "absent";
  }
  if (!Array.isArray(value) || value.some((path) => typeof path !== "string")) {
    return "invalid";
  }
  for (const path of value) {
    add(path as string);
  }
  return "valid";
}

function parsePathRecord(
  value: unknown,
  add: (path: string) => void,
): "absent" | "valid" | "invalid" {
  if (value === undefined) {
    return "absent";
  }
  if (!isObject(value) || Object.values(value).some((path) => typeof path !== "string")) {
    return "invalid";
  }
  for (const path of Object.values(value)) {
    add(path as string);
  }
  return "valid";
}

function parseLocalProjects(
  metadata: JsonObject,
  add: (path: string) => void,
): "absent" | "valid" | "invalid" {
  const projects = metadata["local-projects"];
  const assignments = metadata["thread-project-assignments"];
  if (projects === undefined && assignments === undefined) {
    return "absent";
  }
  if (!isObject(projects)) {
    return "invalid";
  }
  let valid = true;
  for (const [id, project] of Object.entries(projects)) {
    if (
      !id ||
      !isObject(project) ||
      project.id !== id ||
      !Array.isArray(project.rootPaths) ||
      project.rootPaths.length === 0 ||
      parsePathArray(project.rootPaths, add) !== "valid"
    ) {
      valid = false;
    }
  }
  if (
    assignments !== undefined &&
    (!isObject(assignments) ||
      Object.values(assignments).some(
        (assignment) =>
          !isObject(assignment) ||
          assignment.projectKind !== "local" ||
          typeof assignment.projectId !== "string" ||
          !Object.hasOwn(projects, assignment.projectId),
      ))
  ) {
    valid = false;
  }
  return valid ? "valid" : "invalid";
}

// The native fallbacks cover worktree ownership only. Keep the original
// global refusal for irreversible artifact actions.
function retainArtifactHold(index: ReachabilityIndex, root: string, source: ProviderAdapterId) {
  index.add({
    path: parse(root).root,
    resourceKinds: ["build-artifact"],
    code: "unknown-provider-state",
    source,
    detail: "Provider workspace metadata is unavailable for artifact cleanup.",
  });
}

async function collectCodexReachability(
  root: string,
  index: ReachabilityIndex,
  signal?: AbortSignal,
): Promise<Diagnostic[]> {
  const diagnostics = await addManagedRoot("codex", root, index, signal);
  const metadata = await readMetadataObject(join(root, ".codex-global-state.json"), signal);
  signal?.throwIfAborted();
  const workspaces = await codexWorkspaces(root, signal);
  signal?.throwIfAborted();
  if (workspaces) {
    for (const path of workspaces.projects)
      addPathRoot(index, {
        path,
        code: "registered-project",
        source: "codex",
        field: "project_roots",
        detail: "Codex retains this project or pinned thread.",
      });
    if (
      metadata.status === "absent" &&
      (await readMetadataObject(join(root, ".codex-global-state.json"), signal)).status === "absent"
    ) {
      retainArtifactHold(index, root, "codex");
      return diagnostics;
    }
  }
  if (metadata.status !== "available" || workspaces === undefined) {
    index.addGlobal({
      code: "unknown-provider-state",
      source: "codex",
      detail: "Codex workspace metadata could not be proven.",
    });
    diagnostics.push(
      diagnostic(
        "codex",
        metadata.status === "absent"
          ? "CODEX_WORKSPACE_METADATA_MISSING"
          : "CODEX_WORKSPACE_METADATA_INVALID",
        metadata.status === "absent"
          ? "Codex workspace metadata is unavailable."
          : metadata.status === "available"
            ? "Codex project and pin records could not be verified."
            : metadata.message,
      ),
    );
    return diagnostics;
  }

  let invalidPath = false;
  const add = (code: string, detail: string, field: string) => (path: string) => {
    if (!addPathRoot(index, { path, code, source: "codex", detail, field })) {
      invalidPath = true;
    }
  };
  const fieldStates = [
    parseLocalProjects(
      metadata.value,
      add("recent-session", "Codex retains this local project workspace.", "local-projects"),
    ),

    parsePathArray(
      metadata.value["active-workspace-roots"],
      add("active-session", "Codex marks this workspace as active.", "active-workspace-roots"),
    ),
    parsePathArray(
      metadata.value["electron-saved-workspace-roots"],
      add(
        "recent-session",
        "Codex retains this saved workspace.",
        "electron-saved-workspace-roots",
      ),
    ),
    parsePathRecord(metadata.value["thread-workspace-root-hints"], (path) => {
      if (
        path.includes("\0") ||
        !addPathRoot(index, {
          path,
          code: "recent-session",
          source: "codex",
          field: "thread-workspace-root-hints",
          detail: "Codex thread metadata references this workspace.",
          ...(workspaces ? { resourceKinds: ["build-artifact"] as const } : {}),
        })
      )
        invalidPath = true;
    }),
  ];

  if (
    invalidPath ||
    fieldStates.includes("invalid") ||
    fieldStates.every((state) => state === "absent")
  ) {
    index.addGlobal({
      code: "unknown-provider-state",
      source: "codex",
      detail: "Codex workspace metadata is unsupported or incomplete.",
    });
    diagnostics.push(
      diagnostic(
        "codex",
        "CODEX_WORKSPACE_METADATA_UNSUPPORTED",
        "Codex workspace metadata contains unsupported path fields.",
      ),
    );
  }
  return diagnostics;
}

async function claudeProjectNames(root: string, signal?: AbortSignal) {
  try {
    const projects = join(root, "projects");
    const sessions = join(root, "sessions");
    if ((await realpath(projects)) !== projects || (await realpath(sessions)) !== sessions) return;
    const before = await lstat(projects);
    const sessionsBefore = await lstat(sessions);
    if (!before.isDirectory() || !sessionsBefore.isDirectory()) return;
    const entries = await readdir(projects, { withFileTypes: true });
    if (entries.some((entry) => !entry.isDirectory() || !/^-[a-zA-Z0-9-]+$/u.test(entry.name)))
      return;
    if (
      (await readdir(sessions)).length ||
      !sameMetadataFile(sessionsBefore, await lstat(sessions)) ||
      !sameMetadataFile(before, await lstat(projects))
    )
      return;
    signal?.throwIfAborted();
    return new Set(entries.map((entry) => entry.name.toLowerCase()));
  } catch {
    signal?.throwIfAborted();
    return;
  }
}

async function collectClaudeReachability(
  context: AuditContext,
  root: string,
  index: ReachabilityIndex,
): Promise<Diagnostic[]> {
  const diagnostics = await addManagedRoot("claude", root, index, context.signal);
  const metadata = await readMetadataObject(join(context.home, ".claude.json"), context.signal);
  context.signal?.throwIfAborted();
  if (metadata.status === "available" && !Object.hasOwn(metadata.value, "projects")) {
    const names = await claudeProjectNames(root, context.signal);
    if (names) {
      index.add({
        path: root,
        source: "claude",
        ...exactProjectRegistration,
        matchesPath: (path) => matchesClaudeProject(path, names),
      });
      retainArtifactHold(index, root, "claude");
      return diagnostics;
    }
  }
  if (metadata.status !== "available" || !isObject(metadata.value.projects)) {
    index.addGlobal({
      code: "unknown-provider-state",
      source: "claude",
      detail: "Claude project metadata could not be proven.",
    });
    diagnostics.push(
      diagnostic(
        "claude",
        metadata.status === "absent"
          ? "CLAUDE_PROJECT_METADATA_MISSING"
          : "CLAUDE_PROJECT_METADATA_INVALID",
        metadata.status === "available"
          ? "Claude project metadata must contain a projects object."
          : metadata.status === "absent"
            ? "Claude project metadata is unavailable."
            : metadata.message,
      ),
    );
    return diagnostics;
  }

  let invalidPath = false;
  for (const path of Object.keys(metadata.value.projects)) {
    if (
      !addPathRoot(index, {
        path,
        ...exactProjectRegistration,
        source: "claude",
        describeMatch: describeProjectRegistration,
        field: "projects",
      })
    ) {
      invalidPath = true;
    }
  }
  if (invalidPath) {
    index.addGlobal({
      code: "unknown-provider-state",
      source: "claude",
      detail: "Claude project metadata contains unsupported workspace paths.",
    });
    diagnostics.push(
      diagnostic(
        "claude",
        "CLAUDE_PROJECT_METADATA_UNSUPPORTED",
        "Claude project metadata contains non-absolute workspace paths.",
      ),
    );
  }
  return diagnostics;
}

export async function collectProviderReachability(
  adapter: ProviderAdapterId,
  context: AuditContext,
  root: string,
  index: ReachabilityIndex,
): Promise<Diagnostic[]> {
  if (adapter === "codex") {
    return collectCodexReachability(root, index, context.signal);
  }
  if (adapter === "claude") {
    return collectClaudeReachability(context, root, index);
  }
  return [];
}
