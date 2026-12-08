/** Format an ISO timestamp for App settings surfaces, or return `null` when invalid. */
export function formatSettingsTimestamp(
  iso: string,
  options?: { includeTimeZone?: boolean },
): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(options?.includeTimeZone && { timeZoneName: "short" }),
  });
}
