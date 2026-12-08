import { COMPOSER_25_PIN_ID } from "@server/services/built-in-model-pins";
import type { PinView } from "@server/services/model-pins";
import type { ProjectRecord } from "@/features/issues/lib/build-tree";
import { availablePinId } from "@/lib/model-pins";

export const NEW_CONVERSATION_DEFAULT_PROJECT_ID = "issue-tracker";

/** Whether the project has a workspace path agents can run in. */
export function projectHasUsableWorkspace(project: ProjectRecord): boolean {
  return Boolean(project.workspace?.trim());
}

/**
 * Default Project for New conversation when issue-tracker is listed with a
 * workspace; otherwise "" so the select stays unset (the project list may omit it).
 */
export function defaultNewConversationProjectId(
  projects: readonly ProjectRecord[],
): string {
  const project = projects.find(
    (entry) => entry.id === NEW_CONVERSATION_DEFAULT_PROJECT_ID,
  );
  return project && projectHasUsableWorkspace(project) ? project.id : "";
}

/**
 * Default conversation pin id for the Model field when Composer 2.5 is
 * available; otherwise "" so the select stays unset rather than picking another
 * pin.
 */
export function defaultNewConversationModelId(
  pins: readonly PinView[],
): string {
  return availablePinId(pins, COMPOSER_25_PIN_ID) ?? "";
}

/** Current field values, filled from the New conversation defaults when empty. */
export function resolveNewConversationSelection(
  projectId: string,
  modelId: string,
  projects: readonly ProjectRecord[],
  pins: readonly PinView[],
): { projectId: string; modelId: string } {
  return {
    projectId: projectId || defaultNewConversationProjectId(projects),
    modelId: modelId || defaultNewConversationModelId(pins),
  };
}

export type NewConversationFocusField = "title" | "project" | "model";

/**
 * Where focus goes once, after the project list and pins are known.
 * Title when both values are set and the title field is shown; otherwise
 * Project if it is unset, else Model when at least one pin is available.
 * Null when the chosen field is not shown or disabled.
 */
export function newConversationInitialFocusField(fields: {
  projectId: string;
  modelId: string;
  modelAvailable: boolean;
  titleAvailable: boolean;
}): NewConversationFocusField | null {
  if (fields.projectId && fields.modelId) {
    return fields.titleAvailable ? "title" : null;
  }
  if (!fields.projectId) return "project";
  return fields.modelAvailable ? "model" : null;
}