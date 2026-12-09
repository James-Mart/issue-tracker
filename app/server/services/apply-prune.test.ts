import { existsSync, writeFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import type { EffortApplyDoc } from "./apply-schema.js";
import {
  dir,
  EFFORT,
  loadService,
  PROJECT,
  recordDir,
  seedProjectEffort,
  useApplyTestFixtures,
} from "./apply.test-fixtures.js";

useApplyTestFixtures();

describe("apply — prune with allowDeletions", () => {
  it("removes omitted Stories with their Tasks and stacked children, inside the root only", async () => {
    // root-a holds b1 (kept) and b2 (to prune). b2 carries a Task (c2) and a
    // stacked child (b2s), so pruning b2 cascades through both. b2s carries a
    // comments.jsonl so we can prove the whole node directory is gone. root-b
    // in the same Effort is outside the doc's scope and stays.
    seedProjectEffort();
    const { apply, list } = await loadService();
    const full: EffortApplyDoc = {
      project: PROJECT,
      effort: EFFORT,
      root: {
        id: "root-a",
        children: [
          { kind: "story", id: "b1", title: "B1" },
          {
            kind: "story",
            id: "b2",
            title: "B2",
            children: [
              { kind: "task", id: "c2", title: "C2" },
              { kind: "story", id: "b2s", title: "B2 stacked" },
            ],
          },
        ],
      },
    };
    await apply(full);
    await apply({
      project: PROJECT,
      effort: EFFORT,
      root: { id: "root-b", children: [{ kind: "story", id: "other", title: "Other" }] },
    });
    writeFileSync(join(recordDir("b2s"), "comments.jsonl"), '{"role":"agent","body":"progress"}\n');
    const b2sDir = recordDir("b2s");

    const summary = await apply({
      ...full,
      root: { id: "root-a", children: [{ kind: "story", id: "b1", title: "B1" }] },
    }, { allowDeletions: true });
    expect(summary.deleted.sort()).toEqual(["b2", "b2s", "c2"].sort());

    const result = list();
    expect(result.problems).toEqual([]);
    const ids = result.issues.map((i) => i.id);
    expect(ids).not.toContain("b2");
    expect(ids).not.toContain("c2");
    expect(ids).not.toContain("b2s");
    expect(ids).toEqual(expect.arrayContaining(["root-a", "b1", "root-b", "other"]));

    // Pruning removes the node directories (comments.jsonl included), not just ids.
    for (const id of ["b2", "c2", "b2s"]) {
      expect(existsSync(join(dir, EFFORT, "items", id))).toBe(false);
    }
    expect(existsSync(b2sDir)).toBe(false);
    expect(existsSync(join(dir, EFFORT, "items", "b1"))).toBe(true);
  });
});
