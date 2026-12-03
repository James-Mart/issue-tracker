import {
  Children,
  isValidElement,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";
import { PatchDiff } from "@pierre/diffs/react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { APP_THEME } from "@/lib/theme/theme";
import { READING_MEASURE_CLASS } from "@/components/page-shell";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils/cn";
import {
  attachmentApiImageProps,
  attachmentDownloadName,
  attachmentLinkHref,
} from "../lib/attachments";
import { ISSUE_LINK_PREFIX, parseIssueLink } from "../lib/links";
import { remarkDetailsSummary } from "../lib/remark-details-summary";
import { remarkImageGallery } from "../lib/remark-image-gallery";
import { remarkInlineHtml } from "../lib/remark-inline-html";
import { MermaidDiagram } from "@/features/agents/components/mermaid-diagram";
import { IssueLink } from "./issue-link";

function IssueAwareLink({
  href,
  children,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"a"> & { node?: unknown }) {
  const targetId = parseIssueLink(href);
  if (targetId !== null) {
    return (
      <IssueLink id={targetId} className={cn("issue-md-link", props.className)}>
        {children}
      </IssueLink>
    );
  }
  const downloadName = attachmentDownloadName(href);
  if (downloadName !== null) {
    return (
      <a href={href} download={downloadName} {...props}>
        {children}
      </a>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" {...props}>
      {children}
    </a>
  );
}

function nodeText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return nodeText(children.props.children);
  }
  return "";
}

function fenceOffsets(
  node: unknown,
): { start: number; end: number } | null {
  if (!node || typeof node !== "object" || !("position" in node)) return null;
  const position = (
    node as {
      position?: { start?: { offset?: unknown }; end?: { offset?: unknown } };
    }
  ).position;
  const start = position?.start?.offset;
  const end = position?.end?.offset;
  if (typeof start !== "number" || typeof end !== "number") return null;
  return { start, end };
}

/** True when this fence's closing delimiter is not in the source span. */
function mermaidFenceStillOpen(markdown: string, node: unknown): boolean {
  const offsets = fenceOffsets(node);
  if (!offsets) return false;
  const slice = markdown.slice(offsets.start, offsets.end);
  const firstBreak = slice.indexOf("\n");
  const opener = firstBreak === -1 ? slice : slice.slice(0, firstBreak);
  const marker = /^(?: {0,3})([`~]{3,})/.exec(opener)?.[1];
  if (!marker) return false;
  const lastBreak = slice.lastIndexOf("\n");
  const lastLine = lastBreak === -1 ? slice : slice.slice(lastBreak + 1);
  const tick = marker[0] === "`" ? "`" : "~";
  const closer = new RegExp(`^ {0,3}${tick}{${marker.length},}[ \\t]*$`);
  return !closer.test(lastLine);
}

/** Fence body for a `language-<lang>` block, including one remark left unclosed. */
function fenceSourceFromPre(children: ReactNode, lang: string): string | null {
  for (const node of Children.toArray(children)) {
    if (!isValidElement<{ className?: unknown; children?: ReactNode }>(node)) {
      continue;
    }
    const className = node.props.className;
    if (
      typeof className !== "string" ||
      !className.split(/\s+/).includes(`language-${lang}`)
    ) {
      continue;
    }
    return nodeText(node.props.children).replace(/\n$/, "");
  }
  return null;
}

/**
 * Unified patch for a `diff` fence. Fences without `---`/`+++` file lines or
 * `@@` hunk headers get them synthesized around the whole body.
 */
function patchFromDiffFence(source: string): { patch: string; named: boolean } {
  const lines = source.split("\n");
  const at = lines.findIndex(
    (l, i) => l.startsWith("--- ") && lines[i + 1]?.startsWith("+++ "),
  );
  const named = at !== -1;
  const body = named ? [...lines.slice(0, at), ...lines.slice(at + 2)] : lines;
  const header = named
    ? [lines[at], lines[at + 1]]
    : ["--- a/diff", "+++ b/diff"];
  if (body.some((l) => l.startsWith("@@ -"))) {
    return { patch: [...header, ...body].join("\n") + "\n", named };
  }
  const hunk = body.map((l) =>
    l.startsWith("+") || l.startsWith("-") || l.startsWith(" ") ? l : ` ${l}`,
  );
  const oldCount = hunk.filter((l) => !l.startsWith("+")).length;
  const newCount = hunk.filter((l) => !l.startsWith("-")).length;
  return {
    patch:
      [...header, `@@ -1,${oldCount} +1,${newCount} @@`, ...hunk].join("\n") +
      "\n",
    named,
  };
}

function DiffFence({ source }: { source: string }) {
  const { patch, named } = patchFromDiffFence(source);
  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border">
      <PatchDiff
        patch={patch}
        options={{
          disableFileHeader: !named,
          diffStyle: "unified",
          overflow: "wrap",
          themeType: APP_THEME,
        }}
      />
    </div>
  );
}

function MarkdownPre({
  className,
  children,
  node,
  renderMermaid = false,
  mermaidStreaming = false,
  markdown = "",
  ...props
}: ComponentPropsWithoutRef<"pre"> & {
  node?: unknown;
  renderMermaid?: boolean;
  mermaidStreaming?: boolean;
  markdown?: string;
}) {
  if (renderMermaid) {
    const source = fenceSourceFromPre(children, "mermaid");
    const holdOpen =
      mermaidStreaming &&
      source !== null &&
      mermaidFenceStillOpen(markdown, node);
    if (source !== null && !holdOpen) return <MermaidDiagram source={source} />;
  }
  const diffSource = fenceSourceFromPre(children, "diff");
  if (
    diffSource !== null &&
    !(mermaidStreaming && mermaidFenceStillOpen(markdown, node))
  ) {
    return <DiffFence source={diffSource} />;
  }
  return (
    <pre className={cn("issue-md-pre", className)} {...props}>
      {children}
    </pre>
  );
}

function MarkdownImage({
  src,
  alt,
  className,
  loading,
  decoding,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"img"> & { node?: unknown }) {
  const [open, setOpen] = useState(false);
  if (!src) return null;

  const caption = alt?.trim() ?? "";
  const label = caption || "Image";
  const fetchProps = attachmentApiImageProps(src);

  return (
    <figure className="issue-md-figure">
      <button
        type="button"
        data-markdown-image
        className="issue-md-image-trigger"
        onClick={() => setOpen(true)}
        aria-label={`View larger: ${label}`}
      >
        <img
          src={src}
          alt={alt ?? ""}
          className={cn("issue-md-image", className)}
          {...props}
          decoding={decoding ?? fetchProps.decoding}
          loading={fetchProps.loading ?? loading}
        />
      </button>
      {caption ? (
        <figcaption className="issue-md-image-caption">{caption}</figcaption>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-auto max-w-[min(96vw,80rem)] p-3">
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <img
            src={src}
            alt={alt ?? ""}
            className="max-h-[85vh] w-auto max-w-full rounded-md"
          />
        </DialogContent>
      </Dialog>
    </figure>
  );
}

function isFigureElement(child: ReactNode): boolean {
  return isValidElement(child) && child.type === "figure";
}

function MarkdownParagraph({
  children,
  node: _node,
  ...props
}: ComponentPropsWithoutRef<"p"> & { node?: unknown }) {
  const items = Children.toArray(children).filter((child) => {
    if (typeof child === "string") return child.trim().length > 0;
    return true;
  });
  if (items.length > 0 && items.every(isFigureElement)) {
    return <>{items}</>;
  }
  return <p {...props}>{children}</p>;
}

function MarkdownTable({
  children,
  ...props
}: ComponentPropsWithoutRef<"table">) {
  return (
    <div className="issue-md-table-scroll">
      <table {...props}>{children}</table>
    </div>
  );
}

function MarkdownDetails({ children }: ComponentPropsWithoutRef<"details">) {
  return <details className="issue-md-details group">{children}</details>;
}

function MarkdownSummary({ children }: ComponentPropsWithoutRef<"summary">) {
  return (
    <summary className="issue-md-summary list-none marker:content-none [&::-webkit-details-marker]:hidden">
      <ChevronRight
        aria-hidden
        className="mr-1.5 inline h-3 w-3 shrink-0 align-[-2px] motion-safe:transition-transform group-open:rotate-90"
      />
      {children}
    </summary>
  );
}

function markdownComponents(
  renderMermaid: boolean,
  mermaidStreamingRef: { current: boolean },
  markdownRef: { current: string },
) {
  return {
    a: IssueAwareLink,
    pre: (props: ComponentPropsWithoutRef<"pre"> & { node?: unknown }) => (
      <MarkdownPre
        {...props}
        renderMermaid={renderMermaid}
        mermaidStreaming={mermaidStreamingRef.current}
        markdown={markdownRef.current}
      />
    ),
    img: MarkdownImage,
    p: MarkdownParagraph,
    table: MarkdownTable,
    details: MarkdownDetails,
    summary: MarkdownSummary,
  };
}

export function Markdown({
  children,
  issueId,
  relativeHref,
  renderMermaid = false,
  mermaidStreaming = false,
}: {
  children: string;
  /** When set, relative Markdown links resolve to this issue's attachments. */
  issueId?: string;
  /**
   * When set, relative links resolve through this instead of attachments.
   * Used for an Effort's idea files.
   */
  relativeHref?: (href: string) => string | null;
  /** Render `language-mermaid` fences as diagrams. Default leaves them as code. */
  renderMermaid?: boolean;
  /**
   * While streaming, an unclosed `language-mermaid` fence stays source.
   * Closed fences in the same message still render.
   */
  mermaidStreaming?: boolean;
}) {
  const markdownRef = useRef(children);
  const mermaidStreamingRef = useRef(mermaidStreaming);
  markdownRef.current = children;
  mermaidStreamingRef.current = mermaidStreaming;
  const urlTransform = useMemo(() => {
    return (url: string): string => {
      if (url.startsWith(ISSUE_LINK_PREFIX)) return url;
      if (relativeHref) {
        const resolved = relativeHref(url);
        if (resolved !== null) return resolved;
      } else if (issueId !== undefined) {
        const attachment = attachmentLinkHref(url, issueId);
        if (attachment !== null) return attachment;
      }
      return defaultUrlTransform(url);
    };
  }, [issueId, relativeHref]);
  const components = useMemo(
    () => markdownComponents(renderMermaid, mermaidStreamingRef, markdownRef),
    [renderMermaid],
  );

  return (
    <div className={cn("prose-issue min-w-0 max-w-full", READING_MEASURE_CLASS)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkDetailsSummary, remarkInlineHtml, remarkImageGallery]}
        urlTransform={urlTransform}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
