// Zod-free so client code can import these values.

export const INCLUSION_THREAD_EVENTS = ["included", "excluded"] as const;

export function isInclusionThreadEvent(
  event: string,
): event is (typeof INCLUSION_THREAD_EVENTS)[number] {
  return INCLUSION_THREAD_EVENTS.some((name) => name === event);
}
