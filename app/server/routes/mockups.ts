import {
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { connect, type Socket } from "node:net";
import type { NextFunction, Request, Response } from "express";
import { isMockupStackLive } from "../services/mockup-stack.js";
import { chatConversationPath } from "@/features/agents/lib/links";
import { issueChannelPath } from "@/features/issues/lib/links";
import { readEffort } from "../services/effort-store.js";
import { readMockupStackState, readSessionOutcome } from "../services/mockup-scratch.js";
import { outlineStorybookTarget } from "../services/outline-storybook.js";
import {
  mockupFallbackHtml,
  type MockupFallbackKind,
  type MockupFallbackLink,
} from "./mockup-fallback-page.js";

const PREFIX = "/mockups/";
const OUTLINE_PREFIX = "/outline-mockups/";

/** A conversation's planning scratch stack, or an Effort's outline Storybook. */
type MockupRoute = { kind: "conversation" | "outline"; id: string; base: string };

function requestUrl(req: IncomingMessage): string {
  const withOriginal = req as IncomingMessage & { originalUrl?: string };
  return withOriginal.originalUrl ?? req.url ?? "/";
}

function mockupRouteFromPath(pathname: string): MockupRoute | null {
  for (const [prefix, kind] of [
    [PREFIX, "conversation"],
    [OUTLINE_PREFIX, "outline"],
  ] as const) {
    if (!pathname.startsWith(prefix)) continue;
    const id = pathname.slice(prefix.length).split("/")[0];
    return id ? { kind, id, base: `${prefix}${id}` } : null;
  }
  return null;
}

/**
 * Storybook runs with Vite `base` set to the public prefix, but its own routes
 * (`/`, `/iframe.html`, `/index.json`, the server channel) stay at the loopback
 * root, so HTTP and non-HMR upgrades are stripped onto that root; Vite serves
 * its modules at either path. The HMR upgrade stays on the prefix, which is
 * the path Vite derives from `base` and listens on.
 */
export function forwardedMockupPath(
  pathname: string,
  search: string,
  base: string,
  upgrade: boolean,
): string {
  const exact = pathname === base || pathname === `${base}/`;
  if (upgrade && exact) return `${pathname}${search}`;
  let rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  if (rest === "" || !rest.startsWith("/")) rest = `/${rest}`;
  return `${rest}${search}`;
}

function liveBaseUrl(conversationId: string): string | null {
  let state;
  try {
    state = readMockupStackState(conversationId);
  } catch {
    return null;
  }
  if (!state || !isMockupStackLive(state)) return null;
  return state.baseUrl;
}

function isServerResponse(
  value: ServerResponse | Socket,
): value is ServerResponse {
  return typeof (value as ServerResponse).writeHead === "function";
}

function emptyStatus(res: ServerResponse, status: number): void {
  res.statusCode = status;
  res.setHeader("Content-Length", "0");
  res.end();
}

function sendFallback(
  res: ServerResponse,
  kind: MockupFallbackKind,
  back: MockupFallbackLink,
): void {
  const html = mockupFallbackHtml(kind, back);
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

function rejectUpgrade(socket: Socket): void {
  socket.end(
    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
  );
}

function publicLocation(
  location: string,
  baseUrl: string,
  prefix: string,
): string {
  if (location.startsWith(baseUrl)) {
    const rest = location.slice(baseUrl.length);
    const path = rest.startsWith("/") ? rest : `/${rest}`;
    return `${prefix}${path === "/" ? "/" : path}`;
  }
  if (location.startsWith("/") && !location.startsWith(`${prefix}/`) && location !== prefix) {
    return `${prefix}${location}`;
  }
  return location;
}

function proxyHttp(
  req: IncomingMessage,
  res: ServerResponse,
  target: URL,
  path: string,
  prefix: string,
): void {
  const headers = { ...req.headers, host: target.host };
  delete headers.connection;
  const upstream = httpRequest(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path,
      headers,
    },
    (upstreamRes) => {
      const location = upstreamRes.headers.location;
      if (typeof location === "string") {
        upstreamRes.headers.location = publicLocation(
          location,
          target.origin,
          prefix,
        );
      }
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) emptyStatus(res, 502);
    else res.end();
  });
  req.pipe(upstream);
}

/**
 * Storybook's server channel rejects an Origin whose hostname it does not
 * know, and the tracker can be reached under any hostname. A page served from
 * the tracker origin itself is presented as the loopback origin; any other
 * Origin is forwarded untouched so Storybook's check still decides.
 */
function upstreamOrigin(
  origin: string | undefined,
  requestHost: string | undefined,
  target: URL,
): string | undefined {
  if (!origin || !requestHost) return origin;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    // Browsers send `null` for opaque origins; that is not the tracker origin.
    return origin;
  }
  return originHost === requestHost ? target.origin : origin;
}

function proxyUpgrade(
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
  target: URL,
  path: string,
): void {
  const upstream = connect(Number(target.port), target.hostname);
  const fail = () => {
    socket.destroy();
    upstream.destroy();
  };
  upstream.on("error", fail);
  socket.on("error", fail);
  upstream.on("connect", () => {
    const headers = {
      ...req.headers,
      host: target.host,
      origin: upstreamOrigin(req.headers.origin, req.headers.host, target),
    };
    const lines = [`${req.method ?? "GET"} ${path} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      const list = Array.isArray(value) ? value : [value];
      for (const item of list) lines.push(`${key}: ${item}`);
    }
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
}

function effortMockupsLink(outlineId: string): MockupFallbackLink {
  return {
    href: issueChannelPath(readEffort(outlineId).partOf, outlineId, "mockups"),
    label: "Back to effort",
  };
}

/** The page shown when a route has no live Storybook, or undefined for a 404. */
function fallbackFor(
  route: MockupRoute,
): { kind: MockupFallbackKind; back: MockupFallbackLink } | undefined {
  if (route.kind === "outline") {
    return outlineStorybookTarget(route.id)
      ? { kind: "effort-stack-down", back: effortMockupsLink(route.id) }
      : undefined;
  }
  return {
    kind: readSessionOutcome(route.id) === "ended" ? "session-ended" : "stack-down",
    back: { href: chatConversationPath(route.id), label: "Back to conversation" },
  };
}

/**
 * Reverse-proxy one loopback Storybook. HTTP and the websocket upgrade share
 * this handler. `/mockups/:conversationId/` serves that conversation's
 * planning scratch stack; `/outline-mockups/:effortId/` serves the Effort's
 * outline Storybook. A route with no live stack is never sent to another
 * port: HTTP gets the session-ended page when the scratch outcome is ended,
 * and the loud-failure page otherwise.
 */
export function mockupStackProxy(
  req: IncomingMessage,
  resOrSocket: ServerResponse | Socket,
  nextOrHead: NextFunction | Buffer,
): void {
  const url = new URL(requestUrl(req), "http://127.0.0.1");
  const upgrade = !isServerResponse(resOrSocket);
  const route = mockupRouteFromPath(url.pathname);
  if (!route) {
    if (upgrade) rejectUpgrade(resOrSocket);
    else if (typeof nextOrHead === "function") nextOrHead();
    else emptyStatus(resOrSocket, 404);
    return;
  }

  const baseUrl =
    route.kind === "outline"
      ? (outlineStorybookTarget(route.id)?.baseUrl ?? null)
      : liveBaseUrl(route.id);
  if (!baseUrl) {
    if (upgrade) {
      rejectUpgrade(resOrSocket);
      return;
    }
    const fallback = fallbackFor(route);
    if (fallback) sendFallback(resOrSocket, fallback.kind, fallback.back);
    else emptyStatus(resOrSocket, 404);
    return;
  }

  const target = new URL(baseUrl);
  const path = forwardedMockupPath(url.pathname, url.search, route.base, upgrade);
  if (upgrade) {
    proxyUpgrade(req, resOrSocket, Buffer.isBuffer(nextOrHead) ? nextOrHead : Buffer.alloc(0), target, path);
    return;
  }
  proxyHttp(req, resOrSocket, target, path, route.base);
}

export function mockupStackMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  mockupStackProxy(req, res, next);
}

export function attachMockupStackProxy(server: Server): void {
  server.on("upgrade", (req, socket, head) => {
    if (!mockupRouteFromPath(req.url ?? "")) return;
    mockupStackProxy(req, socket as Socket, head);
  });
}
