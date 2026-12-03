/**
 * Promote a matched pair of allowlisted inline tags (`<strong>…</strong>`)
 * into an element around the Markdown between them, and a `<br>` into a line
 * break. Attributes are dropped. Unmatched or other tags stay html nodes so
 * the renderer escapes them as text.
 */

type MdastNode = {
  type: string;
  value?: string;
  children?: MdastNode[];
  data?: { hName?: string };
};

/** Each allowed tag and the element it renders as. */
const PAIRED_TAGS: Record<string, string> = {
  strong: "strong",
  b: "strong",
  em: "em",
  i: "em",
  code: "code",
  kbd: "kbd",
  sub: "sub",
  sup: "sup",
  del: "del",
  s: "del",
  mark: "mark",
};

const PHRASING_PARENTS = new Set([
  "paragraph",
  "heading",
  "tableCell",
  "emphasis",
  "strong",
  "delete",
  "link",
  "linkReference",
  "summary",
  "inlineHtmlElement",
]);

const TAG = /^<(\/)?([a-z][a-z0-9]*)(?:\s[^<>]*)?\/?>$/i;

type InlineTag = { name: string; closing: boolean };

function inlineTag(node: MdastNode): InlineTag | null {
  if (node.type !== "html" || typeof node.value !== "string") return null;
  const match = TAG.exec(node.value.trim());
  if (!match) return null;
  return { name: match[2]!.toLowerCase(), closing: match[1] === "/" };
}

function element(hName: string): MdastNode {
  return { type: "inlineHtmlElement", data: { hName }, children: [] };
}

type OpenTag = { name: string; opener: MdastNode; element: MdastNode };

function promotePhrasing(children: MdastNode[]): MdastNode[] {
  const out: MdastNode[] = [];
  const open: OpenTag[] = [];
  const target = () => open[open.length - 1]?.element.children ?? out;
  // An unclosed tag gives its opener back as text, followed by what it held.
  const abandon = (tag: OpenTag) => target().push(tag.opener, ...(tag.element.children ?? []));

  for (const child of children) {
    const tag = inlineTag(child);
    if (tag?.name === "br" && !tag.closing) {
      target().push({ type: "break" });
      continue;
    }
    const hName = tag ? PAIRED_TAGS[tag.name] : undefined;
    if (!tag || !hName) {
      target().push(child);
      continue;
    }
    if (!tag.closing) {
      open.push({ name: tag.name, opener: child, element: element(hName) });
      continue;
    }
    const at = open.map((item) => item.name).lastIndexOf(tag.name);
    if (at === -1) {
      target().push(child);
      continue;
    }
    while (open.length - 1 > at) abandon(open.pop()!);
    const closed = open.pop()!;
    target().push(closed.element);
  }
  while (open.length > 0) abandon(open.pop()!);
  return out;
}

function visit(node: MdastNode) {
  if (!node.children) return;
  if (PHRASING_PARENTS.has(node.type)) node.children = promotePhrasing(node.children);
  for (const child of node.children) visit(child);
}

export function remarkInlineHtml() {
  return (tree: MdastNode) => visit(tree);
}
