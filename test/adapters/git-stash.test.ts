import { describe, expect, it } from "vitest";

import { countBranchStashes } from "../../src/adapters/git/stash.js";

describe("countBranchStashes", () => {
  it("counts only stashes made on the exact branch", () => {
    const subjects = [
      "WIP on task: 1234567 fixture",
      "On task: named stash",
      "On task-2: other branch",
      "WIP on main: 1234567 fixture",
      "WIP on (no branch): 1234567 detached",
    ].join("\0");

    expect(countBranchStashes(subjects, "task")).toBe(2);
    expect(countBranchStashes(subjects, "main")).toBe(1);
    expect(countBranchStashes(subjects, "feature/task")).toBe(0);
    expect(countBranchStashes("", "task")).toBe(0);
  });
});
