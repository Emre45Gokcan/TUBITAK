import { describe, expect, it } from "vitest";
import { downsample, encodeRecording, isSilent, toInt16 } from "./audio-pcm";
import { parseWav } from "./wav";

function sine(seconds: number, rate: number, amplitude = 0.5, hz = 440) {
  const out = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

describe("downsample", () => {
  it("turns 48 kHz into 16 kHz (a third of the samples)", () => {
    expect(downsample(new Float32Array(48000), 48000, 16000).length).toBe(16000);
  });

  it("averages each window", () => {
    expect(Array.from(downsample(new Float32Array([0, 0.3, 0.6, 1, 1, 1]), 48000, 16000))).toEqual([
      expect.closeTo(0.3),
      expect.closeTo(1),
    ]);
  });

  it("leaves audio that is already at or below the target rate", () => {
    const input = new Float32Array([0.1, 0.2]);
    expect(downsample(input, 16000, 16000)).toBe(input);
  });
});

describe("toInt16", () => {
  it("scales and clips to 16-bit", () => {
    expect(Array.from(toInt16(new Float32Array([0, 1, -1, 2, -2])))).toEqual([0, 32767, -32768, 32767, -32768]);
  });
});

describe("isSilent", () => {
  it("detects silence and quiet hiss", () => {
    expect(isSilent(new Float32Array(16000), 16000)).toBe(true);
    expect(isSilent(sine(1, 16000, 0.005), 16000)).toBe(true);
  });

  it("hears speech-level sound even if it is short", () => {
    const samples = new Float32Array(32000);
    samples.set(sine(0.2, 16000, 0.3), 12000);
    expect(isSilent(samples, 16000)).toBe(false);
  });
});

describe("encodeRecording", () => {
  it("produces the robot's WAV format: 16 kHz mono 16-bit", () => {
    const chunks = [sine(0.5, 48000), sine(0.5, 48000)];
    const { wav, seconds, silent } = encodeRecording(chunks, 48000, 16000, 30);
    expect(parseWav(wav)).toMatchObject({ format: 1, channels: 1, sampleRate: 16000, bitsPerSample: 16 });
    expect(seconds).toBeCloseTo(1);
    expect(silent).toBe(false);
  });

  it("cuts the recording at the limit", () => {
    const { wav, seconds } = encodeRecording([sine(3, 48000)], 48000, 16000, 2);
    expect(seconds).toBe(2);
    expect(parseWav(wav)?.durationSeconds).toBeCloseTo(2);
  });

  it("keeps 30 s under the upload limit", () => {
    const { wav } = encodeRecording([sine(31, 16000)], 16000, 16000, 30);
    expect(wav.length).toBeLessThan(1.25 * 1024 * 1024);
  });
});
