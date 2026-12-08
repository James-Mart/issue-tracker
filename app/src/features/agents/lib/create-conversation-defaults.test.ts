import { describe, expect, it } from "vitest";
import { COMPOSER_25_PIN_ID } from "@server/services/built-in-model-pins";
import type { ProjectRecord } from "@/features/issues/lib/build-tree";
import { COMPOSER_TEST_PIN } from "./pin-test-fixtures";
import {
  NEW_CONVERSATION_DEFAULT_PROJECT_ID,
  defaultNewConversationModelId,
  defaultNewConversationProjectId,
} from "./create-conversation-defaults";

function project(
  id: string,
  workspace?: string,
): ProjectRecord {
  return {
    id,
    kind: "project",
    title: id,
    ...(workspace !== undefined ? { workspace } : {}),
  } as ProjectRecord;
}

describe("create-conversation defaults", () => {
  it("returns pinned defaults when the workspace and available pins support them", () => {
    expect(
      defaultNewConversationProjectId([
        project(NEW_CONVERSATION_DEFAULT_PROJECT_ID, "/ws"),
      ]),
    ).toBe(NEW_CONVERSATION_DEFAULT_PROJECT_ID);

    expect(defaultNewConversationModelId([COMPOSER_TEST_PIN])).toBe(
      COMPOSER_25_PIN_ID,
    );
  });
});