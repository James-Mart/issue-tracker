import { Router, type RequestHandler, type Response } from "express";
import { uploadTranscriptionAudio } from "../middleware/upload-transcription-audio.js";
import { cleanTranscript } from "../services/transcript-cleanup.js";
import {
  isTranscriptionAvailable,
  transcribe,
  transcriptionCapability,
  warmSpeechModel,
} from "../services/transcription.js";

const UNAVAILABLE_REASON = "ASR model is not provisioned";

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

export type TranscriptionRouteDeps = {
  isTranscriptionAvailable: () => Promise<boolean>;
  transcriptionCapability: () => Promise<{
    available: boolean;
    reason?: string;
  }>;
  warmSpeechModel: () => Promise<void>;
  transcribe: (samples: Float32Array, sampleRate: number) => Promise<string>;
  cleanTranscript: (text: string) => Promise<string>;
};

function float32SamplesFromBuffer(buf: Buffer): Float32Array | { error: string } {
  if (buf.length === 0) {
    return { error: "audio is required" };
  }
  if (buf.length % 4 !== 0) {
    return { error: "audio must be float32 little-endian samples" };
  }
  return new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
}

function respondSpeechError(res: Response, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  res.status(502).json({ error: message });
}

export function createTranscriptionsRouter(
  deps: TranscriptionRouteDeps = {
    isTranscriptionAvailable,
    transcriptionCapability,
    warmSpeechModel,
    transcribe,
    cleanTranscript,
  },
): Router {
  const router = Router();

  const requireProvisionedModel = asyncRoute(async (_req, res, next) => {
    if (await deps.isTranscriptionAvailable()) {
      next();
      return;
    }
    res.status(503).json({ error: UNAVAILABLE_REASON });
  });

  router.get(
    "/capability",
    asyncRoute(async (_req, res) => {
      res.json(await deps.transcriptionCapability());
    }),
  );

  router.post(
    "/warm",
    requireProvisionedModel,
    asyncRoute(async (_req, res) => {
      try {
        await deps.warmSpeechModel();
      } catch (err) {
        respondSpeechError(res, err);
        return;
      }
      res.json({ ready: true });
    }),
  );

  router.post(
    "/",
    uploadTranscriptionAudio,
    requireProvisionedModel,
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file?.buffer) {
        res.status(400).json({ error: "audio is required" });
        return;
      }

      const parsed = float32SamplesFromBuffer(file.buffer);
      if ("error" in parsed) {
        res.status(400).json({ error: parsed.error });
        return;
      }

      let raw: string;
      try {
        raw = await deps.transcribe(parsed, 16_000);
      } catch (err) {
        respondSpeechError(res, err);
        return;
      }

      const text = await deps.cleanTranscript(raw);
      res.json({ text });
    }),
  );

  return router;
}

export const transcriptionsRouter = createTranscriptionsRouter();
