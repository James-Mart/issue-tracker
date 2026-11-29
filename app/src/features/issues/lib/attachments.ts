import type { IssueKind } from "@server/schemas";
import { kindHas } from "@server/kind";
import { ISSUE_LINK_PREFIX } from "./links";

/** The attachments panel and upload show on every kind with the detail attachments capability. */
export function supportsAttachments(kind: IssueKind): boolean {
  return kindHas(kind, "detailAttachments");
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith("image/");
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** List/upload collection path, or one file when `name` is set. */
function issueFilesApiPath(
  id: string,
  folder: "attachments" | "validation",
  name?: string,
): string {
  const base = `/api/issues/${encodeURIComponent(id)}/${folder}`;
  return name === undefined ? base : `${base}/${encodeURIComponent(name)}`;
}

/** List/upload collection path, or one attachment when `name` is set. */
export function attachmentsApiPath(id: string, name?: string): string {
  return issueFilesApiPath(id, "attachments", name);
}

/** List path, or one validation capture when `name` is set. */
export function validationApiPath(id: string, name?: string): string {
  return issueFilesApiPath(id, "validation", name);
}

/** Mirrors server `assertSafeBasename` — plain basenames only. */
export function isSafeAttachmentName(name: string): boolean {
  if (
    !name ||
    name.includes("\0") ||
    name.includes("/") ||
    name.includes("\\") ||
    name === "." ||
    name === ".."
  ) {
    return false;
  }
  return true;
}

/** True when `href` is a protocol URL (http:, mailto:, …), not a relative path. */
function hasUrlProtocol(href: string): boolean {
  const colon = href.indexOf(":");
  if (colon === -1) return false;
  const slash = href.indexOf("/");
  const questionMark = href.indexOf("?");
  const numberSign = href.indexOf("#");
  return (
    (slash === -1 || colon < slash) &&
    (questionMark === -1 || colon < questionMark) &&
    (numberSign === -1 || colon < numberSign)
  );
}

function stripQueryAndFragment(href: string): string {
  const q = href.indexOf("?");
  const h = href.indexOf("#");
  let end = href.length;
  if (q !== -1) end = Math.min(end, q);
  if (h !== -1) end = Math.min(end, h);
  return href.slice(0, end);
}

/**
 * Map issue-local relative Markdown hrefs (e.g. `foo.tsx`) to that issue's
 * attachment download URL. Leaves `issue:`, absolute `/…`, and `http(s):` alone.
 * Rejects non-basename paths (`../x`, `dir/foo`, `attachments/foo`).
 */
export function attachmentLinkHref(
  href: string | undefined,
  issueId: string,
): string | null {
  if (!href) return null;
  if (href.startsWith(ISSUE_LINK_PREFIX)) return null;
  if (href.startsWith("#") || href.startsWith("/") || href.startsWith("//")) {
    return null;
  }
  if (hasUrlProtocol(href)) return null;
  let name = stripQueryAndFragment(href);
  if (name.startsWith("./")) name = name.slice(2);
  if (!isSafeAttachmentName(name)) return null;
  return attachmentsApiPath(issueId, name);
}

const namedFileApiPathRe =
  /^\/api\/(?:issues|conversations)\/[^/]+\/(?:attachments|validation)\/[^/]+$/;

/** Encoded basename from an attachments or validation API href. */
function namedFileBasenameFromApiHref(href: string): string | null {
  const path = stripQueryAndFragment(href);
  if (!namedFileApiPathRe.test(path)) return null;
  const encoded = path.slice(path.lastIndexOf("/") + 1);
  return encoded.length > 0 ? encoded : null;
}

/** True when `src` is an attachments or validation file served by the API. */
export function isAttachmentApiSrc(src: string | undefined): boolean {
  if (!src?.startsWith("/api/")) return false;
  return namedFileBasenameFromApiHref(src) !== null;
}

/** Native fetch hints for inline attachment images (thumbnails and markdown previews). */
export function attachmentApiImageProps(src: string | undefined): {
  decoding: "async";
  loading?: "lazy";
} {
  return isAttachmentApiSrc(src)
    ? { decoding: "async", loading: "lazy" }
    : { decoding: "async" };
}

/** Basename for `download=` when `href` is an attachments or validation API URL. */
export function attachmentDownloadName(href: string | undefined): string | null {
  if (!href?.startsWith("/api/issues/")) return null;
  const encoded = namedFileBasenameFromApiHref(href);
  if (!encoded) return null;
  try {
    const name = decodeURIComponent(encoded);
    return isSafeAttachmentName(name) ? name : null;
  } catch {
    return null;
  }
}
