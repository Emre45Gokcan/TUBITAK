import { describe, expect, it, vi } from "vitest";
import { ROBOT_EMOTIONS } from "@/lib/robot-config";
import { encodeWav, toneWav } from "@/lib/wav";
import { RobotApiError } from "./errors";
import { FALLBACK_REPLY, type Reply, type ReplyInput } from "./reply-format";
import type { SourceChunk } from "./sources";
import { DIDNT_HEAR, type TurnConfig, type TurnProviders, runTurn } from "./turn";

const config: TurnConfig = {
  channel: "web",
  model: "claude-sonnet-5-5",
  personality: "Sabırlı bir çalışma arkadaşı.",
  voice: "nova",
  enabledEmotions: ROBOT_EMOTIONS,
};

/** Fake STT/LLM/TTS: records calls, never touches the network. */
function fakeProviders(reply: Reply = { text: "Harika bir soru!", emotion: "happy" }) {
  return {
    transcribe: vi.fn(async () => "Türev nedir?"),
    generateReply: vi.fn(async () => reply),
    synthesize: vi.fn(async () => ({ data: new Uint8Array([1, 2, 3]), contentType: "audio/mpeg" })),
  } satisfies TurnProviders;
}

const base = { config, loadHistory: async () => [], speech: null, maxRecordingSeconds: 30 };

describe("runTurn", () => {
  it("voice: transcribes, answers with history, and speaks when asked", async () => {
    const providers = fakeProviders();
    const history = [
      { role: "user" as const, content: "Merhaba" },
      { role: "assistant" as const, content: "Merhaba!" },
    ];
    const result = await runTurn(
      { ...base, input: { kind: "voice", wav: toneWav(1.5) }, loadHistory: async () => history, speech: "mp3" },
      providers,
    );
    expect(result).toEqual({
      transcript: "Türev nedir?",
      reply: { text: "Harika bir soru!", emotion: "happy" },
      speech: { data: new Uint8Array([1, 2, 3]), contentType: "audio/mpeg" },
      // The fake provider reports no tokens; 1.5 s were transcribed; the reply was spoken.
      metering: { tokens: null, recordingSeconds: 1.5, spokenChars: "Harika bir soru!".length },
      sources: null,
      adaptation: null,
      safeguarding: null,
    });
    expect(providers.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "web", history, userText: "Türev nedir?" }),
    );
    expect(providers.synthesize).toHaveBeenCalledWith("Harika bir soru!", "nova", "happy", "mp3", "tr");
    expect(providers.transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), "tr");
  });

  it("uses the persona's language for speech-to-text and the voice", async () => {
    const providers = fakeProviders();
    await runTurn(
      { ...base, config: { ...config, language: "en" }, input: { kind: "voice", wav: toneWav(1) }, speech: "mp3" },
      providers,
    );
    expect(providers.transcribe).toHaveBeenCalledWith(expect.any(Uint8Array), "en");
    expect(providers.synthesize).toHaveBeenCalledWith(expect.any(String), "nova", "happy", "mp3", "en");
  });

  it("text: skips speech-to-text", async () => {
    const providers = fakeProviders();
    const result = await runTurn({ ...base, input: { kind: "text", text: "  Limit nedir?  " } }, providers);
    expect(result.transcript).toBe("Limit nedir?");
    expect(providers.transcribe).not.toHaveBeenCalled();
    expect(providers.generateReply).toHaveBeenCalledWith(expect.objectContaining({ userText: "Limit nedir?" }));
  });

  it("text-only replies make no text-to-speech call", async () => {
    const providers = fakeProviders();
    const result = await runTurn({ ...base, input: { kind: "text", text: "Merhaba" } }, providers);
    expect(result.speech).toBeNull();
    expect(providers.synthesize).not.toHaveBeenCalled();
  });

  it("a near-silent recording is answered without STT, Claude or history", async () => {
    const providers = fakeProviders();
    const loadHistory = vi.fn(async () => []);
    const result = await runTurn(
      { ...base, input: { kind: "voice", wav: encodeWav(new Int16Array(16000 * 0.2), 16000) }, loadHistory },
      providers,
    );
    expect(result).toEqual({
      transcript: "",
      reply: DIDNT_HEAR,
      speech: null,
      metering: { tokens: null, recordingSeconds: null, spokenChars: null },
      sources: null,
      adaptation: null,
      safeguarding: null,
    });
    expect(providers.transcribe).not.toHaveBeenCalled();
    expect(providers.generateReply).not.toHaveBeenCalled();
    expect(loadHistory).not.toHaveBeenCalled();
  });

  it("rejects non-WAV data and recordings over the limit before any paid call", async () => {
    const providers = fakeProviders();
    await expect(
      runTurn({ ...base, input: { kind: "voice", wav: new TextEncoder().encode("not a wav file at all, sorry...........") } }, providers),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_AUDIO" });
    await expect(
      runTurn({ ...base, input: { kind: "voice", wav: toneWav(31, 8000) }, maxRecordingSeconds: 30 }, providers),
    ).rejects.toBeInstanceOf(RobotApiError);
    expect(providers.transcribe).not.toHaveBeenCalled();
  });

  it("shows neutral for an expression that is switched off", async () => {
    const providers = fakeProviders({ text: "Hey", emotion: "angry" });
    const result = await runTurn(
      { ...base, config: { ...config, enabledEmotions: ["neutral", "happy"] }, input: { kind: "text", text: "x" } },
      providers,
    );
    expect(result.reply.emotion).toBe("neutral");
  });

  it("a photo without text or speech is still answered, with the photo", async () => {
    const providers = fakeProviders();
    const image = { data: new Uint8Array([1, 2, 3]), mediaType: "image/jpeg" as const };
    const result = await runTurn({ ...base, input: { kind: "text", text: "" }, image }, providers);
    expect(result.transcript).toBe("");
    expect(result.reply.text).toBe("Harika bir soru!");
    expect(providers.generateReply).toHaveBeenCalledWith(expect.objectContaining({ userText: "", image }));
  });

  it("a silent recording with a photo is answered about the photo, without speech-to-text", async () => {
    const providers = fakeProviders();
    const image = { data: new Uint8Array([1]), mediaType: "image/jpeg" as const };
    const result = await runTurn({ ...base, input: { kind: "voice", wav: toneWav(0.1) }, image }, providers);
    expect(providers.transcribe).not.toHaveBeenCalled();
    expect(result.reply.text).toBe("Harika bir soru!");
  });

  it("without a photo the request has no image field (physical robot unchanged)", async () => {
    const providers = fakeProviders();
    await runTurn({ ...base, input: { kind: "text", text: "Merhaba" } }, providers);
    const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
    expect(request).not.toHaveProperty("image");
  });

  it("passes the provider's token usage to the meter", async () => {
    const usage = { inputTokens: 1200, outputTokens: 80, measured: true };
    const providers = fakeProviders({ text: "Tamam", emotion: "neutral", usage });
    const result = await runTurn({ ...base, input: { kind: "text", text: "Merhaba" } }, providers);
    expect(result.metering).toEqual({ tokens: usage, recordingSeconds: null, spokenChars: null });
    expect(result.reply).toEqual({ text: "Tamam", emotion: "neutral" });
  });

  describe("with sources (assignment chat, Phase 7B)", () => {
    const chunk = (id: string): SourceChunk => ({
      id,
      resourceId: "00000000-0000-4000-8000-000000000001",
      resourceVersion: 1,
      title: "Işık notları",
      page: 2,
      heading: null,
      content: "Kırılma indisi n = c / v.",
      excerpt: "Kırılma indisi n = c / v.",
    });

    it("retrieves after speech-to-text with the history, keeps only retrieved citations, strips markers before speaking", async () => {
      const providers = fakeProviders({ text: "Kırılma indisi ışığın hız oranıdır [K1].", emotion: "neutral", sources: ["K1", "K7", "K1"] });
      const history = [{ role: "user" as const, content: "Işık kırılması" }];
      const retrieve = vi.fn(async () => [chunk("K1"), chunk("K2")]);
      const result = await runTurn(
        { ...base, input: { kind: "voice", wav: toneWav(1) }, loadHistory: async () => history, speech: "mp3", retrieve },
        providers,
      );
      expect(retrieve).toHaveBeenCalledWith("Türev nedir?", history);
      const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
      expect(request.sources?.map((s) => s.id)).toEqual(["K1", "K2"]);
      expect(result.sources?.cited.map((c) => c.id)).toEqual(["K1"]);
      expect(result.sources?.dropped).toBe(1);
      expect(result.reply.text).toBe("Kırılma indisi ışığın hız oranıdır.");
      expect(providers.synthesize).toHaveBeenCalledWith("Kırılma indisi ışığın hız oranıdır.", "nova", "neutral", "mp3", "tr");
    });

    it("with nothing retrieved, no citation survives (an invented id is dropped)", async () => {
      const providers = fakeProviders({ text: "Kaynaklarda bulamadım.", emotion: "neutral", sources: ["K1"] });
      const result = await runTurn({ ...base, input: { kind: "text", text: "Mitoz nedir?" }, retrieve: async () => [] }, providers);
      const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
      expect(request.sources).toEqual([]);
      expect(result.sources).toEqual({ retrieved: [], cited: [], dropped: 1 });
    });

    it("a silent recording retrieves nothing; without `retrieve` the request has no sources field", async () => {
      const retrieve = vi.fn(async () => [chunk("K1")]);
      await runTurn({ ...base, input: { kind: "voice", wav: toneWav(0.1) }, retrieve }, fakeProviders());
      expect(retrieve).not.toHaveBeenCalled();
      const providers = fakeProviders();
      const result = await runTurn({ ...base, input: { kind: "text", text: "Merhaba" } }, providers);
      const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
      expect(request).not.toHaveProperty("sources");
      expect(result.sources).toBeNull();
    });
  });

  describe("with the teacher-supervised agent (Phase 8A)", () => {
    const record = {
      outcome: "adapted" as const,
      fallbackReason: null,
      strategy: "socratic" as const,
      rationale: ["persona_method" as const],
      steps: [],
      planner: "mock" as const,
      model: null,
      durationMs: 1,
      explanation: "Seçilen strateji: Sorularla yönlendirme.",
    };

    it("an adapted turn answers with the agent's persona block and its sources, not the usual retrieval", async () => {
      const providers = fakeProviders();
      const retrieve = vi.fn(async () => []);
      const adapt = vi.fn(async () => ({ personality: "PERSONA + UYARLAMA", sources: null, record, usedPerformance: false, plan: null }));
      const result = await runTurn({ ...base, input: { kind: "text", text: "Kırılma nedir?" }, retrieve, adapt }, providers);
      const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
      expect(request.personality).toBe("PERSONA + UYARLAMA");
      expect(request).not.toHaveProperty("sources");
      expect(retrieve).not.toHaveBeenCalled();
      expect(result.adaptation?.record.strategy).toBe("socratic");
    });

    it("a fallback answers exactly as the fixed persona would (its own personality and retrieval)", async () => {
      const providers = fakeProviders();
      const retrieve = vi.fn(async () => []);
      const fallback = { ...record, outcome: "fallback" as const, fallbackReason: "budget" as const, strategy: null };
      const adapt = vi.fn(async () => ({ personality: null, sources: null, record: fallback, usedPerformance: false, plan: null }));
      const result = await runTurn({ ...base, input: { kind: "text", text: "Kırılma nedir?" }, retrieve, adapt }, providers);
      const [request] = providers.generateReply.mock.calls[0] as unknown as [ReplyInput];
      expect(request.personality).toBe(config.personality);
      expect(retrieve).toHaveBeenCalled();
      expect(result.adaptation?.record.fallbackReason).toBe("budget");
      // The physical robot never adapts.
      const robot = await runTurn({ ...base, input: { kind: "text", text: "Merhaba" } }, fakeProviders());
      expect(robot.adaptation).toBeNull();
    });
  });

  it("passes the refusal fallback through unchanged (no retry)", async () => {
    const providers = fakeProviders(FALLBACK_REPLY);
    const result = await runTurn({ ...base, input: { kind: "text", text: "x" } }, providers);
    expect(result.reply).toEqual(FALLBACK_REPLY);
    expect(providers.generateReply).toHaveBeenCalledTimes(1);
  });
});
