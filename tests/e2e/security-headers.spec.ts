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

// Phase 9B: signed-out visitors are sent to sign-in before any protected page renders.
test("oturum açmamış ziyaretçi korumalı sayfalardan giriş sayfasına yönlendirilir", async ({ request }) => {
  for (const path of ["/panel", "/admin", "/ogretmen", "/ogrenci", "/arastirma"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(307);
    expect(response.headers().location, path).toMatch(/\/giris$/);
  }
});
