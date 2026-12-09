import { existsSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  dir,
  EFFORT,
  loadService,
  PROJECT,
  seedProjectEffort,
  useApplyTestFixtures,
} from "./apply.test-fixtures.js";

useApplyTestFixtures();

describe("apply — story-scoped doc", () => {
  // A stacked Story `feat` (forked off `base`) with one Task, plus `base` and
  // its own Task. Rooting the doc at `feat` reconciles only feat + its Tasks;
  // base and its Task are outside feat's subtree, and feat's fork point (which
  // a story doc cannot express) must be preserved.
  it("reconciles the Story's Task list, preserves the fork point, and leaves the rest", async () => {
    seedProjectEffort();
    const { apply, list } = await loadService();
    await apply({
      project: PROJECT,
      effort: EFFORT,
      root: {
        id: "root-a",
        children: [
          {
            kind: "story",
            id: "base",
            title: "Base",
            children: [
              { kind: "task", id: "base-c", title: "Base commit" },
              {
                kind: "story",
                id: "feat",
                title: "Feat",
                children: [{ kind: "task", id: "feat-old", title: "Old commit" }],
              },
            ],
          },
        ],
      },
    });

    const summary = await apply({
      project: PROJECT,
      story: {
        id: "feat",
        title: "Feat",
        children: [{ kind: "task", id: "feat-new", title: "New commit" }],
      },
    }, { allowDeletions: true });

    expect(summary.created).toEqual(["feat-new"]);
    expect(summary.deleted).toEqual(["feat-old"]);
    expect(existsSync(join(dir, EFFORT, "items", "feat-old"))).toBe(false);

    const byId = new Map(list().issues.map((i) => [i.id, i]));
    // The fork point is preserved even though the story doc never declared it.
    const feat = byId.get("feat");
    expect(feat?.kind === "story" ? feat.stackedOn : undefined).toBe("base");
    // base and its Task sit outside feat's subtree, so they are untouched.
    expect(byId.get("base")?.kind).toBe("story");
    expect(byId.get("base-c")?.kind).toBe("task");
    expect(list().problems).toEqual([]);
  });
});
