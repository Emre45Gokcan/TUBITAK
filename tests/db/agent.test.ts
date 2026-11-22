// Phase 8A: teacher-supervised agentic assistance. Synthetic students and mock AI only.
import { and, eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import {
  agentDecision,
  assignment,
  auditEvent,
  deletionRequest,
  learningSession,
  usageEvent,
} from "@/db/schema";
import { disableAssignmentAgentAction, setClassroomAgentAction, updateAgentPolicyAction } from "@/server/actions/agent";
import { completeDeletionRequestAction, createDeletionRequestAction, updateClassroomPrivacyAction } from "@/server/actions/privacy";
import { dbAgentDataSource } from "@/server/agent/data-source";
import { runAgent } from "@/server/agent/orchestrator";
import { prepareAgentTurn } from "@/server/agent/run";
import { resolveAssignmentForTalk } from "@/server/assignments/resolve";
import { resolveCompanionAccess } from "@/server/companion/access";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { agentActiveFor, getAssignmentAgent } from "@/server/queries/agent";
import { getTranscript } from "@/server/queries/privacy";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { configure, enableAll, enablePlatform, form, scenario, scripted } from "./agent-helpers";
import { count, daysAgo, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
  for (const key of ["VERCEL", "WEB_ROBOT_ENABLED", "AGENTIC_ENABLED", "TRANSCRIPT_ACCESS_ENABLED"]) delete process.env[key];
});

async function ask(who: CurrentUser, s: { room: { id: string }; task: { id: string } }, text = "Kırılma indisi nasıl hesaplanır, anlamadım.") {
  signInAs(who);
  const reply = vi.spyOn(aiProviders, "generateReply");
  const response = await talk(talkRequest({ text, classroomId: s.room.id, assignmentId: s.task.id }));
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  const input = reply.mock.calls[0]?.[0];
  reply.mockRestore();
  return { body, input };
}

async function scopeFor(who: CurrentUser, s: { room: { id: string }; task: { id: string } }) {
  signInAs(who);
  const access = await resolveCompanionAccess(who, s.room.id, "assignment");
  const assigned = await resolveAssignmentForTalk(access, s.task.id);
  return { access, assigned };
}

describe("switches", () => {
  it("are off by default below the platform; each level and the teacher's explicit configuration are required", async () => {
    const s = await scenario();
    expect(await agentActiveFor(s.room.id, s.task.id)).toBe(false);
    let turn = await ask(s.a, s);
    expect(turn.body.agent).toBeNull();
    expect(await count("agent_decision")).toBe(0);

    await enablePlatform(s.admin);
    expect(await prepareAgentTurn((await scopeFor(s.a, s)).access, (await scopeFor(s.a, s)).assigned)).toBeNull();
    signInAs(s.teacher);
    await setClassroomAgentAction({}, form({ classroomId: s.room.id, enabled: "true" }));
    // The assignment switch alone, without a saved configuration, isn't enough.
    await db.update(assignment).set({ agentEnabled: true }).where(eq(assignment.id, s.task.id));
    expect(await prepareAgentTurn((await scopeFor(s.a, s)).access, (await scopeFor(s.a, s)).assigned)).toBeNull();
    await db.update(assignment).set({ agentEnabled: false }).where(eq(assignment.id, s.task.id));

    // Saved but not switched on: still off.
    expect((await configure(s.teacher, s.task.id, { enabled: false })).success).toBeTruthy();
    turn = await ask(s.a, s);
    expect(await count("agent_decision")).toBe(0);
    expect((await configure(s.teacher, s.task.id)).success).toBeTruthy();
    expect(await agentActiveFor(s.room.id, s.task.id)).toBe(true);
    // Only the class's own teacher; only admins for the platform.
    signInAs(s.otherTeacher);
    expect((await setClassroomAgentAction({}, form({ classroomId: s.room.id, enabled: "false" }))).error).toBeTruthy();
    expect((await configure(s.otherTeacher, s.task.id)).error).toBe("Ödev bulunamadı.");
    await expect(getAssignmentAgent(s.room.id, s.task.id)).rejects.toThrow();
    signInAs(s.teacher);
    await expect(updateAgentPolicyAction({}, form({ enabled: "on", studentRunsPerDay: "1", classRunsPerDay: "1" }))).rejects.toThrow(/REDIRECT/);
    // The deployment variable can force it off; the admin can't switch it back on then.
    process.env.AGENTIC_ENABLED = "0";
    expect((await enablePlatform(s.admin)).error).toMatch(/AGENTIC_ENABLED/);
  });

  it("refuse a strategy the assignment's answer policy rules out", async () => {
    const s = await scenario();
    await db.update(assignment).set({ policy: { hintLimit: null, answerPolicy: "hints_only", responseLength: null } }).where(eq(assignment.id, s.task.id));
    const result = await configure(s.teacher, s.task.id, { strategies: ["worked_example", "socratic"] });
    expect(result.error).toMatch(/Benzer çözümlü örnek/);
  });
});

describe("student turns", () => {
  it("use only this student's results and the assignment's sources; the decision is recorded with codes only", async () => {
    const s = await scenario();
    await enableAll(s);
    const { body, input } = await ask(s.a, s);
    expect(body.agent).toBeNull(); // students never get the decision (it can mention result ranges)
    expect(input!.personality).toContain("Uyarlama (öğretmenin denetimindeki ajanın");
    expect(input!.personality).toContain("Önkoşul kavram tekrarı");
    expect(input!.personality).toContain("sonuç aralığı %0-39");
    expect(input!.personality).not.toContain("%80-100"); // B's result
    expect(input!.personality).not.toContain("A sınavı"); // titles never reach the model
    expect(input!.sources).toHaveLength(1);

    const [decision] = await db.select().from(agentDecision);
    expect(decision).toMatchObject({ studentId: s.a.id, assignmentId: s.task.id, outcome: "adapted", strategy: "concept_review", planner: "mock" });
    // Phase 8B: the first turn of a session also checks the teacher's quizzes once (for the plan).
    expect(decision.steps.map((x) => [x.tool, x.status])).toEqual([
      ["resources_search", "ok"],
      ["performance_summary", "ok"],
      ["quizzes_available", "ok"],
      ["strategy_select", "ok"],
    ]);
    expect(JSON.stringify(decision)).not.toContain("anlamadım"); // no student text
    // The permanent audit log holds settings changes only (no decisions, ranges or explanations).
    expect(JSON.stringify(await db.select().from(auditEvent))).not.toMatch(/Seçilen strateji|%0-39|Uyarlama/);
    // B's turn sees B's own result only.
    const other = await ask(s.b, s);
    expect(other.input!.personality).toContain("%80-100");
    expect(other.input!.personality).not.toContain("%0-39");
  });

  it("tools re-check permissions on the server: a compromised planner gets nothing it isn't allowed", async () => {
    const s = await scenario();
    await enableAll(s);
    await configure(s.teacher, s.task.id, { tools: ["resources_search"] });
    const { access, assigned } = await scopeFor(s.a, s);
    const scope = { purpose: "student" as const, userId: s.a.id, userRole: "student" as const, classroomId: s.room.id, assignmentId: s.task.id };
    const result = await runAgent({
      scope,
      text: "x",
      history: [],
      source: dbAgentDataSource,
      planner: scripted([
        { type: "tool", name: "performance_summary", input: { reason: "adjust_level" } }, // not allowlisted now
        { type: "tool", name: "resources_search", input: { query: "kırılma", reason: "topic_question", studentId: s.b.id } }, // identity param
        { type: "decide", strategy: "socratic" },
      ]),
    });
    expect(result.decision.steps.map((x) => x.status)).toEqual(["denied", "invalid"]);
    expect(result.decision.fallbackReason).toBe("tool_errors");
    expect(access.purpose).toBe("student");
    expect(assigned.id).toBe(s.task.id);

    // The data methods refuse on their own too: a tool the teacher didn't allow, another class's
    // assignment, a student who isn't enrolled, a teacher posing as a student.
    await expect(dbAgentDataSource.performanceSummary(scope)).rejects.toThrow(/not permitted/);
    await expect(dbAgentDataSource.searchResources({ ...scope, classroomId: s.otherRoom.id }, "kırılma", [])).rejects.toThrow();
    await expect(dbAgentDataSource.searchResources({ ...scope, userId: s.outsider.id }, "kırılma", [])).rejects.toThrow();
    expect(await dbAgentDataSource.authorize({ ...scope, userId: s.teacher.id }, "resources_search")).toBe("disabled");
    expect(await dbAgentDataSource.context({ ...scope, userId: s.outsider.id })).toBe("disabled");
    // Allowed again: A's summary holds A's results only.
    await configure(s.teacher, s.task.id);
    expect((await dbAgentDataSource.performanceSummary(scope)).map((r) => r.range)).toEqual(["%0-39"]);
  });

  it("stop at once when the teacher switches the agent off, also in the middle of a decision", async () => {
    const s = await scenario();
    await enableAll(s);
    const scope = { purpose: "student" as const, userId: s.a.id, userRole: "student" as const, classroomId: s.room.id, assignmentId: s.task.id };
    const result = await runAgent({
      scope,
      text: "Kırılma indisi",
      history: [],
      source: dbAgentDataSource,
      planner: scripted([
        { type: "tool", name: "resources_search", input: { query: "kırılma indisi", reason: "topic_question" } },
        async () => {
          // The teacher presses "Ajanı hemen kapat" while the agent is deciding.
          signInAs(s.teacher);
          await disableAssignmentAgentAction({}, form({ assignmentId: s.task.id }));
          return { type: "tool", name: "strategy_select", input: { reason: "choose_strategy" } };
        },
      ]),
    });
    expect(result.decision).toMatchObject({ outcome: "fallback", fallbackReason: "disabled" });
    expect(result.decision.steps.map((x) => x.status)).toEqual(["ok", "denied"]);
    // The next turn is the plain fixed-persona one, with no decision record.
    const turn = await ask(s.a, s);
    expect(turn.input!.personality).not.toContain("Uyarlama");
    expect(await count("agent_decision")).toBe(0);
    const [audit] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assignment.agent_disabled"));
    expect(audit.details).toEqual({ classroomId: s.room.id });
    // The class switch works the same way.
    await configure(s.teacher, s.task.id);
    signInAs(s.teacher);
    await setClassroomAgentAction({}, form({ classroomId: s.room.id, enabled: "false" }));
    expect((await ask(s.a, s)).input!.personality).not.toContain("Uyarlama");
  });

  it("fall back to the fixed persona when the daily budget is used up (no planner call)", async () => {
    const s = await scenario();
    await enableAll(s);
    await enablePlatform(s.admin, { studentRunsPerDay: "1" });
    await ask(s.a, s);
    const second = await ask(s.a, s);
    expect(second.input!.personality).not.toContain("Uyarlama");
    expect(second.input!.personality).toContain("Öğretmen onaylı öğrenme bağlamı"); // the usual personalization (fallback = baseline)
    const decisions = await db.select().from(agentDecision).orderBy(agentDecision.createdAt);
    expect(decisions.map((d) => [d.outcome, d.fallbackReason])).toEqual([
      ["adapted", null],
      ["fallback", "budget"],
    ]);
    expect(decisions[1].explanation).toMatch(/günlük ajan bütçesi doldu/);
    expect(await db.select({ purpose: usageEvent.purpose }).from(usageEvent).where(eq(usageEvent.purpose, "agent"))).toHaveLength(1);
  });

  it("time out and fall back with a slow planner", async () => {
    const s = await scenario();
    await enableAll(s);
    const scope = { purpose: "student" as const, userId: s.a.id, userRole: "student" as const, classroomId: s.room.id, assignmentId: s.task.id };
    const result = await runAgent({ scope, text: "x", history: [], source: dbAgentDataSource, planner: scripted([() => new Promise(() => {})]), limits: { timeoutMs: 200 } });
    expect(result.decision.fallbackReason).toBe("timeout");
  });

  it("never write: no grades, quiz submissions, publications or profile changes", async () => {
    const s = await scenario();
    await enableAll(s);
    const before = await db.select().from(assignment).where(eq(assignment.id, s.task.id));
    for (let i = 0; i < 3; i++) await ask(s.a, s, "Kendimi denemek istiyorum, kırılma testi var mı?");
    expect(await count("assessment_record")).toBe(2);
    expect(await count("quiz_attempt")).toBe(0);
    const [after] = await db.select().from(assignment).where(eq(assignment.id, s.task.id));
    expect(after).toMatchObject({ publishedAt: before[0].publishedAt, revision: before[0].revision, agentConfig: before[0].agentConfig });
  });
});

describe("previews and records", () => {
  it("teacher previews run the agent and show the explanation, but store no student records", async () => {
    const s = await scenario();
    await enableAll(s);
    const { body } = await ask(s.teacher, s);
    expect(body.preview).toBe(true);
    expect(body.agent).toMatchObject({ outcome: "adapted" });
    expect(body.agent.explanation).toMatch(/^Seçilen strateji/);
    // No student results in a preview: the summary tool isn't even offered (students only).
    expect(body.agent.explanation).toContain("Öğretmen kaynaklarında arama");
    expect(body.agent.explanation).not.toMatch(/sonuç özeti|reddedildi/);
    expect(await count("learning_session")).toBe(0);
    expect(await count("agent_decision")).toBe(0);
  });

  it("decisions follow conversation retention and deletion requests; the transcript explains them", async () => {
    const s = await scenario();
    await enableAll(s);
    await ask(s.a, s);
    process.env.TRANSCRIPT_ACCESS_ENABLED = "1";
    signInAs(s.admin);
    expect(
      (await updateClassroomPrivacyAction(s.room.id, {}, form({ retentionDays: "", assessmentRetentionDays: "", transcriptAccess: "on", transcriptAccessBasis: "Sentetik test dayanağı (yalnızca deneme)." }))).error,
    ).toBeUndefined();
    signInAs(s.teacher);
    const [session] = await db.select({ id: learningSession.id }).from(learningSession);
    const transcript = await getTranscript(s.room.id, session.id);
    expect(transcript.allowed && transcript.messages.find((m) => m.agentExplanation)?.agentExplanation).toMatch(/Seçilen strateji/);
    const teacherView = await getAssignmentAgent(s.room.id, s.task.id);
    expect(teacherView.decisions[0].explanation).toMatch(/Seçilen strateji/);

    signInAs(s.a);
    await createDeletionRequestAction({}, form({ scope: s.room.id }));
    const [request] = await db.select().from(deletionRequest);
    signInAs(s.admin);
    await completeDeletionRequestAction({}, form({ requestId: request.id }));
    expect(await count("agent_decision")).toBe(0);

    await ask(s.b, s);
    expect(await count("agent_decision")).toBe(1);
    await db.update(learningSession).set({ lastMessageAt: daysAgo(400) });
    await runRetentionCleanup();
    expect(await count("agent_decision")).toBe(0);
    // A decision row can't be edited.
    await ask(s.b, s);
    await expect(db.execute(sql`update agent_decision set strategy = 'worked_example'`)).rejects.toThrow();
    const [row] = await db.select().from(agentDecision).where(and(eq(agentDecision.studentId, s.b.id)));
    expect(row.strategy).not.toBe("worked_example");
  });
});
