import { expect, test } from "@playwright/test";

// Phase 9A: every response carries the conservative security headers (next.config.ts).
test("sayfalar ve API yanıtları güvenlik başlıklarını taşır", async ({ request }) => {
  for (const path of ["/giris", "/api/companion/talk"]) {
    const response = path.startsWith("/api") ? await request.post(path) : await request.get(path);
    const headers = response.headers();
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["content-security-policy"], path).toBe("frame-ancestors 'none'");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"], path).toContain("microphone=(self)");
  }
});
