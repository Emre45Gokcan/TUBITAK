import { describe, expect, it } from "vitest";
import { resolveEmailFrom, resolveEmailTransport } from "./email-config";

describe("resolveEmailTransport", () => {
  it("falls back to the console when nothing is configured", () => {
    expect(resolveEmailTransport({})).toEqual({ kind: "console" });
    expect(resolveEmailTransport({ SMTP_USER: "a@gmail.com" })).toEqual({ kind: "console" });
    expect(resolveEmailTransport({ SMTP_USER: "a@gmail.com", SMTP_PASSWORD: "  " })).toEqual({ kind: "console" });
  });

  it("prefers Resend when its key is set", () => {
    expect(resolveEmailTransport({ RESEND_API_KEY: "re_x", SMTP_USER: "a@gmail.com", SMTP_PASSWORD: "p" })).toEqual({
      kind: "resend",
      apiKey: "re_x",
    });
  });

  it("defaults SMTP to Gmail over TLS and strips the spaces Google shows in app passwords", () => {
    expect(resolveEmailTransport({ SMTP_USER: "a@gmail.com", SMTP_PASSWORD: "abcd efgh ijkl mnop" })).toEqual({
      kind: "smtp",
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user: "a@gmail.com",
      pass: "abcdefghijklmnop",
    });
  });

  it("uses STARTTLS on other ports and keeps other hosts' passwords as they are", () => {
    expect(
      resolveEmailTransport({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASSWORD: "p w" }),
    ).toEqual({ kind: "smtp", host: "smtp.example.com", port: 587, secure: false, user: "u", pass: "p w" });
  });

  it("rejects an invalid port", () => {
    expect(() => resolveEmailTransport({ SMTP_USER: "u", SMTP_PASSWORD: "p", SMTP_PORT: "abc" })).toThrow(/SMTP_PORT/);
  });
});

describe("resolveEmailFrom", () => {
  const smtp = resolveEmailTransport({ SMTP_USER: "platform@gmail.com", SMTP_PASSWORD: "p" });

  it("uses EMAIL_FROM when set", () => {
    expect(resolveEmailFrom({ EMAIL_FROM: "X <x@okul.k12.tr>" }, smtp, "Sınıf Platformu")).toBe("X <x@okul.k12.tr>");
  });

  it("sends as the SMTP account by default", () => {
    expect(resolveEmailFrom({}, smtp, "Sınıf Platformu")).toBe("Sınıf Platformu <platform@gmail.com>");
  });

  it("keeps Resend's onboarding sender as the Resend default", () => {
    expect(resolveEmailFrom({}, { kind: "resend", apiKey: "k" }, "Sınıf Platformu")).toBe("Sınıf Platformu <onboarding@resend.dev>");
  });
});
