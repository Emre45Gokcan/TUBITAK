import { and, asc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { classroom, enrollment, user } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { ASSESSMENT_COLUMNS } from "@/lib/assessment";
import { uuidSchema } from "@/lib/validation";
import { assessmentsEnabled } from "@/server/assessments/config";
import { writeCsv, writeXlsx } from "@/server/assessments/spreadsheet";
import { assertSameOrigin } from "@/server/companion/api";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";
import { getCurrentUser } from "@/server/session";

/**
 * GET /api/ogretmen/siniflar/[id]/olcme/sablon?format=xlsx|csv — the import template for one of
 * the signed-in teacher's own classes: the header row and one row per enrolled student with their
 * platform id (the only matching key) and name (a cross-check the importer never matches on).
 */
export async function GET(request: Request, { params }: RouteContext<"/api/ogretmen/siniflar/[id]/olcme/sablon">) {
  await connection();
  try {
    assertSameOrigin(request);
    const teacher = await getCurrentUser();
    if (!teacher) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
    if (teacher.role !== "teacher" || teacher.status !== "active" || !(await assessmentsEnabled())) {
      throw new RobotApiError(404, "NOT_FOUND", "Sınıf bulunamadı.");
    }
    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) throw new RobotApiError(404, "NOT_FOUND", "Sınıf bulunamadı.");
    const [room] = await db
      .select({ id: classroom.id })
      .from(classroom)
      .where(and(eq(classroom.id, id), eq(classroom.teacherId, teacher.id)));
    if (!room) throw new RobotApiError(404, "NOT_FOUND", "Sınıf bulunamadı.");

    const students = await db
      .select({ id: user.id, name: user.name })
      .from(enrollment)
      .innerJoin(user, eq(user.id, enrollment.studentId))
      .where(eq(enrollment.classroomId, room.id))
      .orderBy(asc(user.name));
    const rows: string[][] = [
      [...ASSESSMENT_COLUMNS],
      ...students.map((s) => [s.id, s.name, "", "", "", "", "", ""]),
    ];
    const csv = new URL(request.url).searchParams.get("format") === "csv";
    const name = `olcme-sablonu-${istanbulDate(new Date())}.${csv ? "csv" : "xlsx"}`;
    const body = csv ? writeCsv(rows) : writeXlsx("Sonuçlar", rows, [36, 28, 28, 14, 24, 8, 10, 14]);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": csv
          ? "text/csv; charset=utf-8"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
