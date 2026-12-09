import { AsyncResource } from "node:async_hooks";
import type { RequestHandler } from "express";

/**
 * `middleware`, with whatever runs after it kept in the async context of its
 * caller. A middleware that continues from stream callbacks, as multer does,
 * otherwise carries on outside the request's context, where the request's
 * server span attributes nothing.
 */
export function keepAsyncContext(middleware: RequestHandler): RequestHandler {
  return (req, res, next) => middleware(req, res, AsyncResource.bind(next));
}
