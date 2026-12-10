import * as fs from "fs";
import type {
  ConversationTranscriptPage,
  LastTurn,
  TranscriptEvent,
} from "../schemas.js";
import {
  awaitingHumanAfterTurnBoundary,
  awaitingHumanFromTranscript,
} from "./awaiting-human.js";
import { lastTurnFromTranscript, turnEndOf } from "./last-turn.js";
import {
  forEachLineBackward,
  lastEventStoredSeq,
  parseStampedTranscriptLine,
  readAllTranscriptEvents,
  transcriptPathOf,
  withOpenTranscript,
} from "./conversation-transcript-seq.js";

export const DEFAULT_TRANSCRIPT_PAGE_LIMIT = 100;

const CHUNK_BYTES = 4096;

type TranscriptHistoryPage = Required<
  Pick<ConversationTranscriptPage, "events" | "latestSeq" | "hasMore">
>;

/**
 * Newest `limit` events with `seq` less than `before` (the newest `limit`
 * when `before` is omitted), in ascending seq.
 *
 * Append order matches seq order, so the page is a tail slice. A `before`
 * cursor binary-searches to that slice: the read is the page plus a
 * logarithmic probe, not the whole file. Lines without a stored seq use
 * 1-based line order, which a tail read cannot assign, so those files fall
 * back to a full read.
 */
export function readTranscriptPage(
  conversationId: string,
  options: { before?: number; limit: number },
): TranscriptHistoryPage {
  const tailed = withOpenTranscript<TranscriptHistoryPage | "full">(
    conversationId,
    { events: [], latestSeq: 0, hasMore: false },
    (fd, size) => readTailPage(fd, size, options),
  );
  return tailed === "full" ? pageFromAll(conversationId, options) : tailed;
}

function readTailPage(
  fd: number,
  size: number,
  options: { before?: number; limit: number },
): TranscriptHistoryPage | "full" {
  const end =
    options.before === undefined
      ? size
      : exclusiveEndForBefore(fd, size, options.before);
  if (end === "full") return "full";
  const collected = collectPage(fd, end, options);
  if (collected === "full") return "full";
  const latestSeq = end === size ? collected.latestSeq : newestSeq(fd, size);
  if (latestSeq === "full") return "full";
  return {
    events: collected.events,
    latestSeq,
    hasMore: collected.hasMore,
  };
}

function pageFromAll(
  conversationId: string,
  options: { before?: number; limit: number },
): TranscriptHistoryPage {
  const events = readAllTranscriptEvents(conversationId);
  const latestSeq = events.at(-1)?.seq ?? 0;
  const before = options.before;
  const eligible =
    before === undefined ? events : events.filter((event) => event.seq < before);
  return {
    events: eligible.slice(-options.limit),
    latestSeq,
    hasMore: eligible.length > options.limit,
  };
}

function collectPage(
  fd: number,
  endExclusive: number,
  options: { before?: number; limit: number },
):
  | { events: TranscriptEvent[]; hasMore: boolean; latestSeq: number }
  | "full" {
  const matches: TranscriptEvent[] = [];
  let latestSeq = 0;
  let sawEvent = false;
  let full = false;
  let hasMore = false;
  forEachLineBackward(fd, endExclusive, (line) => {
    if (!line.trim()) return false;
    const parsed = parseStampedTranscriptLine(line);
    if (!parsed) return false;
    if (!parsed.stamped) {
      full = true;
      return true;
    }
    const seq = parsed.event.seq;
    if (!sawEvent) {
      sawEvent = true;
      latestSeq = seq;
    }
    if (options.before !== undefined && seq >= options.before) return false;
    if (matches.length < options.limit) {
      matches.push(parsed.event);
      return false;
    }
    hasMore = true;
    return true;
  });
  if (full) return "full";
  matches.reverse();
  return { events: matches, hasMore, latestSeq };
}

/** Seq of the newest valid event, or a full read when that event has no stored seq. */
function newestSeq(fd: number, size: number): number | "full" {
  const seq = lastEventStoredSeq(fd, size);
  if (seq === "unstamped") return "full";
  return seq ?? 0;
}

/**
 * Exclusive end offset of events with seq less than `before`: the start of the
 * first later line, or `size` when every event is still inside the page.
 */
function exclusiveEndForBefore(
  fd: number,
  size: number,
  before: number,
): number | "full" {
  let lo = 0;
  let hi = size;
  let split = size;
  while (lo < hi) {
    const prevLo = lo;
    const prevHi = hi;
    const mid = lo + Math.floor((hi - lo) / 2);
    const found = nextComparableLine(fd, size, mid);
    if (found === "full") return "full";
    if (found === null || found.start >= hi) {
      hi = mid;
    } else if (found.event.seq >= before) {
      split = found.start;
      hi = found.start;
    } else {
      lo = found.end;
    }
    if (lo === prevLo && hi === prevHi) {
      throw new Error("transcript page search did not converge");
    }
  }
  return split;
}

function nextComparableLine(
  fd: number,
  size: number,
  offset: number,
): { event: TranscriptEvent & { seq: number }; start: number; end: number } | "full" | null {
  let cursor = offset;
  while (cursor < size) {
    const start = lineStartAt(fd, size, cursor);
    const line = readLineFrom(fd, size, start);
    if (line.end <= cursor) return null;
    if (line.text.trim()) {
      const parsed = parseStampedTranscriptLine(line.text);
      if (parsed) {
        if (!parsed.stamped) return "full";
        return { event: parsed.event, start, end: line.end };
      }
    }
    cursor = line.end;
  }
  return null;
}

/** Start offset of the line that contains the byte at `offset`. */
function lineStartAt(fd: number, size: number, offset: number): number {
  if (offset <= 0) return 0;
  let pos = Math.min(offset, size);
  while (pos > 0) {
    const length = Math.min(CHUNK_BYTES, pos);
    pos -= length;
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, pos);
    const slice = buf.subarray(0, n);
    for (let i = slice.length - 1; i >= 0; i -= 1) {
      if (slice[i] === 0x0a) return pos + i + 1;
    }
  }
  return 0;
}

function readLineFrom(
  fd: number,
  size: number,
  start: number,
): { text: string; end: number } {
  const chunks: Buffer[] = [];
  let pos = start;
  while (pos < size) {
    const length = Math.min(CHUNK_BYTES, size - pos);
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, pos);
    if (n <= 0) break;
    const slice = buf.subarray(0, n);
    const nl = slice.indexOf(0x0a);
    if (nl !== -1) {
      chunks.push(slice.subarray(0, nl));
      return { text: Buffer.concat(chunks).toString("utf8"), end: pos + nl + 1 };
    }
    chunks.push(slice);
    pos += n;
  }
  return { text: Buffer.concat(chunks).toString("utf8"), end: size };
}

/**
 * Derive awaitingHuman from the transcript on disk. Uses a backward tail scan
 * and falls back to a full read only when an unstamped legacy line appears.
 */
export function awaitingHumanFromTranscriptFile(
  conversationId: string,
): boolean {
  const tail = scanTailToBoundary(
    conversationId,
    (type) => awaitingHumanAfterTurnBoundary(type) !== undefined,
  );
  if (tail === "full") {
    return awaitingHumanFromTranscript(
      readAllTranscriptEvents(conversationId),
    );
  }
  return awaitingHumanFromTranscript(tail);
}

// Keyed by transcript path. Lists re-derive every session's last turn on each
// read, and a transcript without a recent stamped boundary is read in full.
const lastTurnByTranscript = new Map<
  string,
  { statKey: string; lastTurn: LastTurn | undefined }
>();

/** The transcript's last turn on disk, read the same way as awaitingHuman. */
export function lastTurnFromTranscriptFile(
  conversationId: string,
): LastTurn | undefined {
  const path = transcriptPathOf(conversationId);
  const stats = fs.statSync(path, { bigint: true, throwIfNoEntry: false });
  const statKey = stats ? `${stats.ino}:${stats.size}:${stats.mtimeNs}` : "";
  const cached = lastTurnByTranscript.get(path);
  if (cached?.statKey === statKey) return cached.lastTurn;
  const tail = scanTailToBoundary(
    conversationId,
    (type) => turnEndOf(type) !== undefined,
  );
  const lastTurn = lastTurnFromTranscript(
    tail === "full" ? readAllTranscriptEvents(conversationId) : tail,
  );
  lastTurnByTranscript.set(path, { statKey, lastTurn });
  return lastTurn;
}

/** What a live run is doing, from the newest event of its current turn. */
export function liveRunActivity(conversationId: string): string {
  const { events } = readTranscriptPage(conversationId, { limit: 20 });
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === "tool_call") return event.name ?? "Running a tool";
    if (event.type === "thinking") return "Thinking";
    if (event.type === "assistant" && event.text.trim() !== "") {
      return event.text.trim().split("\n")[0];
    }
    if (event.type === "prompt") break;
  }
  return "Working";
}

/** Events from the newest turn boundary `isBoundary` names to the end, in order. */
function scanTailToBoundary(
  conversationId: string,
  isBoundary: (type: TranscriptEvent["type"]) => boolean,
): readonly TranscriptEvent[] | "full" {
  return withOpenTranscript<readonly TranscriptEvent[] | "full">(
    conversationId,
    [],
    (fd, size) => {
      const tailEvents: TranscriptEvent[] = [];
      let full = false;
      forEachLineBackward(fd, size, (line) => {
        if (!line.trim()) return false;
        const parsed = parseStampedTranscriptLine(line);
        if (!parsed) return false;
        if (!parsed.stamped) {
          full = true;
          return true;
        }
        tailEvents.push(parsed.event);
        return isBoundary(parsed.event.type);
      });
      if (full) return "full";
      tailEvents.reverse();
      return tailEvents;
    },
  );
}
