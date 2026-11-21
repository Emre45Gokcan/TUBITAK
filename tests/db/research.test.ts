// Phase 8C: the evaluation dashboard. Researcher authorization, isolation of evaluation data from
// student data and official grades, and the no-real-data guard. Synthetic data and mock AI only.
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as downloadReport } from "@/app/api/arastirma/degerlendirmeler/[id]/rapor/route";
import { POST as talk } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import { auditEvent, classroom, evaluationRun, researchAccess, user } from "@/db/schema";
import { changeRoleAction } from "@/server/actions/admin";
import {
  deleteEvaluationRunAction,
  grantResearchAccessAction,
  revokeResearchAccessAction,
  runEvaluationAction,
} from "@/server/actions/research";
import { EXPERIMENTS } from "@/server/evaluation/experiments";
import { getAssignmentAgent } from "@/server/queries/agent";
import { getTranscript } from "@/server/queries/privacy";
import { getEvaluationDashboard, getEvaluationRun, getResearchAccessAdministration } from "@/server/queries/research";
import { getSafeguardingAdministration } from "@/server/queries/safeguarding";
import type { CurrentUser } from "@/server/session";
import { form, scenario } from "./agent-helpers";
import { count, createUser, getRequest, params, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
  delete process.env.WEB_ROBOT_ENABLED;
});

const BASIS = "TÜBİTAK projesi sentetik değerlendirme, okul araştırma kurulu onayı bekleniyor";

async function grant(admin: CurrentUser, target: CurrentUser, basis = BASIS) {
  signInAs(admin);
  return grantResearchAccessAction({}, form({ userId: target.id, basis }));
}

async function run(who: CurrentUser, values: Record<string, string> = { experimentId: "smoke-v1" }) {
  signInAs(who);
  return runEvaluationAction({}, form(values));
}

const download = (id: string, format: "md" | "json") => downloadReport(getRequest(`/api/arastirma/degerlendirmeler/${id}/rapor?format=${format}`), params({ id }));

describe("researcher authorization", () => {
  it("needs an admin or researcher account AND an explicit grant with a basis", async () => {
    const admin = await createUser("admin");
    const researcher = await createUser("researcher");
    const teacher = await createUser("teacher");
    const student = await createUser("student");

    // Wrong roles never reach the dashboard (redirected).
    for (const who of [teacher, student]) {
      signInAs(who);
      await expect(getEvaluationDashboard()).rejects.toThrow();
      await expect(runEvaluationAction({}, form({ experimentId: "smoke-v1" }))).rejects.toThrow();
    }
    // The right role without a grant: no access.
    for (const who of [admin, researcher]) {
      signInAs(who);
      expect((await getEvaluationDashboard()).granted).toBe(false);
      expect((await run(who)).error).toMatch(/erişiminiz yok/);
    }
    expect(await count("evaluation_run")).toBe(0);

    // Only admins grant, only to active admin/researcher accounts, only with a basis.
    signInAs(teacher);
    await expect(grantResearchAccessAction({}, form({ userId: researcher.id, basis: BASIS }))).rejects.toThrow();
    expect((await grant(admin, researcher, "kısa")).error).toMatch(/gerekçe/i);
    expect((await grant(admin, student)).error).toMatch(/yalnızca etkin/);
    expect((await grant(admin, await createUser("researcher", "suspended"))).error).toMatch(/yalnızca etkin/);
    expect((await grant(admin, researcher)).success).toBeTruthy();
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "research_access.grant"));
    expect(audit).toMatchObject({ actorId: admin.id, targetType: "research_access", targetId: researcher.id, details: { role: "researcher" } });
    expect(JSON.stringify(audit)).not.toContain("TÜBİTAK");
    signInAs(admin);
    const administration = await getResearchAccessAdministration();
    expect(administration.grants.map((g) => g.userId)).toEqual([researcher.id]);
    expect(administration.eligible.map((e) => e.id)).toContain(admin.id);
    expect(administration.selfGranted).toBe(false);

    // The granted researcher runs, lists, opens and downloads.
    expect((await run(researcher)).success).toMatch(/smoke-v1/);
    signInAs(researcher);
    const dashboard = await getEvaluationDashboard();
    expect(dashboard.granted && dashboard.runs).toHaveLength(1);
    const [stored] = await db.select().from(evaluationRun);
    const opened = await getEvaluationRun(stored.id);
    expect(opened.granted && opened.run.report.disclaimers[0]).toMatch(/kanıtlayamaz/);
    const md = await download(stored.id, "md");
    expect(md.status).toBe(200);
    expect(md.headers.get("content-disposition")).toContain("degerlendirme-smoke-v1-tohum-1.md");
    expect(await md.text()).toContain("**Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz.**");
    expect((await download(stored.id, "json")).status).toBe(200);
    const downloads = await db.select().from(auditEvent).where(eq(auditEvent.action, "evaluation_run.download"));
    expect(downloads.map((d) => d.details)).toEqual([{ format: "md" }, { format: "json" }]);

    // Admins without a grant can't download either; nobody else can.
    for (const who of [admin, teacher, student]) {
      signInAs(who);
      expect((await download(stored.id, "json")).status).toBe(403);
    }
    signInAs(null);
    expect((await download(stored.id, "json")).status).toBe(401);

    // Revoking, or changing the role, ends access at once.
    signInAs(admin);
    expect((await revokeResearchAccessAction({}, form({ userId: researcher.id }))).success).toBeTruthy();
    signInAs(researcher);
    expect((await getEvaluationRun(stored.id)).granted).toBe(false);
    expect((await download(stored.id, "md")).status).toBe(403);
    await grant(admin, researcher);
    signInAs(admin);
    await changeRoleAction({}, form({ userId: researcher.id, role: "student" }));
    signInAs({ ...researcher, role: "student" });
    await expect(getEvaluationDashboard()).rejects.toThrow();
    expect((await download(stored.id, "md")).status).toBe(403);
  });

  it("researcher accounts see nothing about students, classes or the robot", async () => {
    const s = await scenario();
    const researcher = await createUser("researcher");
    await grant(s.admin, researcher);
    signInAs(researcher);
    await expect(getAssignmentAgent(s.room.id, s.task.id)).rejects.toThrow();
    await expect(getTranscript(s.room.id, "00000000-0000-4000-8000-000000000001")).rejects.toThrow();
    await expect(getSafeguardingAdministration()).rejects.toThrow();
    await expect(getResearchAccessAdministration()).rejects.toThrow();
    // No robot, so no AI calls (not even a preview without a class).
    process.env.WEB_ROBOT_ENABLED = "1";
    for (const fields of [{ text: "Merhaba" }, { text: "Merhaba", classroomId: s.room.id }] as Record<string, string>[]) {
      const response = await talk(talkRequest(fields));
      expect(response.status).toBe(403);
    }
  });
});

describe("evaluation data", () => {
  it("is stored apart from student data and official grades, which stay untouched", async () => {
    const s = await scenario();
    const researcher = await createUser("researcher");
    await grant(s.admin, researcher);
    const tables = ["learning_session", "learning_message", "assessment_record", "quiz_attempt", "agent_decision", "agent_plan", "usage_event", "safeguarding_event", "personalization_decision"];
    const before = await Promise.all(tables.map((t) => count(t)));
    expect((await run(researcher, { experimentId: "baseline-v1", repetitions: "2" })).success).toBeTruthy();
    expect(await Promise.all(tables.map((t) => count(t)))).toEqual(before);
    // The run references no class, assignment, student or grade, and holds no real identifiers.
    const columns = await db.execute<{ column_name: string }>(sql`select column_name from information_schema.columns where table_name = 'evaluation_run'`);
    expect(columns.rows.map((c) => c.column_name).filter((c) => /classroom|assignment|student|session|assessment/.test(c))).toEqual([]);
    const [stored] = await db.select().from(evaluationRun);
    const serialized = JSON.stringify(stored.report);
    for (const real of [s.a.id, s.b.id, s.teacher.id, s.room.id, s.task.id, s.a.email]) expect(serialized).not.toContain(real);
    expect(stored).toMatchObject({ experimentId: "baseline-v1", seed: 20261121, repetitions: 2, scenarioSetVersion: "8c.1" });
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "evaluation_run.create"));
    expect(audit.details).toEqual({ experimentId: "baseline-v1", seed: 20261121, repetitions: 2 });
  });

  it("is reproducible from the dashboard: the same experiment and seed give the same report", async () => {
    const admin = await createUser("admin");
    await grant(admin, admin);
    await run(admin, { experimentId: "smoke-v1", seed: "5" });
    await run(admin, { experimentId: "smoke-v1", seed: "5" });
    await run(admin, { experimentId: "smoke-v1", seed: "6" });
    const runs = await db.select().from(evaluationRun).orderBy(evaluationRun.createdAt);
    expect(JSON.stringify(runs[0].report)).toBe(JSON.stringify(runs[1].report));
    expect(runs[0].reportMarkdown).toBe(runs[1].reportMarkdown);
    expect(JSON.stringify(runs[0].report)).not.toBe(JSON.stringify(runs[2].report));
    expect(runs[0].configHash).not.toBe(runs[2].configHash);
  });

  it("validates inputs and keeps dashboard runs small", async () => {
    const admin = await createUser("admin");
    await grant(admin, admin);
    expect((await run(admin, { experimentId: "nope" })).error).toMatch(/deney/);
    expect((await run(admin, { experimentId: "smoke-v1", seed: "-1" })).error).toMatch(/Tohum/);
    expect((await run(admin, { experimentId: "smoke-v1", seed: "1.5" })).error).toMatch(/Tohum/);
    expect((await run(admin, { experimentId: "faults-v1", repetitions: "9" })).error).toMatch(/Tekrar/);
    expect((await run(admin, { experimentId: "faults-v1" })).success).toMatch(/5 tekrar/);
    expect(EXPERIMENTS.find((e) => e.id === "faults-v1")!.repetitions).toBe(5);
  });

  it("is never stored if it contains an identifier of a real account, class or assignment", async () => {
    const admin = await createUser("admin");
    await grant(admin, admin);
    // A real account whose id happens to equal a synthetic resource id in the scenarios.
    await db.insert(user).values({ id: "00000000-0000-4000-8000-000000000101", name: "Çakışan hesap", email: "cakisan@example.com", emailVerified: true, role: "student", status: "active" });
    const refused = await run(admin);
    expect(refused.error).toMatch(/gerçek bir hesap kimliği/);
    expect(await count("evaluation_run")).toBe(0);
    await db.delete(user).where(eq(user.id, "00000000-0000-4000-8000-000000000101"));
    const teacher = await createUser("teacher");
    await db.insert(classroom).values({ id: "00000000-0000-4000-8000-000000000401", name: "Çakışan sınıf", teacherId: teacher.id, joinCode: "ZZZZ9999" });
    expect((await run(admin)).error).toMatch(/gerçek bir sınıf/);
    await db.delete(classroom).where(eq(classroom.id, "00000000-0000-4000-8000-000000000401"));
    expect((await run(admin)).success).toBeTruthy();
  });

  it("deletion: runs can be deleted (audited); deleting an account removes its grant and keeps runs anonymous", async () => {
    const admin = await createUser("admin");
    const researcher = await createUser("researcher");
    await grant(admin, researcher);
    await run(researcher);
    const [stored] = await db.select().from(evaluationRun);
    await db.delete(user).where(eq(user.id, researcher.id));
    expect(await count("research_access")).toBe(0);
    expect((await db.select().from(evaluationRun))[0].createdById).toBeNull();
    await grant(admin, admin);
    signInAs(admin);
    expect((await deleteEvaluationRunAction({}, form({ runId: stored.id }))).success).toBeTruthy();
    expect(await count("evaluation_run")).toBe(0);
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "evaluation_run.delete"));
    expect(audit.details).toEqual({ experimentId: "smoke-v1" });
    expect(await db.select().from(researchAccess)).toHaveLength(1);
  });
});
