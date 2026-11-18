import { and, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { classroom, learningResource } from "@/db/schema";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";
import { requireApiTeacher, requireUuid } from "@/server/resources/api";
import { RESOURCE_CONTENT_TYPES, resourceStorageConfigured, resourceStore } from "@/server/resources/storage";

/**
 * GET /api/ogretmen/siniflar/[id]/kaynaklar/[kaynakId]/dosya — the original file, for the class's
 * own teacher only (never students, never another teacher), always as a download in a sandbox.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/ogretmen/siniflar/[id]/kaynaklar/[kaynakId]/dosya">) {
  await connection();
  try {
    const teacher = await requireApiTeacher(request);
    const { id, kaynakId } = await params;
    const [row] = await db
      .select({ storageKey: learningResource.storageKey, kind: learningResource.kind, version: learningResource.version })
      .from(learningResource)
      .innerJoin(classroom, eq(classroom.id, learningResource.classroomId))
      .where(and(eq(learningResource.id, requireUuid(kaynakId)), eq(classroom.id, requireUuid(id)), eq(classroom.teacherId, teacher.id)));
    if (!row || !resourceStorageConfigured()) throw new RobotApiError(404, "NOT_FOUND", "Kaynak bulunamadı.");
    const bytes = await resourceStore().get(row.storageKey);
    if (!bytes) throw new RobotApiError(404, "NOT_FOUND", "Dosya bulunamadı.");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": RESOURCE_CONTENT_TYPES[row.kind],
        // A generic name: the stored file has none, and nothing typed by a user ends up in headers.
        "Content-Disposition": `attachment; filename="kaynak-${kaynakId.slice(0, 8)}-v${row.version}.${row.kind}"`,
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
