import {
  asrModelFilesPresent,
  ensureAsrModel,
  isAsrModelProvisionInFlight,
  resolveAsrModelDirIfPresent,
} from "../../scripts/ensure-asr-model.js";
import { SpeechModelHost } from "./speech-model-host.js";

async function resolveProvisionedModelDir(): Promise<string> {
  const modelDir = await ensureAsrModel();
  if (!asrModelFilesPresent(modelDir)) {
    throw new Error(`ASR model files are missing under ${modelDir}`);
  }
  return modelDir;
}

const speechModel = new SpeechModelHost(resolveProvisionedModelDir);

const UNAVAILABLE_REASON = "ASR model is not provisioned";
const DOWNLOADING_REASON = "Downloading speech model…";

function startAsrModelProvision(): void {
  void ensureAsrModel().catch((err) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`ASR model provision failed: ${detail}`);
  });
}

/** Whether local ASR weights are present. Starts a download when they are not. */
export async function isTranscriptionAvailable(): Promise<boolean> {
  if (resolveAsrModelDirIfPresent()) return true;
  startAsrModelProvision();
  return resolveAsrModelDirIfPresent() !== null;
}

/** Capability payload for the composer mic — kicks off provision when missing. */
export async function transcriptionCapability(): Promise<{
  available: boolean;
  reason?: string;
}> {
  const available = await isTranscriptionAvailable();
  if (available) return { available: true };
  return {
    available: false,
    reason: isAsrModelProvisionInFlight()
      ? DOWNLOADING_REASON
      : UNAVAILABLE_REASON,
  };
}

/** Resolve once the speech model is loaded, starting its child process when none is running. */
export function warmSpeechModel(): Promise<void> {
  return speechModel.warm();
}

/** Transcribe mono float32 samples in [-1, 1] at the given sample rate. */
export async function transcribe(
  samples: Float32Array,
  sampleRate: number,
): Promise<string> {
  const text = (await speechModel.transcribe(samples, sampleRate)).trim();
  if (!text) {
    throw new Error("Transcription produced empty text");
  }
  return text;
}
