import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeAudio, warmSpeechModel } from "../api/client";

export type VoiceRecordingState =
  | "idle"
  | "recording"
  | "review"
  | "transcribing"
  | "error";

export type VoiceRecordingErrorKind = "permission" | "transcription";

export const VOICE_RECORDING_CAP_SECONDS = 600;
export const VOICE_RECORDING_SAMPLE_RATE = 16_000;

type UseVoiceRecordingOptions = {
  warm?: () => Promise<void>;
  transcribe?: (samples: Float32Array<ArrayBuffer>) => Promise<string>;
  onTranscript: (text: string) => void;
};

type UseVoiceRecordingResult = {
  state: VoiceRecordingState;
  warming: boolean;
  elapsedSeconds: number;
  errorKind: VoiceRecordingErrorKind | null;
  errorReason: string | null;
  start: () => void;
  cancel: () => void;
  confirm: () => void;
  retry: () => void;
};

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong";
}

function stopMediaStream(stream: MediaStream | null | undefined) {
  for (const track of stream?.getTracks() ?? []) {
    track.stop();
  }
}

function mixToMono(audioBuffer: AudioBuffer): Float32Array<ArrayBuffer> {
  const { length, numberOfChannels } = audioBuffer;
  const mono = new Float32Array(length);
  if (numberOfChannels === 1) {
    mono.set(audioBuffer.getChannelData(0));
    return mono;
  }
  for (let i = 0; i < length; i += 1) {
    let sum = 0;
    for (let channel = 0; channel < numberOfChannels; channel += 1) {
      sum += audioBuffer.getChannelData(channel)[i] ?? 0;
    }
    mono[i] = sum / numberOfChannels;
  }
  return mono;
}

/** Decode a recorded blob and resample to 16 kHz mono float32 for transcription. */
export async function convertRecordingBlobTo16kHzMono(
  blob: Blob,
): Promise<Float32Array<ArrayBuffer>> {
  const arrayBuffer = await blob.arrayBuffer();
  const decodeContext = new AudioContext();
  try {
    const decoded = await decodeContext.decodeAudioData(arrayBuffer.slice(0));
    const sourceRate = decoded.sampleRate;
    const monoSamples = mixToMono(decoded);
    const targetLength = Math.ceil(
      monoSamples.length * (VOICE_RECORDING_SAMPLE_RATE / sourceRate),
    );
    const offline = new OfflineAudioContext(
      1,
      targetLength,
      VOICE_RECORDING_SAMPLE_RATE,
    );
    const buffer = offline.createBuffer(1, monoSamples.length, sourceRate);
    buffer.copyToChannel(monoSamples, 0);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0).slice();
  } finally {
    void decodeContext.close();
  }
}

export function useVoiceRecording({
  warm = warmSpeechModel,
  transcribe = transcribeAudio,
  onTranscript,
}: UseVoiceRecordingOptions): UseVoiceRecordingResult {
  const warmRef = useRef(warm);
  const transcribeRef = useRef(transcribe);
  const onTranscriptRef = useRef(onTranscript);
  warmRef.current = warm;
  transcribeRef.current = transcribe;
  onTranscriptRef.current = onTranscript;

  const [state, setState] = useState<VoiceRecordingState>("idle");
  const [warming, setWarming] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorKind, setErrorKind] = useState<VoiceRecordingErrorKind | null>(
    null,
  );
  const [errorReason, setErrorReason] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const recordedBlobRef = useRef<Blob | null>(null);
  const convertedSamplesRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const elapsedIntervalRef = useRef<number | null>(null);
  const stopCapturePromiseRef = useRef<Promise<Blob> | null>(null);
  const captureStartingRef = useRef(false);
  const captureRequestRef = useRef(0);
  const warmRequestRef = useRef(0);
  const permissionPendingRef = useRef(false);
  const confirmInFlightRef = useRef(false);
  const transcriptionInFlightRef = useRef(false);

  const clearElapsedInterval = useCallback(() => {
    if (elapsedIntervalRef.current !== null) {
      window.clearInterval(elapsedIntervalRef.current);
      elapsedIntervalRef.current = null;
    }
  }, []);

  const releaseMicrophoneTrack = useCallback(() => {
    stopMediaStream(mediaStreamRef.current);
    mediaStreamRef.current = null;
  }, []);

  const clearCaptureSession = useCallback(() => {
    clearElapsedInterval();
    releaseMicrophoneTrack();
    warmRequestRef.current += 1;
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    recordedBlobRef.current = null;
    convertedSamplesRef.current = null;
    stopCapturePromiseRef.current = null;
  }, [clearElapsedInterval, releaseMicrophoneTrack]);

  const resetRecordingSession = useCallback(() => {
    clearCaptureSession();
    setWarming(false);
    setElapsedSeconds(0);
    setErrorKind(null);
    setErrorReason(null);
  }, [clearCaptureSession]);

  const failTranscription = useCallback((reason: string) => {
    warmRequestRef.current += 1;
    setWarming(false);
    setErrorKind("transcription");
    setErrorReason(reason);
    setState("error");
  }, []);

  const startWarming = useCallback(() => {
    const request = ++warmRequestRef.current;
    setWarming(true);
    const finish = () => {
      if (warmRequestRef.current === request) {
        setWarming(false);
      }
    };
    // Warm is best-effort while recording: a failure must not interrupt audio
    // capture; the transcription request surfaces any failure on confirm.
    void warmRef.current().then(finish, finish);
  }, []);

  const stopCapture = useCallback((): Promise<Blob> => {
    if (stopCapturePromiseRef.current) {
      return stopCapturePromiseRef.current;
    }

    stopCapturePromiseRef.current = new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        releaseMicrophoneTrack();
        resolve(recordedBlobRef.current ?? new Blob());
        return;
      }

      recorder.addEventListener(
        "stop",
        () => {
          releaseMicrophoneTrack();
          const blob = new Blob(chunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          recordedBlobRef.current = blob;
          resolve(blob);
        },
        { once: true },
      );
      recorder.stop();
    });

    return stopCapturePromiseRef.current;
  }, [releaseMicrophoneTrack]);

  const startElapsedTimer = useCallback(() => {
    clearElapsedInterval();
    elapsedIntervalRef.current = window.setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (next >= VOICE_RECORDING_CAP_SECONDS) {
          clearElapsedInterval();
          void (async () => {
            await stopCapture();
            setState("review");
          })();
          return VOICE_RECORDING_CAP_SECONDS;
        }
        return next;
      });
    }, 1000);
  }, [clearElapsedInterval, stopCapture]);

  const beginCapture = useCallback(async () => {
    const request = captureRequestRef.current;
    resetRecordingSession();
    permissionPendingRef.current = true;
    // Permission can settle after cancel or unmount. That result is stale.
    const discardIfStale = (stream?: MediaStream) => {
      if (request === captureRequestRef.current) return false;
      if (stream) stopMediaStream(stream);
      return true;
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      permissionPendingRef.current = false;
      if (discardIfStale(stream)) return;
      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      });

      recorder.start();
      setState("recording");
      startElapsedTimer();
      startWarming();
    } catch (error) {
      if (discardIfStale()) return;
      resetRecordingSession();
      setErrorKind("permission");
      setErrorReason(errorMessage(error));
      setState("error");
    } finally {
      permissionPendingRef.current = false;
    }
  }, [resetRecordingSession, startElapsedTimer, startWarming]);

  const startCapture = useCallback(async () => {
    if (captureStartingRef.current) return;
    captureStartingRef.current = true;
    try {
      await beginCapture();
    } finally {
      captureStartingRef.current = false;
    }
  }, [beginCapture]);

  const start = useCallback(() => {
    if (state !== "idle" || captureStartingRef.current) return;
    void startCapture();
  }, [startCapture, state]);

  const cancel = useCallback(() => {
    // The permission prompt is still open and no recorder exists. Invalidating
    // the request is enough; the stream is stopped when permission settles.
    if (permissionPendingRef.current && state === "idle") {
      captureRequestRef.current += 1;
      return;
    }
    const mayCancel =
      state === "recording" || state === "review" || state === "error";
    if (!mayCancel) return;
    captureRequestRef.current += 1;
    clearElapsedInterval();
    void stopCapture();
    resetRecordingSession();
    setState("idle");
  }, [clearElapsedInterval, resetRecordingSession, state, stopCapture]);

  const runTranscription = useCallback(async (samples: Float32Array<ArrayBuffer>) => {
    if (transcriptionInFlightRef.current) return;
    transcriptionInFlightRef.current = true;
    convertedSamplesRef.current = samples;
    setState("transcribing");
    setErrorKind(null);
    setErrorReason(null);
    try {
      const text = await transcribeRef.current(samples);
      onTranscriptRef.current(text);
      resetRecordingSession();
      setState("idle");
    } catch (error) {
      failTranscription(errorMessage(error));
    } finally {
      transcriptionInFlightRef.current = false;
    }
  }, [failTranscription, resetRecordingSession]);

  const convertAndTranscribeBlob = useCallback(
    async (blob: Blob) => {
      if (blob.size === 0) {
        recordedBlobRef.current = blob;
        failTranscription("No audio was captured");
        return;
      }
      recordedBlobRef.current = blob;
      try {
        const samples = await convertRecordingBlobTo16kHzMono(blob);
        await runTranscription(samples);
      } catch (error) {
        failTranscription(errorMessage(error));
      }
    },
    [failTranscription, runTranscription],
  );

  const confirm = useCallback(() => {
    if (state !== "recording" && state !== "review") return;
    if (confirmInFlightRef.current) return;
    confirmInFlightRef.current = true;
    clearElapsedInterval();
    void (async () => {
      try {
        const blob =
          state === "review"
            ? (recordedBlobRef.current ?? (await stopCapture()))
            : await stopCapture();
        await convertAndTranscribeBlob(blob);
      } finally {
        confirmInFlightRef.current = false;
      }
    })();
  }, [clearElapsedInterval, convertAndTranscribeBlob, state, stopCapture]);

  const retry = useCallback(() => {
    if (state !== "error") return;
    if (errorKind === "permission") {
      if (captureStartingRef.current) return;
      void startCapture();
      return;
    }
    if (errorKind === "transcription") {
      const samples = convertedSamplesRef.current;
      if (samples) {
        void runTranscription(samples);
        return;
      }
      const blob = recordedBlobRef.current;
      if (!blob || blob.size === 0 || confirmInFlightRef.current) return;
      confirmInFlightRef.current = true;
      void (async () => {
        try {
          await convertAndTranscribeBlob(blob);
        } finally {
          confirmInFlightRef.current = false;
        }
      })();
    }
  }, [convertAndTranscribeBlob, errorKind, runTranscription, startCapture, state]);

  useEffect(() => {
    return () => {
      captureRequestRef.current += 1;
      void stopCapture();
      clearCaptureSession();
    };
  }, [clearCaptureSession, stopCapture]);

  return {
    state,
    warming,
    elapsedSeconds,
    errorKind,
    errorReason,
    start,
    cancel,
    confirm,
    retry,
  };
}
