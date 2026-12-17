import { describe, expect, it } from "vitest";

import { classifyStashes } from "../../src/adapters/git/stash.js";

describe("classifyStashes", () => {
  it("separates exact branch matches, other branches, and unknown ownership", () => {
    const subjects = [
      "WIP on task: 1234567 fixture",
      "On task: named stash",
      "On task-2: other branch",
      "WIP on main: 1234567 fixture",
      "WIP on (no branch): 1234567 detached",
      "custom stash-store subject",
    ].join("\0");

    expect(classifyStashes(subjects, "task")).toEqual({
      stashedEntries: 2,
      otherBranchStashedEntries: 2,
      unclassifiedStashedEntries: 2,
    });
    expect(classifyStashes(subjects, "main").stashedEntries).toBe(1);
    expect(classifyStashes(subjects, "feature/task").stashedEntries).toBe(0);
    expect(classifyStashes("", "task")).toEqual({
      stashedEntries: 0,
      otherBranchStashedEntries: 0,
      unclassifiedStashedEntries: 0,
    });
  });

  it.each(["task", "refs/heads/task"])("preserves the literal short branch %s", (branch) => {
    expect(
      classifyStashes("On task: one\0WIP on refs/heads/task: two\0On task-2: other\0", branch),
    ).toEqual({
      stashedEntries: 1,
      otherBranchStashedEntries: 2,
      unclassifiedStashedEntries: 0,
    });
  });

  it("holds native-looking subjects with impossible branch labels", () => {
    const labels = [
      "task..backup",
      "HEAD",
      "-task",
      "task.",
      ".task",
      "task/.hidden",
      "task.lock/backup",
      "task//backup",
      "/task",
      "task/",
      "task@{1}",
      "task~1",
      "task^",
      "task?",
      "task*",
      "task[1]",
      "task\\backup",
      "task\u007f",
    ];
    expect(
      classifyStashes(labels.map((label) => `On ${label}: parked`).join("\0"), "task"),
    ).toEqual({
      stashedEntries: 0,
      otherBranchStashedEntries: 0,
      unclassifiedStashedEntries: labels.length,
    });
  });

  it.each(["@", "task./backup", "task\u00a0backup"])("accepts Git-valid label %s", (branch) => {
    expect(classifyStashes(`On ${branch}: parked\0`, branch)).toEqual({
      stashedEntries: 1,
      otherBranchStashedEntries: 0,
      unclassifiedStashedEntries: 0,
    });
  });

  it("does not hide empty, malformed, or unattributable entries", () => {
    expect(classifyStashes("\0On task\0On : empty\0", "task").unclassifiedStashedEntries).toBe(3);
    expect(classifyStashes("On task: parked\0", undefined).unclassifiedStashedEntries).toBe(1);
  });
});
