import { holdBrowserEntries } from "./browser-entries";
import { sendPendingTraces } from "./delivery";
import { describeTarget, interactionName, keyName, type InputKind } from "./interaction-name";
import { BROWSER_ENTRY_HOLD_MS, beginInteraction, inputAwaitsPaint } from "./interactions";

/**
 * Trace every discrete input on the page from here on — click, key press,
 * form submit, history navigation, and this page load — as an interaction,
 * with the browser's timing entries that overlap it. `routePatternOf` names
 * the route of a pathname, e.g. `/projects/:projectId`.
 */
export function installInteractionTracing(routePatternOf: (pathname: string) => string): void {
  holdBrowserEntries(BROWSER_ENTRY_HOLD_MS);
  // The router compiles every route pattern on the first match a page makes,
  // whoever asks for it. Asking here keeps that out of the load interaction's
  // own overhead; later inputs ask again only after the path has changed.
  let located = { path: window.location.pathname, route: routePatternOf(window.location.pathname) };
  const routeOf = (path: string): string => {
    if (path !== located.path) located = { path, route: routePatternOf(path) };
    return located.route;
  };

  const begin = (
    input: InputKind,
    startedAt: number,
    eventTarget: EventTarget | null,
    key?: string,
  ): void => {
    beginInteraction(startedAt, () => {
      const path = window.location.pathname;
      const route = routeOf(path);
      const target = eventTarget instanceof Element ? describeTarget(eventTarget) : null;
      return {
        name: interactionName(route, input, target, key),
        attrs: { route, path, input, ...(target?.label && { label: target.label }) },
      };
    });
  };

  // Capture on the window, so an interaction is open before any handler of
  // the input starts a request.
  window.addEventListener(
    "click",
    (event) => {
      // `detail` is 0 for a click no pointer made.
      if (event.detail === 0 && inputAwaitsPaint()) return;
      begin("click", event.timeStamp, event.target);
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.repeat) return;
      const key = keyName(event);
      if (key !== null) begin("key", event.timeStamp, event.target, key);
    },
    true,
  );
  window.addEventListener(
    "submit",
    (event) => {
      if (inputAwaitsPaint()) return;
      begin("submit", event.timeStamp, event.target);
    },
    true,
  );
  window.addEventListener("popstate", (event) => begin("navigation", event.timeStamp, null));
  // The load is timed from when the browser started it. A page that loads
  // unseen paints nothing to time.
  if (document.visibilityState === "visible") begin("navigation", 0, null);

  const sendBeforeHidden = (): void => {
    void sendPendingTraces(true);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") sendBeforeHidden();
  });
  // Safari does not always report a closing page through `visibilitychange`.
  window.addEventListener("pagehide", sendBeforeHidden);
}
