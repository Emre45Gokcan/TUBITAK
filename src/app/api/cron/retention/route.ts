import { createHash, timingSafeEqual } from "node:crypto";
import { runRetentionCleanup } from "@/server/privacy/retention";

const NO_STORE = { "Cache-Control": "no-store" };

function sameSecret(given: string, expected: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * GET /api/cron/retention — runs the retention cleanup now. For a scheduler (e.g. Vercel Cron,
 * which sends `Authorization: Bearer $CRON_SECRET`). Not scheduled by this repository: see
 * DEPLOYMENT.md. The cleanup also runs on its own, at most hourly, from web robot traffic.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ success: false, error: "CRON_SECRET is not configured." }, { status: 503, headers: NO_STORE });
  }
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  if (!sameSecret(token, secret)) {
    return Response.json({ success: false, error: "Unauthorized." }, { status: 401, headers: NO_STORE });
  }
  const result = await runRetentionCleanup();
  return Response.json({ success: true, ...result }, { headers: NO_STORE });
}
