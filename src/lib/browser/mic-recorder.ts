// Push-to-talk recording in the browser. Captures raw samples with Web Audio (not MediaRecorder,
// whose container/codec differs between browsers) and returns a 16 kHz WAV like the robot's.
import { type EncodedRecording, encodeRecording, rms } from "@/lib/audio-pcm";
import { COMPANION_SAMPLE_RATE } from "@/lib/companion-config";

export type MicRecording = {
  /** Stops and returns the recording (cut at the limit). */
  stop(): Promise<EncodedRecording>;
  /** Stops and discards. Safe to call more than once. */
  cancel(): void;
};

// Batches ~2048 frames per message so the page gets ~20 updates a second, not ~375.
const WORKLET = `
class PcmTap extends AudioWorkletProcessor {
  constructor() { super(); this.buffer = new Float32Array(2048); this.length = 0; }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.length++] = channel[i];
        if (this.length === this.buffer.length) { this.port.postMessage(this.buffer.slice(0)); this.length = 0; }
      }
    }
    return true;
  }
}
registerProcessor("pcm-tap", PcmTap);
`;

/**
 * Asks for the microphone and starts recording. Rejects with the browser's DOMException
 * (NotAllowedError, NotFoundError, …) so the caller can explain what went wrong.
 */
export async function startMicRecording(options: {
  maxSeconds: number;
  onLevel: (level: number) => void;
  onLimit: () => void;
}): Promise<MicRecording> {
  if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    throw new DOMException("Recording is not supported", "NotSupportedError");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext();
  const chunks: Float32Array[] = [];
  let captured = 0;
  let limitReached = false;
  let closed = false;

  const onSamples = (samples: Float32Array) => {
    if (closed || limitReached) return;
    chunks.push(samples);
    captured += samples.length;
    options.onLevel(Math.min(1, rms(samples) * 4));
    if (captured >= options.maxSeconds * context.sampleRate) {
      limitReached = true;
      options.onLimit();
    }
  };

  const source = context.createMediaStreamSource(stream);
  let node: AudioNode;
  try {
    if (context.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      try {
        await context.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const worklet = new AudioWorkletNode(context, "pcm-tap");
      worklet.port.onmessage = (event: MessageEvent<Float32Array>) => onSamples(event.data);
      node = worklet;
    } else {
      // Older Safari: no AudioWorklet.
      const processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        onSamples(new Float32Array(event.inputBuffer.getChannelData(0)));
        event.outputBuffer.getChannelData(0).fill(0);
      };
      node = processor;
    }
    source.connect(node);
    // Nothing is written to the output, so this plays silence; it keeps the node processing.
    node.connect(context.destination);
    if (context.state === "suspended") await context.resume();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
    throw error;
  }

  const close = () => {
    if (closed) return;
    closed = true;
    source.disconnect();
    node.disconnect();
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  };

  return {
    async stop() {
      const rate = context.sampleRate;
      close();
      return encodeRecording(chunks, rate, COMPANION_SAMPLE_RATE, options.maxSeconds);
    },
    cancel: close,
  };
}
