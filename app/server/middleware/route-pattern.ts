import type { Request, RequestHandler, Router } from "express";

const PLAIN_MOUNT_PATTERN = /^(\/:?[\w-]+)+$/;

interface MatchedRoute {
  route: { path: unknown };
  /** `req.baseUrl` of the router holding the route. */
  baseUrl: string;
}

/** Per tracked request: each mount base URL Express matched, mapped to the pattern it was mounted at. */
const mountPatternsOf = new WeakMap<Request, Map<string, string>>();

/**
 * Mount `child` on `parent` at `pattern`, a path of plain and `:param`
 * segments. Routes under a mount with parameters need this for
 * `trackRoutePattern` to report the pattern: Express itself reports only the
 * concrete base URL.
 */
export function mountAtPattern(parent: Router, pattern: string, child: RequestHandler): void {
  if (!PLAIN_MOUNT_PATTERN.test(pattern)) {
    throw new Error(`cannot mount at "${pattern}": only plain and :param segments are supported`);
  }
  const segments = pattern.split("/").length - 1;
  parent.use(
    pattern,
    (req, _res, next) => {
      // Absent when the router serves an app that tracks no route patterns.
      const mountPatterns = mountPatternsOf.get(req);
      if (mountPatterns) {
        // The pattern matched one URL segment per pattern segment.
        const parentBase = req.baseUrl.split("/").slice(0, -segments).join("/");
        mountPatterns.set(req.baseUrl, (mountPatterns.get(parentBase) ?? parentBase) + pattern);
      }
      next();
    },
    child,
  );
}

/**
 * Track which route `req` goes on to match. The returned function gives that
 * route's pattern from the app root, e.g.
 * `/api/projects/:projectId/worktrees`, or undefined while no route has
 * matched.
 */
export function trackRoutePattern(req: Request): () => string | undefined {
  const mountPatterns = new Map<string, string>();
  mountPatternsOf.set(req, mountPatterns);
  let matched: MatchedRoute | undefined;
  // Express signals a match only by assigning `req.route`, while `req.baseUrl`
  // is still that route's router; an error handler runs after `baseUrl` is reset.
  Object.defineProperty(req, "route", {
    configurable: true,
    enumerable: true,
    get: () => matched?.route,
    set: (route: MatchedRoute["route"]) => {
      matched = { route, baseUrl: req.baseUrl };
    },
  });
  return () => {
    if (!matched) return undefined;
    const base = mountPatterns.get(matched.baseUrl) ?? matched.baseUrl;
    const path = String(matched.route.path);
    return path === "/" && base !== "" ? base : base + path;
  };
}
