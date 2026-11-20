// Deterministic microphone for browser tests.
//
// Chromium's fake capture device (--use-fake-device-for-media-stream) turned out to be unreliable
// on the development Mac: on some days it delivers pure silence (peak 0, measured outside the app,
// also with --use-file-for-fake-audio-capture), on others its test beep. The voice tests then failed
// for reasons unrelated to the app.
//
// What is replaced here is only the *signal source*. The browser's real getUserMedia still runs
// first (permissions, prompts and denials behave as before); its audio track is then swapped for a
// known tone generated in the page. Everything after that is the app's real pipeline: Web Audio
// capture in an AudioWorklet, the level meter, the silence check, downsampling to 16 kHz, WAV
// encoding, the multipart upload, and the server's WAV parsing and speech-to-text (mock). The tests
// additionally parse the WAV the app uploaded and check that it carries the tone.
import type { Page } from "@playwright/test";

export type Tone = { frequency: number; amplitude: number };

/** What the synthetic microphone "hears" by default: 440 Hz at 30 % of full scale. */
export const TEST_TONE: Tone = { frequency: 440, amplitude: 0.3 };

/** Installs the synthetic microphone for every page load of `page` (call before `goto`). */
export async function useSyntheticMicrophone(page: Page, tone: Tone = TEST_TONE) {
  await page.addInitScript(({ frequency, amplitude }) => {
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) return;
    const original = devices.getUserMedia.bind(devices);
    devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
      // The real call first: permission decisions and device errors stay real.
      const real = await original(constraints);
      if (!constraints?.audio) return real;
      for (const track of real.getAudioTracks()) track.stop();
      const context = new AudioContext();
      void context.resume();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = frequency;
      const gain = context.createGain();
      gain.gain.value = amplitude;
      const destination = context.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination);
      oscillator.start();
      const [track] = destination.stream.getAudioTracks();
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        void context.close();
      };
      return new MediaStream([track, ...real.getVideoTracks()]);
    };
    // Keeps a copy of each recording the app uploads (the exact Blob it puts into the form), so
    // the test can check what was sent. Playwright can't read multipart bodies that hold files.
    const uploads: { audio: Blob; hasImage: boolean }[] = [];
    (window as unknown as { __micUploads: typeof uploads }).__micUploads = uploads;
    const realFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body;
      if (body instanceof FormData) {
        const audio = body.get("audio");
        if (audio instanceof Blob) uploads.push({ audio, hasImage: body.get("image") instanceof Blob });
      }
      return realFetch(input, init);
    };
  }, tone);
}

export type RecordedWav = { sampleRate: number; channels: number; bitsPerSample: number; seconds: number; rms: number; frequency: number };

/**
 * The last recording the app uploaded (see useSyntheticMicrophone): format, length, loudness
 * (RMS, full scale = 1), the dominant frequency (from zero crossings), and whether the same
 * upload carried a photo.
 */
export async function lastUploadedRecording(page: Page): Promise<RecordedWav & { hasImage: boolean }> {
  const upload = await page.evaluate(async () => {
    const uploads = (window as unknown as { __micUploads?: { audio: Blob; hasImage: boolean }[] }).__micUploads ?? [];
    const last = uploads.at(-1);
    if (!last) return null;
    const bytes = new Uint8Array(await last.audio.arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { base64: btoa(binary), hasImage: last.hasImage };
  });
  if (!upload) throw new Error("No recording was uploaded");
  return { ...parseWav(Buffer.from(upload.base64, "base64")), hasImage: upload.hasImage };
}

/** A 16-bit PCM WAV file: format, length, loudness and dominant frequency. */
export function parseWav(body: Buffer): RecordedWav {
  if (body.toString("latin1", 0, 4) !== "RIFF" || body.toString("latin1", 8, 12) !== "WAVE") throw new Error("Not a WAV file");
  let offset = 12;
  let format: { channels: number; sampleRate: number; bitsPerSample: number } | null = null;
  let samples: Int16Array | null = null;
  while (offset + 8 <= body.length && !samples) {
    const id = body.toString("latin1", offset, offset + 4);
    const size = body.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (id === "fmt ") {
      format = { channels: body.readUInt16LE(data + 2), sampleRate: body.readUInt32LE(data + 4), bitsPerSample: body.readUInt16LE(data + 14) };
    } else if (id === "data") {
      samples = new Int16Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = body.readInt16LE(data + i * 2);
    }
    offset = data + size + (size % 2);
  }
  if (!format || !samples) throw new Error("Incomplete WAV file");
  let sum = 0;
  let crossings = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i] / 32768;
    sum += value * value;
    if (i > 0 && (samples[i - 1] < 0) !== (samples[i] < 0)) crossings++;
  }
  const seconds = samples.length / format.sampleRate;
  return { ...format, seconds, rms: Math.sqrt(sum / samples.length), frequency: crossings / 2 / seconds };
}

