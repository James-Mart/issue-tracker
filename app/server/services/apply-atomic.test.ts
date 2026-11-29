import { existsSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  baseDoc,
  dir,
  EFFORT,
  loadService,
  seedProjectEffort,
  snapshot,
  useApplyTestFixtures,
} from "./apply.test-fixtures.js";

useApplyTestFixtures();

describe("apply — atomic rejection", () => {
  it("makes no partial writes when a later node is refused", async () => {
    seedProjectEffort();
    const { apply } = await loadService();
    await apply(baseDoc());

    const before = snapshot();

    // A new work root whose first Story is new and whose second reuses an id
    // from another root. The mint and the first Story are staged before the
    // refusal, so nothing may be written.
    const doc = baseDoc();
    doc.root = {
      id: "root-c",
      children: [
        { kind: "story", id: "b3", title: "Branch three" },
        { kind: "story", id: "b1", title: "Branch one" },
      ],
    };

    await expect(apply(doc)).rejects.toThrow(/already exists outside the target root "root-c"/);

    expect(existsSync(join(dir, EFFORT, "roots", "root-c"))).toBe(false);
    expect(existsSync(join(dir, EFFORT, "items", "b3"))).toBe(false);
    expect(snapshot()).toBe(before);
  });
});
