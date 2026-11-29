import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  baseDoc,
  dir,
  EFFORT,
  loadService,
  PROJECT,
  seedProjectEffort,
  useApplyTestFixtures,
} from "./apply.test-fixtures.js";

useApplyTestFixtures();

describe("apply — create from empty", () => {
  it("mints the work root and creates its declared tree with inferred relationships", async () => {
    seedProjectEffort();
    const { apply, list } = await loadService();
    const summary = await apply(baseDoc());

    expect(summary.created.sort()).toEqual(["b1", "b1s", "b2", "c1", "root-a"].sort());
    expect(summary.updated).toEqual([]);
    expect(summary.deleted).toEqual([]);

    const result = list();
    expect(result.problems).toEqual([]);
    const byId = new Map(result.issues.map((i) => [i.id, i]));

    const root = byId.get("root-a");
    if (root?.kind !== "root") throw new Error("root-a missing");
    expect(root.partOf).toBe(PROJECT);
    expect(root.effort).toBe(EFFORT);

    const b1 = byId.get("b1");
    if (b1?.kind !== "story") throw new Error("b1 missing");
    expect(b1.partOf).toBe("root-a");
    expect(b1.stackedOn).toBeUndefined();
    expect("mergeBase" in b1).toBe(false);
    expect(result.derived.b1?.mergeBase).toBe("main");

    const b1s = byId.get("b1s");
    if (b1s?.kind !== "story") throw new Error("b1s missing");
    expect(b1s.partOf).toBe("root-a");
    expect(b1s.stackedOn).toBe("b1");
    // Parent has no branchName yet — derived mergeBase unset.
    expect(result.derived.b1s?.mergeBase).toBeUndefined();

    const b2 = byId.get("b2");
    if (b2?.kind !== "story") throw new Error("b2 missing");
    expect(b2.partOf).toBe("root-a");
    expect(b2.stackedOn).toBeUndefined();
    expect(result.derived.b2?.mergeBase).toBe("main");

    const c1 = byId.get("c1");
    if (c1?.kind !== "task") throw new Error("c1 missing");
    expect(c1.partOf).toBe("b1");
    expect(c1.status).toBe("todo");

    // Every Story and Task lands in the Effort's items with a default heading.
    expect(readFileSync(join(dir, EFFORT, "items", "b1", "description.md"), "utf8")).toBe(
      "# Branch one\n",
    );
  });
});
