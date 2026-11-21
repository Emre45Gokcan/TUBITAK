import { describe, expect, it } from "vitest";
import { classroomSchema, companionTalkSchema, joinCodeSchema, signInSchema, signUpSchema } from "./validation";

const validSignUp = {
  name: "Ayşe Yılmaz",
  email: "ayse@example.com",
  password: "guclu-sifre",
  confirmPassword: "guclu-sifre",
  accountType: "teacher",
};

describe("signUpSchema", () => {
  it("accepts student and teacher sign-ups", () => {
    expect(signUpSchema.safeParse(validSignUp).success).toBe(true);
    expect(signUpSchema.safeParse({ ...validSignUp, accountType: "student" }).success).toBe(true);
  });

  it("never accepts admin as a self-chosen account type", () => {
    expect(signUpSchema.safeParse({ ...validSignUp, accountType: "admin" }).success).toBe(false);
  });

  it("normalizes email", () => {
    const parsed = signUpSchema.parse({ ...validSignUp, email: "  Ayse@Example.COM " });
    expect(parsed.email).toBe("ayse@example.com");
  });

  it("reports mismatched passwords on confirmPassword in Turkish", () => {
    const result = signUpSchema.safeParse({ ...validSignUp, confirmPassword: "baska" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["confirmPassword"],
      message: "Şifreler eşleşmiyor.",
    });
  });

  it("requires 8+ character passwords", () => {
    const result = signUpSchema.safeParse({ ...validSignUp, password: "kisa", confirmPassword: "kisa" });
    expect(result.error?.issues.map((i) => i.message)).toContain("Şifre en az 8 karakter olmalı.");
  });
});

describe("signInSchema", () => {
  it("rejects invalid email with a Turkish message", () => {
    const result = signInSchema.safeParse({ email: "gecersiz", password: "x" });
    expect(result.error?.issues[0]?.message).toBe("Geçerli bir e-posta adresi girin.");
  });
});

describe("classroomSchema", () => {
  it("trims name and turns an empty description into null", () => {
    expect(classroomSchema.parse({ name: "  9-A Matematik ", description: "   " })).toEqual({
      name: "9-A Matematik",
      description: null,
    });
  });
});

describe("joinCodeSchema", () => {
  it("normalizes before validating", () => {
    expect(joinCodeSchema.parse({ code: "abc-2def" }).code).toBe("ABC2DEF");
    expect(joinCodeSchema.safeParse({ code: "ABC" }).success).toBe(false);
  });
});

describe("companionTalkSchema", () => {
  const classroomId = "4b6f2a2e-8c1d-4f8e-9a51-1f0c2b3d4e5f";

  it("parses a text turn; spoken replies are off unless asked for", () => {
    expect(companionTalkSchema.parse({ classroomId, text: " Merhaba " })).toEqual({
      classroomId,
      sessionId: undefined,
      text: "Merhaba",
      speak: false,
      history: [],
    });
    expect(companionTalkSchema.parse({ classroomId, text: "x", speak: "1" }).speak).toBe(true);
  });

  it("treats an empty session id as a new conversation", () => {
    expect(companionTalkSchema.parse({ classroomId, sessionId: "" }).sessionId).toBeUndefined();
    expect(companionTalkSchema.safeParse({ classroomId, sessionId: "abc" }).success).toBe(false);
  });

  it("limits message length and rejects bad ids", () => {
    expect(companionTalkSchema.safeParse({ classroomId, text: "a".repeat(1001) }).success).toBe(false);
    expect(companionTalkSchema.safeParse({ classroomId: "1; drop table", text: "x" }).success).toBe(false);
  });

  it("validates the preview history", () => {
    const history = JSON.stringify([{ role: "user", content: "q" }, { role: "assistant", content: "a" }]);
    expect(companionTalkSchema.parse({ classroomId, history }).history).toHaveLength(2);
    expect(companionTalkSchema.safeParse({ classroomId, history: "{not json" }).success).toBe(false);
    expect(companionTalkSchema.safeParse({ classroomId, history: JSON.stringify([{ role: "system", content: "x" }]) }).success).toBe(false);
  });

  it("has no field for a user id: identity comes from the session", () => {
    const parsed = companionTalkSchema.parse({ classroomId, text: "x", studentId: "someone-else", userId: "x" });
    expect(parsed).not.toHaveProperty("studentId");
    expect(parsed).not.toHaveProperty("userId");
  });
});
