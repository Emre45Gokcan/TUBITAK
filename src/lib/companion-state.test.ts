import { describe, expect, it } from "vitest";
import {
  type CompanionState,
  companionReducer,
  initialCompanionState,
  micErrorMessage,
} from "./companion-state";

const run = (events: Parameters<typeof companionReducer>[1][], from: CompanionState = initialCompanionState) =>
  events.reduce(companionReducer, from);

describe("companionReducer", () => {
  it("goes hazır → dinliyor → düşünüyor → konuşuyor → hazır", () => {
    const listening = run([{ type: "listen" }]);
    expect(listening.phase).toBe("listening");
    const thinking = companionReducer(listening, { type: "send" });
    expect(thinking.phase).toBe("thinking");
    const speaking = companionReducer(thinking, { type: "reply", emotion: "happy", speaking: true });
    expect(speaking).toMatchObject({ phase: "speaking", emotion: "happy" });
    expect(companionReducer(speaking, { type: "speechEnded" })).toEqual({ phase: "idle", emotion: "neutral", notice: null });
  });

  it("keeps the reply's face after a text-only reply until the next turn", () => {
    const state = run([{ type: "send" }, { type: "reply", emotion: "angry", speaking: false }]);
    expect(state).toMatchObject({ phase: "idle", emotion: "angry" });
    expect(companionReducer(state, { type: "listen" })).toMatchObject({ phase: "listening", emotion: "neutral" });
  });

  it("ignores events that don't fit the current phase", () => {
    expect(run([{ type: "reply", emotion: "happy", speaking: true }])).toEqual(initialCompanionState);
    const thinking = run([{ type: "send" }]);
    expect(companionReducer(thinking, { type: "listen" })).toBe(thinking);
    expect(companionReducer(thinking, { type: "send" })).toBe(thinking);
    expect(companionReducer(thinking, { type: "cancel" })).toBe(thinking);
    expect(companionReducer(thinking, { type: "play", emotion: "happy" })).toBe(thinking);
  });

  it("cancels a recording back to ready", () => {
    expect(run([{ type: "listen" }, { type: "cancel" }]).phase).toBe("idle");
  });

  it("shows errors and returns to ready with a neutral face", () => {
    const state = run([{ type: "send" }, { type: "fail", message: "Sunucuya ulaşılamadı." }]);
    expect(state).toEqual({ phase: "idle", emotion: "neutral", notice: { tone: "error", message: "Sunucuya ulaşılamadı." } });
    expect(companionReducer(state, { type: "dismiss" }).notice).toBeNull();
    expect(companionReducer(state, { type: "listen" }).notice).toBeNull();
  });

  it("replays a stored reply only when ready", () => {
    expect(run([{ type: "play", emotion: "happy" }])).toMatchObject({ phase: "speaking", emotion: "happy" });
    expect(run([{ type: "listen" }, { type: "play", emotion: "happy" }]).phase).toBe("listening");
  });

  it("resets everything when the page is hidden", () => {
    expect(run([{ type: "listen" }, { type: "reset" }])).toEqual(initialCompanionState);
  });
});

describe("micErrorMessage", () => {
  it("explains denied, missing, busy and unsupported microphones", () => {
    expect(micErrorMessage(new DOMException("x", "NotAllowedError"))).toMatch(/izni verilmedi/);
    expect(micErrorMessage(new DOMException("x", "NotFoundError"))).toMatch(/bulunamadı/);
    expect(micErrorMessage(new DOMException("x", "NotReadableError"))).toMatch(/kullanılamıyor/);
    expect(micErrorMessage(new DOMException("x", "NotSupportedError"))).toMatch(/desteklemiyor/);
    expect(micErrorMessage("??")).toMatch(/başlatılamadı/);
  });
});
