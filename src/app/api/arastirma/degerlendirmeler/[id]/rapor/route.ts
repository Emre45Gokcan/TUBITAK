import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { evaluationRun, researchAccess } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import { recordAudit } from "@/server/audit";
import { assertSameOrigin } from "@/server/companion/api";
import { RobotApiError, robotErrorResponse } from "@/server/robot/api";
import { getCurrentUser } from "@/server/session";

/**
 * GET /api/arastirma/degerlendirmeler/[id]/rapor?format=md|json — a stored synthetic evaluation
 * report, for admin or researcher accounts with an explicit research-access grant. Each download
 * is audited (ids and the format only).
 */
export async function GET(request: Request, { params }: RouteContext<"/api/arastirma/degerlendirmeler/[id]/rapor">) {
  await connection();
  try {
    assertSameOrigin(request);
    const viewer = await getCurrentUser();
    if (!viewer) throw new RobotApiError(401, "UNAUTHORIZED", "Oturumunuz kapanmış. Lütfen yeniden giriş yapın.");
    const [grant] =
      viewer.status === "active" && (viewer.role === "admin" || viewer.role === "researcher")
        ? await db.select({ userId: researchAccess.userId }).from(researchAccess).where(eq(researchAccess.userId, viewer.id))
        : [];
    if (!grant) throw new RobotApiError(403, "FORBIDDEN", "Değerlendirme raporlarına erişiminiz yok.");
    const { id } = await params;
    if (!uuidSchema.safeParse(id).success) throw new RobotApiError(404, "NOT_FOUND", "Rapor bulunamadı.");
    const [run] = await db
      .select({ id: evaluationRun.id, experimentId: evaluationRun.experimentId, seed: evaluationRun.seed, report: evaluationRun.report, markdown: evaluationRun.reportMarkdown })
      .from(evaluationRun)
      .where(eq(evaluationRun.id, id));
    if (!run) throw new RobotApiError(404, "NOT_FOUND", "Rapor bulunamadı.");
    const format = new URL(request.url).searchParams.get("format") === "md" ? "md" : "json";
    await recordAudit(db, { actorId: viewer.id, action: "evaluation_run.download", targetType: "evaluation_run", targetId: run.id, details: { format } });
    const name = `degerlendirme-${run.experimentId}-tohum-${run.seed}.${format}`;
    return new Response(format === "md" ? run.markdown : `${JSON.stringify(run.report, null, 2)}\n`, {
      headers: {
        "Content-Type": format === "md" ? "text/markdown; charset=utf-8" : "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return robotErrorResponse(error);
  }
}
