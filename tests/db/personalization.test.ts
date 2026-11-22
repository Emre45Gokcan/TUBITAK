import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import { assessmentRecord, assignment, auditEvent, classroom, learningMessage, learningSession, personalizationDecision } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { assessmentKey } from "@/lib/assessment";
import { setPersonalizationAction } from "@/server/actions/assessments";
import { updateClassroomPrivacyAction } from "@/server/actions/privacy";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { getPersonalizationPreview } from "@/server/queries/assessments";
import { getStudentAssignment } from "@/server/queries/assignments";
import { getTranscript } from "@/server/queries/privacy";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createPublishedPersona, createUser, daysAgo, enroll, setPlatformFeature, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
  for (const key of ["VERCEL", "WEB_ROBOT_ENABLED", "ASSESSMENTS_ENABLED", "PERSONALIZATION_ENABLED"]) delete process.env[key];
});

const day = (n: number) => istanbulDate(new Date(Date.now() - n * 86_400_000));
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

async function addRecord(roomId: string, student: CurrentUser, values: { subject?: string; topic: string; title: string; score: number; date: string }) {
  const subject = values.subject ?? "matematik";
  const [row] = await db
    .insert(assessmentRecord)
    .values({
      classroomId: roomId,
      studentId: student.id,
      title: values.title,
      subject,
      topic: values.topic,
      score: values.score,
      maxScore: 100,
      assessmentDate: values.date,
      key: assessmentKey({ subject, topic: values.topic, title: values.title, date: values.date }),
    })
    .returning({ id: assessmentRecord.id });
  return row.id;
}

async function addAssignment(roomId: string, teacher: CurrentUser, versionId: string, values: { topic?: string; personalization?: "off" | "topic" } = {}) {
  const [row] = await db
    .insert(assignment)
    .values({
      classroomId: roomId,
      createdById: teacher.id,
      title: "Sentetik ödev: eğim",
      instructions: "Grafikteki doğrunun eğimini bul.",
      subject: "matematik",
      topic: values.topic ?? "Eğim",
      gradeLevel: 10,
      learningObjective: "Eğimi grafikten bulabilir.",
      personaVersionId: versionId,
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      personalization: values.personalization ?? "topic",
      publishedAt: new Date(),
    })
    .returning();
  return row;
}

/** Class with personalization on, one opted-in assignment, results for two students. */
async function scenario() {
  const teacher = await createUser("teacher");
  const otherTeacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher, { aiEnabled: true });
  await db.update(classroom).set({ personalizationEnabled: true }).where(eq(classroom.id, room.id));
  const a = await createUser("student");
  const b = await createUser("student");
  await enroll(room.id, a);
  await enroll(room.id, b);
  const { versionIds } = await createPublishedPersona(teacher);
  const task = await addAssignment(room.id, teacher, versionIds[0]);
  const records = {
    older: await addRecord(room.id, a, { topic: "Eğim", title: "1. Quiz", score: 35, date: day(20) }),
    newer: await addRecord(room.id, a, { topic: "eğim", title: "2. Quiz", score: 45.5, date: day(10) }),
    otherTopic: await addRecord(room.id, a, { topic: "Türev", title: "Türev quiz", score: 91, date: day(5) }),
    otherSubject: await addRecord(room.id, a, { subject: "fizik", topic: "Eğim", title: "Fizik quiz", score: 77, date: day(5) }),
    classmate: await addRecord(room.id, b, { topic: "Eğim", title: "1. Quiz", score: 99, date: day(3) }),
  };
  return { teacher, otherTeacher, admin, room, a, b, versionId: versionIds[0], task, records };
}

async function ask(who: CurrentUser, fields: Record<string, string>) {
  signInAs(who);
  const reply = vi.spyOn(aiProviders, "generateReply");
  const response = await talk(talkRequest({ text: "Eğimi nasıl bulurum?", ...fields }));
  const body = await response.json();
  expect(response.status).toBe(200);
  const personality = reply.mock.calls[0][0].personality;
  reply.mockRestore();
  return { body, personality };
}

describe("personalization ON (platform gate, class switch and assignment all on)", () => {
  it("gives the persona only this student's results in the assignment's subject and topic, as ranges", async () => {
    const s = await scenario();
    const { body, personality } = await ask(s.a, { classroomId: s.room.id, assignmentId: s.task.id });
    expect(body.personalized).toBe(true);
    expect(personality).toContain("Öğretmen onaylı öğrenme bağlamı");
    expect(personality).toContain(`- Konu "eğim", ${day(10)}: sonuç aralığı %40-59`);
    expect(personality).toContain(`- Konu "Eğim", ${day(20)}: sonuç aralığı %0-39`);
    // Nothing else: no other topic, subject or student, no name, id, title or exact score.
    for (const absent of ["Türev", day(5), day(3), "%80-100", s.a.name, s.a.id, "Quiz", "45.5", "45,5", "35/100", s.b.name]) {
      expect(personality).not.toContain(absent);
    }
    // The context sits in the persona block, before the platform rules.
    expect(personality.indexOf("Öğretmen onaylı öğrenme bağlamı")).toBeGreaterThan(personality.indexOf("Ödev bağlamı"));
  });

  it("records which results shaped the reply and exactly what was sent", async () => {
    const s = await scenario();
    const { body, personality } = await ask(s.a, { classroomId: s.room.id, assignmentId: s.task.id });
    const [decision] = await db.select().from(personalizationDecision);
    const [reply] = await db.select().from(learningMessage).where(eq(learningMessage.id, decision.messageId));
    expect(reply).toMatchObject({ role: "assistant", sessionId: body.sessionId });
    expect(decision.assignmentId).toBe(s.task.id);
    expect(decision.recordIds).toEqual([s.records.newer, s.records.older]);
    expect(personality).toContain(decision.context);
    // Audit log: nothing about this decision (it may contain result ranges).
    expect(JSON.stringify(await db.select().from(auditEvent))).not.toContain("sonuç aralığı");
  });

  it("the teacher sees the decision in the transcript only where transcripts are allowed", async () => {
    const s = await scenario();
    const { body } = await ask(s.a, { classroomId: s.room.id, assignmentId: s.task.id });
    signInAs(s.teacher);
    expect((await getTranscript(s.room.id, body.sessionId)).allowed).toBe(false);
    signInAs(s.admin);
    await updateClassroomPrivacyAction(s.room.id, {}, form({ transcriptAccess: "on", transcriptAccessBasis: "Okul politikası 2026/4 ve veli onayı", retentionDays: "" }));
    signInAs(s.teacher);
    const transcript = await getTranscript(s.room.id, body.sessionId);
    if (!transcript.allowed) throw new Error("expected access");
    expect(transcript.messages.find((m) => m.role === "assistant")?.personalization).toMatch(/sonuç aralığı %40-59/);
  });

  it("a topic-less assignment uses the subject's latest results; a student without matching results gets none", async () => {
    const s = await scenario();
    const broad = await addAssignment(s.room.id, s.teacher, s.versionId, { topic: "" });
    const { personality } = await ask(s.a, { classroomId: s.room.id, assignmentId: broad.id });
    expect(personality).toContain('Konu "Türev"');
    // Three maths results (Türev, eğim, Eğim); the physics result with the same topic name is not one of them.
    const context = personality.slice(personality.indexOf("Öğretmen onaylı öğrenme bağlamı"));
    expect(context.match(/^- Konu /gm)).toHaveLength(3);

    const c = await createUser("student");
    await enroll(s.room.id, c);
    const none = await ask(c, { classroomId: s.room.id, assignmentId: s.task.id });
    expect(none.body.personalized).toBe(false);
    expect(none.personality).not.toContain("öğrenme bağlamı");
  });

  it("students are told on the assignment page", async () => {
    const s = await scenario();
    signInAs(s.a);
    expect((await getStudentAssignment(s.room.id, s.task.id)).personalizationActive).toBe(true);
    await db.update(classroom).set({ personalizationEnabled: false }).where(eq(classroom.id, s.room.id));
    expect((await getStudentAssignment(s.room.id, s.task.id)).personalizationActive).toBe(false);
  });
});

describe("personalization OFF", () => {
  async function expectNoContext(who: CurrentUser, fields: Record<string, string>) {
    const { body, personality } = await ask(who, fields);
    expect(body.personalized).toBe(false);
    expect(personality).not.toContain("öğrenme bağlamı");
    expect(personality).not.toContain("sonuç aralığı");
  }

  it("when the class switch is off", async () => {
    const s = await scenario();
    await db.update(classroom).set({ personalizationEnabled: false }).where(eq(classroom.id, s.room.id));
    await expectNoContext(s.a, { classroomId: s.room.id, assignmentId: s.task.id });
    expect(await count("personalization_decision")).toBe(0);
  });

  it("when the assignment hasn't opted in (the default)", async () => {
    const s = await scenario();
    const plain = await addAssignment(s.room.id, s.teacher, s.versionId, { personalization: "off" });
    await expectNoContext(s.a, { classroomId: s.room.id, assignmentId: plain.id });
  });

  it("when an admin switches it (or assessments) off, or PERSONALIZATION_ENABLED=0, even with everything else on", async () => {
    const s = await scenario();
    const where = { classroomId: s.room.id, assignmentId: s.task.id };
    process.env.VERCEL = "1";
    expect((await ask(s.a, where)).body.personalized).toBe(true);
    await setPlatformFeature("personalization", false);
    await expectNoContext(s.a, where);
    await setPlatformFeature("personalization", true);
    await setPlatformFeature("assessments", false);
    await expectNoContext(s.a, where);
    await setPlatformFeature("assessments", true);
    process.env.PERSONALIZATION_ENABLED = "0";
    await expectNoContext(s.a, where);
  });

  it("in general chat, teacher previews and other classes' assignments", async () => {
    const s = await scenario();
    await expectNoContext(s.a, { classroomId: s.room.id });
    await expectNoContext(s.teacher, { classroomId: s.room.id, assignmentId: s.task.id });
    // The same student in another class with personalization on: results from this class never go there.
    const otherRoom = await createClassroom(s.teacher, { aiEnabled: true });
    await db.update(classroom).set({ personalizationEnabled: true }).where(eq(classroom.id, otherRoom.id));
    await enroll(otherRoom.id, s.a);
    const elsewhere = await addAssignment(otherRoom.id, s.teacher, s.versionId);
    await expectNoContext(s.a, { classroomId: otherRoom.id, assignmentId: elsewhere.id });
    expect(await count("personalization_decision")).toBe(0);
  });
});

describe("teacher controls", () => {
  it("only the class's teacher switches it, audited without any results", async () => {
    const s = await scenario();
    signInAs(s.otherTeacher);
    expect((await setPersonalizationAction({}, form({ classroomId: s.room.id, enabled: "false" }))).error).toBe("Sınıf bulunamadı.");
    signInAs(s.a);
    await expect(setPersonalizationAction({}, form({ classroomId: s.room.id, enabled: "false" }))).rejects.toThrow(/REDIRECT/);
    signInAs(s.teacher);
    expect((await setPersonalizationAction({}, form({ classroomId: s.room.id, enabled: "false" }))).success).toMatch(/kapatıldı/);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "classroom.personalization_disabled"));
    expect(event).toMatchObject({ actorId: s.teacher.id, targetId: s.room.id, details: {} });
  });

  it("the assignment page shows the teacher exactly what a chosen student's persona would receive, and why", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    const view = await getPersonalizationPreview(s.room.id, s.task, s.a.id);
    expect(view).toMatchObject({ gate: true, classEnabled: true, mode: "topic", student: { id: s.a.id } });
    expect(view.preview!.evidence.map((e) => e.id)).toEqual([s.records.newer, s.records.older]);
    expect(view.preview!.context).toMatch(/sonuç aralığı %40-59/);
    // A student id from elsewhere shows nothing; another teacher gets 404.
    const outsider = await createUser("student");
    expect((await getPersonalizationPreview(s.room.id, s.task, outsider.id)).preview).toBeNull();
    signInAs(s.otherTeacher);
    await expect(getPersonalizationPreview(s.room.id, s.task, s.a.id)).rejects.toThrow();
  });
});

describe("retention", () => {
  it("a decision is deleted with its conversation; the results it used stay (their own retention)", async () => {
    const s = await scenario();
    await ask(s.a, { classroomId: s.room.id, assignmentId: s.task.id });
    expect(await count("personalization_decision")).toBe(1);
    await db.update(learningSession).set({ lastMessageAt: daysAgo(40) });
    await runRetentionCleanup();
    expect(await count("personalization_decision")).toBe(0);
    expect(await count("assessment_record")).toBe(5);
  });
});
