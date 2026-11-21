// Browser recording → the same 16 kHz mono 16-bit WAV the physical robot sends.
// Pure functions (no Web Audio), so they run in unit tests.
import { encodeWav } from "@/lib/wav";

export function concatSamples(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Averages each output sample's input window (a simple low-pass), e.g. 48 kHz → 16 kHz. */
export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (toRate >= fromRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

export function rms(samples: Float32Array, start = 0, end = samples.length): number {
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (end - start));
}

/** True when even the loudest 100 ms stays below `threshold` (RMS, full scale = 1). */
export function isSilent(samples: Float32Array, sampleRate: number, threshold = 0.01): boolean {
  const window = Math.max(1, Math.round(sampleRate / 10));
  for (let start = 0; start < samples.length; start += window) {
    if (rms(samples, start, Math.min(samples.length, start + window)) >= threshold) return false;
  }
  return true;
}

export type EncodedRecording = { wav: Uint8Array; seconds: number; silent: boolean };

/** Joins the captured chunks, cuts them at `maxSeconds`, and encodes a 16 kHz WAV. */
export function encodeRecording(
  chunks: Float32Array[],
  inputRate: number,
  outputRate: number,
  maxSeconds: number,
): EncodedRecording {
  const all = concatSamples(chunks);
  const samples = downsample(all, inputRate, outputRate).subarray(0, Math.floor(maxSeconds * outputRate));
  return {
    wav: encodeWav(toInt16(samples), outputRate),
    seconds: samples.length / outputRate,
    silent: isSilent(samples, outputRate),
  };
}
