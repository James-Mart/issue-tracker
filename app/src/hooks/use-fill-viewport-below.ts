import { useLayoutEffect, type RefObject } from "react";

/** Pin `ref` and its first child to the viewport space below the element's top edge. */
export function useFillViewportBelow(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top;
      const height = Math.max(0, window.innerHeight - top);
      el.style.height = `${height}px`;
      const shell = el.firstElementChild;
      if (shell instanceof HTMLElement) {
        shell.style.height = `${height}px`;
        shell.style.minHeight = "0px";
      }
    };
    fit();
    const header = el.closest("main")?.querySelector(":scope > header");
    const observer = new ResizeObserver(fit);
    if (header) observer.observe(header);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [ref]);
}