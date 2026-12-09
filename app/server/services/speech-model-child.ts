// Speech model entry. Runs under Node's type stripping, not the server's
// loader, so it imports node builtins and `sherpa-onnx-node` only and uses
// erasable syntax only. argv[2] is the provisioned model directory.
import { join } from "node:path";
import sherpaOnnx from "sherpa-onnx-node";

export type SpeechRequest = {
  type: "transcribe";
  id: number;
  samples: Float32Array;
  sampleRate: number;
};

export type SpeechEvent =
  | { type: "ready" }
  | { type: "load-failed"; message: string }
  | { type: "result"; id: number; text: string }
  | { type: "error"; id: number; message: string };

function send(event: SpeechEvent): void {
  process.send!(event);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function recognizerConfig(modelDir: string) {
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(modelDir, "encoder.int8.onnx"),
        decoder: join(modelDir, "decoder.int8.onnx"),
        joiner: join(modelDir, "joiner.int8.onnx"),
      },
      tokens: join(modelDir, "tokens.txt"),
      modelType: "nemo_transducer",
      provider: "cpu",
      numThreads: 4,
    },
    decodingMethod: "greedy_search",
  };
}

// The child lives exactly as long as the server's IPC channel, so terminal
// signals aimed at the process group leave it to the server's shutdown.
process.on("SIGINT", () => {});
process.on("SIGTERM", () => {});
process.on("disconnect", () => {
  process.exit(0);
});

function serveTranscriptions(
  recognizer: InstanceType<typeof sherpaOnnx.OfflineRecognizer>,
): void {
  process.on("message", (request: SpeechRequest) => {
    try {
      const stream = recognizer.createStream();
      stream.acceptWaveform({
        samples: request.samples,
        sampleRate: request.sampleRate,
      });
      recognizer.decode(stream);
      send({
        type: "result",
        id: request.id,
        text: recognizer.getResult(stream).text,
      });
    } catch (err) {
      send({ type: "error", id: request.id, message: errorMessage(err) });
    }
  });
  send({ type: "ready" });
}

sherpaOnnx.OfflineRecognizer.createAsync(
  recognizerConfig(process.argv[2]!),
).then(serveTranscriptions, (err: unknown) => {
  const failure: SpeechEvent = {
    type: "load-failed",
    message: errorMessage(err),
  };
  process.send!(failure, () => {
    process.exit(1);
  });
});
