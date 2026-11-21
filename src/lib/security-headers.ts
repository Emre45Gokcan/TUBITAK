/**
 * Conservative security headers for every response (Phase 9A), applied in next.config.ts. No
 * content security policy for scripts (Next's inline scripts would need nonces); framing is
 * refused, MIME sniffing is off, referrers are trimmed, and only the microphone (web robot) may be
 * used by the app itself. Photos use a file input, so the camera permission isn't needed.
 */
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=()" },
];
