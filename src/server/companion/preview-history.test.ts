import { describe, expect, it } from "vitest";
import { cleanPreviewHistory } from "./preview-history";

const u = (content: string) => ({ role: "user" as const, content });
const a = (content: string) => ({ role: "assistant" as const, content });

describe("cleanPreviewHistory", () => {
  it("keeps a well-formed conversation", () => {
    expect(cleanPreviewHistory([u("1"), a("2"), u("3"), a("4")])).toEqual([u("1"), a("2"), u("3"), a("4")]);
  });

  it("starts with the user and drops a trailing unanswered turn", () => {
    expect(cleanPreviewHistory([a("selam"), u("1"), a("2"), u("3")])).toEqual([u("1"), a("2")]);
  });

  it("drops out-of-order and empty messages", () => {
    expect(cleanPreviewHistory([u("1"), u("again"), a("2"), a("extra"), u("  "), u("3"), a("4")])).toEqual([
      u("1"),
      a("2"),
      u("3"),
      a("4"),
    ]);
  });

  it("keeps only the most recent messages", () => {
    const long = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? u(`q${i}`) : a(`r${i}`)));
    const result = cleanPreviewHistory(long);
    expect(result).toHaveLength(20);
    expect(result.at(-1)).toEqual(a("r29"));
  });

  it("keeps the marker of a photo message, never photo bytes", () => {
    const history = [
      { role: "user" as const, content: "", hadImage: true },
      { role: "assistant" as const, content: "Fotoğrafı gördüm." },
      { role: "user" as const, content: "Soru", image: { data: new Uint8Array([1]), mediaType: "image/jpeg" as const } },
      { role: "assistant" as const, content: "Tamam." },
    ];
    expect(cleanPreviewHistory(history)).toEqual([
      { role: "user", content: "", hadImage: true },
      { role: "assistant", content: "Fotoğrafı gördüm." },
      { role: "user", content: "Soru" },
      { role: "assistant", content: "Tamam." },
    ]);
  });
});
