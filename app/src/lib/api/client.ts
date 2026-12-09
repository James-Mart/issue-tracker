import { traceRequest } from "@/lib/trace/interactions";
import { ApiError } from "./errors";

type JsonInit = Omit<RequestInit, "body"> & {
  body?: unknown;
  /**
   * Set by an interval poll. A background request carries no trace id and no
   * interaction waits for it.
   */
  background?: boolean;
};

const TRACE_ID_HEADER = "x-trace-id";

/**
 * Send a request and read its body. While an interaction is open, the request
 * carries that interaction's trace id, and the interaction stays unsettled
 * until the body has been read.
 */
async function exchange(
  input: string,
  init: RequestInit,
  background = false,
): Promise<{ res: Response; text: string }> {
  const trace = background ? undefined : traceRequest(init.method ?? "GET", input);
  if (!trace) {
    const res = await fetch(input, init);
    return { res, text: await res.text() };
  }
  const headers = new Headers(init.headers);
  headers.set(TRACE_ID_HEADER, trace.traceId);
  let status: number | null = null;
  try {
    const res = await fetch(input, { ...init, headers });
    status = res.status;
    return { res, text: await res.text() };
  } finally {
    trace.returned(status);
  }
}

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function extractError(body: unknown, fallback: string): string {
  if (
    body &&
    typeof body === "object" &&
    "error" in body &&
    typeof (body as { error: unknown }).error === "string"
  ) {
    return (body as { error: string }).error;
  }
  return fallback;
}

export async function request<T>(
  input: string,
  init: JsonInit = {},
): Promise<T> {
  const { body, headers, background, ...rest } = init;
  const isFormData =
    typeof FormData !== "undefined" && body instanceof FormData;
  const { res, text } = await exchange(
    input,
    {
      ...rest,
      headers: {
        ...(body !== undefined && !isFormData
          ? { "Content-Type": "application/json" }
          : {}),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : isFormData
            ? (body as FormData)
            : JSON.stringify(body),
    },
    background,
  );
  const parsed = parseJson(text);
  if (!res.ok) {
    throw new ApiError(
      extractError(parsed, `Request failed with status ${res.status}`),
      res.status,
      parsed,
    );
  }
  return parsed as T;
}

/**
 * GET that sends `If-None-Match` when a prior validator is known.
 * A 304 returns that prior body and does not parse a payload.
 */
export async function requestConditional<T>(
  input: string,
  prior: { etag: string; body: T } | undefined,
): Promise<{ body: T; etag: string | null }> {
  const { res, text } = await exchange(input, {
    headers: prior ? { "If-None-Match": prior.etag } : {},
  });
  if (res.status === 304) {
    if (!prior) {
      throw new ApiError("conditional request returned 304 without a cached body", 304);
    }
    return { body: prior.body, etag: res.headers.get("ETag") ?? prior.etag };
  }
  const parsed = parseJson(text);
  if (!res.ok) {
    throw new ApiError(
      extractError(parsed, `Request failed with status ${res.status}`),
      res.status,
      parsed,
    );
  }
  return { body: parsed as T, etag: res.headers.get("ETag") };
}

/** Fetch a plain-text (or other non-JSON) response body. */
export async function requestText(
  input: string,
  init: RequestInit = {},
): Promise<string> {
  const { res, text } = await exchange(input, init);
  if (!res.ok) {
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      // keep raw text as body
    }
    throw new ApiError(
      extractError(parsed, `Request failed with status ${res.status}`),
      res.status,
      parsed,
    );
  }
  return text;
}
