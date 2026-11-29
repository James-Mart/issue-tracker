import { emptyBodySchema, formatZodError } from "../schemas.js";
import { IssueError } from "./errors.js";

/**
 * Refuse a POST body that carries any field.
 * A missing body is an empty object, the same as `{}`.
 */
export function assertEmptyRequestBody(body: unknown, message: string): void {
  const parsed = emptyBodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, message));
  }
}
