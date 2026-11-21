import "server-only";
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { evaluationRun, researchAccess, user } from "@/db/schema";
import { uuidSchema } from "@/lib/validation";
import type { EvaluationReport } from "@/server/evaluation/evaluate";
import { EXPERIMENTS } from "@/server/evaluation/experiments";
import { researchViewer } from "@/server/research/access";
import { requireRole } from "@/server/session";

/** Admin: who has dashboard access (and on what basis), and which accounts could get it. */
export async function getResearchAccessAdministration() {
  const admin = await requireRole("admin");
  const grants = await db
    .select({ userId: researchAccess.userId, name: user.name, role: user.role, basis: researchAccess.basis, createdAt: researchAccess.createdAt })
    .from(researchAccess)
    .innerJoin(user, eq(user.id, researchAccess.userId))
    .orderBy(asc(user.name));
  const granted = grants.map((g) => g.userId);
  const eligible = await db
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(and(inArray(user.role, ["admin", "researcher"]), eq(user.status, "active"), granted.length ? notInArray(user.id, granted) : undefined))
    .orderBy(asc(user.name));
  return { grants, eligible, selfGranted: granted.includes(admin.id) };
}

/** The dashboard: presets and stored runs (summaries only). */
export async function getEvaluationDashboard() {
  const { user: viewer, granted } = await researchViewer();
  if (!granted) return { granted: false as const, viewer };
  const runs = await db
    .select({
      id: evaluationRun.id,
      experimentId: evaluationRun.experimentId,
      title: evaluationRun.title,
      seed: evaluationRun.seed,
      repetitions: evaluationRun.repetitions,
      configHash: evaluationRun.configHash,
      scenarioSetVersion: evaluationRun.scenarioSetVersion,
      createdAt: evaluationRun.createdAt,
      createdBy: user.name,
    })
    .from(evaluationRun)
    .leftJoin(user, eq(user.id, evaluationRun.createdById))
    .orderBy(desc(evaluationRun.createdAt))
    .limit(50);
  return { granted: true as const, viewer, runs, experiments: EXPERIMENTS };
}

/** One stored run with its full report. */
export async function getEvaluationRun(runId: string) {
  const { granted } = await researchViewer();
  if (!granted) return { granted: false as const };
  if (!uuidSchema.safeParse(runId).success) notFound();
  const [run] = await db.select().from(evaluationRun).where(eq(evaluationRun.id, runId));
  if (!run) notFound();
  return { granted: true as const, run: { ...run, report: run.report as EvaluationReport } };
}
