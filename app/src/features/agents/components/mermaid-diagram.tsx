import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Code, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_THEME } from "@/lib/theme/theme";

function parserErrorText(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; str?: unknown };
    if (typeof record.str === "string" && record.str.trim()) return record.str.trim();
    if (typeof record.message === "string" && record.message.trim()) {
      return record.message.trim();
    }
  }
  // A throw with no message still has to show a parser error, not a blank figure.
  return "Diagram failed to render";
}

async function renderMermaidDiagram(
  id: string,
  source: string,
): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    securityLevel: "strict",
    startOnLoad: false,
    // Mermaid otherwise inserts its own error diagram. A thrown render
    // surfaces the parser message here instead.
    suppressErrorRendering: true,
    theme: APP_THEME,
    fontFamily: '"IBM Plex Sans", ui-sans-serif, sans-serif',
    logLevel: "fatal",
  });
  const { svg } = await mermaid.render(id, source);
  return svg;
}

function ancestorDetails(element: HTMLElement): HTMLDetailsElement[] {
  const details: HTMLDetailsElement[] = [];
  let current = element.parentElement;
  while (current) {
    if (current instanceof HTMLDetailsElement) details.push(current);
    current = current.parentElement;
  }
  return details;
}

/** Scale to the message width and ignore clicks, including mermaid links. */
function fitDiagramHost(host: HTMLElement) {
  const svg = host.querySelector("svg");
  if (!svg) return;
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.style.display = "block";
  svg.style.width = "100%";
  svg.style.maxWidth = "100%";
  svg.style.height = "auto";
  svg.style.pointerEvents = "none";
  for (const link of svg.querySelectorAll("a")) {
    link.style.pointerEvents = "none";
    const href = link.getAttribute("href") ?? link.getAttribute("xlink:href");
    if (href && !href.startsWith("#")) {
      link.removeAttribute("href");
      link.removeAttribute("xlink:href");
    }
  }
}

function FenceBody({ source }: { source: string }) {
  return (
    <pre className="issue-md-pre" data-mermaid-source>
      <code>{source}</code>
    </pre>
  );
}

export function MermaidDiagram({ source }: { source: string }) {
  const domId = useId().replace(/[^A-Za-z0-9]/g, "");
  const attempt = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [readySource, setReadySource] = useState<string | null>(null);
  const ready = readySource === source;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const details = ancestorDetails(root);
    const sync = () => {
      if (!details.every((detail) => detail.open)) return;
      setReadySource(source);
      if (svg && hostRef.current) fitDiagramHost(hostRef.current);
    };
    sync();
    for (const detail of details) {
      detail.addEventListener("toggle", sync);
    }
    const host = svg ? hostRef.current : null;
    const observer = host
      ? new ResizeObserver((entries) => {
          // Zero width means the host has no open layout yet (hidden/collapsed); wait until it opens.
          if (entries.some((entry) => entry.contentRect.width > 0)) sync();
        })
      : null;
    if (host && observer) observer.observe(host);
    return () => {
      for (const detail of details) {
        detail.removeEventListener("toggle", sync);
      }
      observer?.disconnect();
    };
  }, [source, svg]);

  useEffect(() => {
    if (!ready) {
      setSvg(null);
      setError(null);
      return;
    }
    let cancelled = false;
    const id = `mermaid-${domId}-${++attempt.current}`;
    void renderMermaidDiagram(id, source).then(
      (next) => {
        if (cancelled) return;
        setError(null);
        setSvg(next);
      },
      (err: unknown) => {
        if (cancelled) return;
        setSvg(null);
        setError(parserErrorText(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ready, source, domId]);

  if (error) {
    return (
      <div ref={rootRef} className="mermaid-diagram-error my-3 min-w-0 max-w-full">
        <p
          role="alert"
          data-mermaid-error
          className="rounded-md border border-border bg-[hsl(var(--panel-2))] px-3 py-2 font-mono text-xs whitespace-pre-wrap text-foreground"
        >
          {error}
        </p>
        <FenceBody source={source} />
      </div>
    );
  }

  if (!svg) {
    return <div ref={rootRef} className="min-w-0 max-w-full" />;
  }

  return (
    <div ref={rootRef} className="min-w-0 max-w-full">
      <figure data-mermaid-diagram className="mermaid-diagram my-3 min-w-0 max-w-full">
        <div className="min-w-0 max-w-full rounded-md border border-border bg-card">
          <div className="flex justify-end px-1.5 pt-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 font-mono text-[11px] text-muted-foreground [&_svg]:size-3"
              aria-expanded={sourceOpen}
              onClick={() => setSourceOpen((open) => !open)}
            >
              {sourceOpen ? <EyeOff /> : <Code />}
              {sourceOpen ? "Hide source" : "Show source"}
            </Button>
          </div>
          <div
            ref={hostRef}
            data-mermaid-host
            className="min-w-0 px-3 py-3"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
        {sourceOpen ? <FenceBody source={source} /> : null}
      </figure>
    </div>
  );
}
