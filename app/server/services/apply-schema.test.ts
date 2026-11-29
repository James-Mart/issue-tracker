import { describe, expect, it } from "vitest";
import { parseApplyDoc } from "./apply-schema";

describe("parseApplyDoc", () => {
  it("rejects unknown keys", () => {
    const result = parseApplyDoc({
      project: "p",
      effort: "e",
      root: { id: "r", bogus: 1 },
    });
    expect(result.ok).toBe(false);
  });

  it("detects a duplicate id nested deep in the tree", () => {
    const result = parseApplyDoc({
      project: "p",
      effort: "e",
      root: {
        id: "r",
        children: [
          {
            kind: "story",
            id: "b",
            title: "B",
            children: [{ kind: "task", id: "b", title: "collides with story" }],
          },
        ],
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('duplicate id "b"');
  });
});
