import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { companionAudio } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import { requireApiUser } from "@/server/companion/api";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";

/**
 * GET /api/companion/audio/[id] — a spoken reply from /api/companion/talk.
 * Only the user who asked can play it, and only until it expires (10 minutes). Anyone else gets 404.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/companion/audio/[id]">) {
  try {
    const user = await requireApiUser(request);
    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) throw new RobotApiError(404, "NOT_FOUND", "Ses bulunamadı.");

    const [audio] = await db
      .select({ data: companionAudio.data, contentType: companionAudio.contentType })
      .from(companionAudio)
      .where(
        and(eq(companionAudio.id, id), eq(companionAudio.ownerId, user.id), gt(companionAudio.expiresAt, sql`now()`)),
      );
    if (!audio) throw new RobotApiError(404, "NOT_FOUND", "Ses bulunamadı veya süresi doldu.");

    return new Response(new Uint8Array(audio.data), {
      headers: {
        "Content-Type": audio.contentType,
        "Content-Length": String(audio.data.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
