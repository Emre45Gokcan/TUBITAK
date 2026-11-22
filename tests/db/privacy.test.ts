import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { GET as cron } from "@/app/api/cron/retention/route";
import { POST as talk } from "@/app/api/companion/talk/route";
import { GET as exportData } from "@/app/api/ogrenci/verilerim/route";
import { db } from "@/db";
import {
  auditEvent,
  classroom,
  companionAudio,
  deletionRequest,
  learningSession,
  responseReview,
  robotMessage,
} from "@/db/schema";
import { setAiEnabledAction, setGeneralChatAction } from "@/server/actions/classrooms";
import {
  completeDeletionRequestAction,
  createDeletionRequestAction,
  rejectDeletionRequestAction,
  reviewResponseAction,
  updateClassroomPrivacyAction,
} from "@/server/actions/privacy";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { getMyDataOverview, getTranscript } from "@/server/queries/privacy";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createPublishedPersona, createRobot, createUser, daysAgo, enroll, getRequest, seedConversation, setPlatformFeature, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  delete process.env.VERCEL;
  delete process.env.TRANSCRIPT_ACCESS_ENABLED;
  delete process.env.CRON_SECRET;
  delete process.env.CONVERSATION_RETENTION_DAYS;
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const SECRET_TEXT = "Gizli öğrenci sorusu: türevin tanımı nedir";

async function scenario() {
  const teacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher, { aiEnabled: true });
  const student = await createUser("student");
  await enroll(room.id, student);
  const conversation = await seedConversation({
    student,
    classroomId: room.id,
    messages: [
      { role: "user", at: daysAgo(1), content: SECRET_TEXT },
      { role: "assistant", at: daysAgo(1), content: "Sentetik robot yanıtı: limit tanımıyla başlayalım." },
    ],
  });
  return { teacher, admin, room, student, conversation };
}

async function enableTranscripts(admin: CurrentUser, classroomId: string) {
  signInAs(admin);
  const result = await updateClassroomPrivacyAction(
    classroomId,
    {},
    form({ transcriptAccess: "on", transcriptAccessBasis: "Okul gizlilik politikası 2026/3 ve veli onayı", retentionDays: "" }),
  );
  expect(result.success).toBeTruthy();
}

describe("transcript access", () => {
  it("is off by default; no content and no access record", async () => {
    const { teacher, room, conversation } = await scenario();
    signInAs(teacher);
    const result = await getTranscript(room.id, conversation.sessionId);
    expect(result.allowed).toBe(false);
    expect(result).not.toHaveProperty("messages");
    expect(await db.$count(auditEvent, eq(auditEvent.action, "transcript.view"))).toBe(0);
  });

  it("only an admin can switch it on, and only with a recorded basis", async () => {
    const { teacher, admin, room } = await scenario();
    signInAs(teacher);
    await expect(updateClassroomPrivacyAction(room.id, {}, form({ transcriptAccess: "on", transcriptAccessBasis: "x".repeat(20) }))).rejects.toThrow(/REDIRECT/);

    signInAs(admin);
    const noBasis = await updateClassroomPrivacyAction(room.id, {}, form({ transcriptAccess: "on", transcriptAccessBasis: "", retentionDays: "" }));
    expect(noBasis.fieldErrors?.transcriptAccessBasis).toBeDefined();
    await enableTranscripts(admin, room.id);
    const [row] = await db.select().from(classroom).where(eq(classroom.id, room.id));
    expect(row).toMatchObject({ transcriptAccess: true, transcriptAccessBasis: "Okul gizlilik politikası 2026/3 ve veli onayı" });
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "classroom.transcript_access_enabled"));
    expect(event).toMatchObject({ actorId: admin.id, targetId: room.id, details: {} }); // the basis text stays on the class
  });

  it("when on, the teacher reads the conversation and every read is audited without content", async () => {
    const { teacher, admin, room, conversation } = await scenario();
    await enableTranscripts(admin, room.id);
    signInAs(teacher);
    const result = await getTranscript(room.id, conversation.sessionId);
    if (!result.allowed) throw new Error("expected access");
    expect(result.messages.map((m) => m.content)).toContain(SECRET_TEXT);
    await getTranscript(room.id, conversation.sessionId);

    const views = await db.select().from(auditEvent).where(eq(auditEvent.action, "transcript.view"));
    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({ actorId: teacher.id, targetType: "learning_session", targetId: conversation.sessionId, details: { classroomId: room.id } });
  });

  it("the platform gate wins over the class switch", async () => {
    const { teacher, admin, room, conversation } = await scenario();
    await enableTranscripts(admin, room.id);
    process.env.VERCEL = "1";
    signInAs(teacher);
    expect((await getTranscript(room.id, conversation.sessionId)).allowed).toBe(true);
    await setPlatformFeature("transcriptAccess", false);
    expect((await getTranscript(room.id, conversation.sessionId)).allowed).toBe(false);
    await setPlatformFeature("transcriptAccess", true);
    process.env.TRANSCRIPT_ACCESS_ENABLED = "0";
    expect((await getTranscript(room.id, conversation.sessionId)).allowed).toBe(false);
  });

  it("other teachers, students who left and other classes' sessions stay closed", async () => {
    const { teacher, admin, room, student, conversation } = await scenario();
    await enableTranscripts(admin, room.id);
    signInAs(await createUser("teacher"));
    await expect(getTranscript(room.id, conversation.sessionId)).rejects.toThrow();
    signInAs(student);
    await expect(getTranscript(room.id, conversation.sessionId)).rejects.toThrow(/REDIRECT/);

    // Another class of the same teacher, also with transcripts on: this session isn't in it.
    const otherRoom = await createClassroom(teacher, { aiEnabled: true });
    await enableTranscripts(admin, otherRoom.id);
    signInAs(teacher);
    await expect(getTranscript(otherRoom.id, conversation.sessionId)).rejects.toThrow();
    await db.execute(sql`delete from enrollment where student_id = ${student.id}`);
    await expect(getTranscript(room.id, conversation.sessionId)).rejects.toThrow();
  });
});

describe("response reviews", () => {
  it("the class's teacher reviews replies where transcripts are on; the audit keeps only the verdict", async () => {
    const { teacher, admin, room, student, conversation } = await scenario();
    const reply = conversation.messages.find((m) => m.role === "assistant")!;
    const question = conversation.messages.find((m) => m.role === "user")!;

    signInAs(teacher);
    expect((await reviewResponseAction({}, form({ messageId: reply.id, verdict: "incorrect", note: "" }))).error).toMatch(/kapalı/);
    await enableTranscripts(admin, room.id);
    signInAs(teacher);
    const note = "Limit tanımı eksik; derste düzelteceğim.";
    expect((await reviewResponseAction({}, form({ messageId: reply.id, verdict: "incorrect", note }))).success).toBeTruthy();
    expect((await reviewResponseAction({}, form({ messageId: reply.id, verdict: "helpful", note: "" }))).success).toBeTruthy();
    expect((await reviewResponseAction({}, form({ messageId: question.id, verdict: "helpful", note: "" }))).error).toBeDefined();

    const reviews = await db.select().from(responseReview);
    expect(reviews).toEqual([expect.objectContaining({ messageId: reply.id, reviewerId: teacher.id, verdict: "helpful", note: null })]);
    const events = await db.select().from(auditEvent).where(eq(auditEvent.action, "response.review"));
    expect(events.map((e) => e.details)).toEqual([{ verdict: "incorrect" }, { verdict: "helpful" }]);

    signInAs(await createUser("teacher"));
    expect((await reviewResponseAction({}, form({ messageId: reply.id, verdict: "needs_review", note: "" }))).error).toBeDefined();
    signInAs(student);
    await expect(reviewResponseAction({}, form({ messageId: reply.id, verdict: "helpful", note: "" }))).rejects.toThrow(/REDIRECT/);
  });
});

describe("general chat switch", () => {
  it("turns off general chat while assignment chat keeps working; the class switch still covers both", async () => {
    const { teacher, room, student } = await scenario();
    const { versionIds } = await createPublishedPersona(teacher);
    await db.execute(sql`
      insert into assignment (classroom_id, created_by_id, title, instructions, subject, grade_level, learning_objective, persona_version_id, policy, published_at)
      values (${room.id}, ${teacher.id}, 'Sentetik ödev', 'Sentetik yönerge', 'matematik', 10, 'Hedef', ${versionIds[0]}, '{"hintLimit":null,"answerPolicy":null,"responseLength":null}', now())`);
    const [{ id: assignmentId }] = (await db.execute<{ id: string }>(sql`select id from assignment`)).rows;

    signInAs(await createUser("teacher"));
    expect((await setGeneralChatAction({}, form({ classroomId: room.id, generalChatEnabled: "false" }))).error).toBeDefined();
    signInAs(teacher);
    expect((await setGeneralChatAction({}, form({ classroomId: room.id, generalChatEnabled: "false" }))).success).toBeTruthy();

    signInAs(student);
    const general = await talk(talkRequest({ classroomId: room.id, text: "genel" }));
    expect([general.status, (await general.json()).error.code]).toEqual([403, "COMPANION_DISABLED"]);
    expect((await talk(talkRequest({ classroomId: room.id, assignmentId, text: "ödev" }))).status).toBe(200);

    signInAs(teacher);
    await setAiEnabledAction({}, form({ classroomId: room.id, aiEnabled: "false" }));
    signInAs(student);
    expect((await talk(talkRequest({ classroomId: room.id, assignmentId, text: "ödev" }))).status).toBe(403);
    expect(await db.$count(auditEvent, eq(auditEvent.action, "classroom.general_chat_disabled"))).toBe(1);
  });
});

describe("retention cleanup", () => {
  it("deletes conversations past their class's retention with everything that depends on them", async () => {
    const { teacher, room, student } = await scenario();
    const shortRoom = await createClassroom(teacher, { aiEnabled: true });
    await db.update(classroom).set({ retentionDays: 7 }).where(eq(classroom.id, shortRoom.id));
    await enroll(shortRoom.id, student);

    const old = await seedConversation({ student, classroomId: room.id, messages: [{ role: "user", at: daysAgo(31) }, { role: "assistant", at: daysAgo(31) }] });
    const kept = await seedConversation({ student, classroomId: room.id, messages: [{ role: "user", at: daysAgo(29) }] });
    const shortOld = await seedConversation({ student, classroomId: shortRoom.id, messages: [{ role: "user", at: daysAgo(8) }, { role: "assistant", at: daysAgo(8) }] });
    await db.insert(responseReview).values({ messageId: shortOld.messages[1].id, reviewerId: teacher.id, verdict: "incorrect" });
    await db.insert(companionAudio).values([
      { ownerId: student.id, sessionId: old.sessionId, data: Buffer.from([1]), contentType: "audio/mpeg", expiresAt: new Date(Date.now() + 60_000) },
      { ownerId: student.id, sessionId: null, data: Buffer.from([1]), contentType: "audio/mpeg", expiresAt: daysAgo(1) },
    ]);
    const { robot } = await createRobot();
    await db.insert(robotMessage).values([
      { robotId: robot.id, role: "user", content: "eski", createdAt: daysAgo(40) },
      { robotId: robot.id, role: "user", content: "yeni", createdAt: daysAgo(2) },
    ]);

    const result = await runRetentionCleanup();
    expect(result).toEqual({
      learningSessions: 2,
      studentImages: 0,
      companionAudio: 1,
      robotAudio: 0,
      robotMessages: 1,
      assessmentRecords: 0,
      assessmentImports: 0,
      usageEvents: 0,
      quizAttempts: 0,
      agentRecommendations: 0,
      storage: { deleted: 0, failed: 0, orphansQueued: 0 },
    });
    const left = (await db.select({ id: learningSession.id }).from(learningSession)).map((s) => s.id);
    expect(left).toContain(kept.sessionId);
    expect(left).not.toContain(old.sessionId);
    expect(left).not.toContain(shortOld.sessionId);
    expect(await count("response_review")).toBe(0);
    expect(await count("companion_audio")).toBe(0); // the session's audio went with it; the expired one too
    expect((await db.select().from(robotMessage)).map((m) => m.content)).toEqual(["yeni"]);

    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "retention.cleanup"));
    // Storage results come after the transaction, so the audit event holds the record counts only.
    expect(event.actorId).toBe("system");
    expect(event.details).toEqual({
      learningSessions: 2,
      studentImages: 0,
      companionAudio: 1,
      robotAudio: 0,
      robotMessages: 1,
      assessmentRecords: 0,
      assessmentImports: 0,
      usageEvents: 0,
      quizAttempts: 0,
      agentRecommendations: 0,
      sessionDays: 30,
      robotDays: 30,
      assessmentDays: 365,
      usageDays: 180,
      quizDays: 90,
    });
  });

  it("follows CONVERSATION_RETENTION_DAYS when a class has no setting", async () => {
    const { room, student } = await scenario();
    await seedConversation({ student, classroomId: room.id, messages: [{ role: "user", at: daysAgo(5) }] });
    process.env.CONVERSATION_RETENTION_DAYS = "3";
    expect((await runRetentionCleanup()).learningSessions).toBe(1);
  });

  it("the cron endpoint needs CRON_SECRET", async () => {
    expect((await cron(getRequest("/api/cron/retention"))).status).toBe(503);
    process.env.CRON_SECRET = "test-cron-secret-0123456789";
    expect((await cron(getRequest("/api/cron/retention", { authorization: "Bearer wrong" }))).status).toBe(401);
    const ok = await cron(getRequest("/api/cron/retention", { authorization: "Bearer test-cron-secret-0123456789" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ success: true, learningSessions: 0 });
  });
});

describe("student data access and deletion requests", () => {
  it("a student exports only their own conversations; the audit records a count", async () => {
    const { room, student } = await scenario();
    const other = await createUser("student");
    await enroll(room.id, other);
    await seedConversation({ student: other, classroomId: room.id, messages: [{ role: "user", at: daysAgo(1), content: "Başkasının mesajı" }] });

    signInAs(student);
    const response = await exportData(getRequest("/api/ogrenci/verilerim"));
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="verilerim-/);
    const body = await response.json();
    expect(body.conversations).toHaveLength(1);
    expect(JSON.stringify(body)).toContain(SECRET_TEXT);
    expect(JSON.stringify(body)).not.toContain("Başkasının mesajı");
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "student_data.export"));
    expect(event.details).toEqual({ conversations: 1, images: 0, assessments: 0, quizAttempts: 0 });

    signInAs(await createUser("teacher"));
    expect((await exportData(getRequest("/api/ogrenci/verilerim"))).status).toBe(403);
    signInAs(null);
    expect((await exportData(getRequest("/api/ogrenci/verilerim"))).status).toBe(401);
  });

  it("request → admin completes: the scoped conversations are deleted, the request keeps only a count", async () => {
    const { teacher, admin, room, student } = await scenario();
    const otherRoom = await createClassroom(teacher, { aiEnabled: true });
    await enroll(otherRoom.id, student);
    const elsewhere = await seedConversation({ student, classroomId: otherRoom.id, messages: [{ role: "user", at: daysAgo(1) }] });
    const emptyRoom = await createClassroom(teacher);

    signInAs(student);
    expect((await createDeletionRequestAction({}, form({ scope: emptyRoom.id }))).error).toMatch(/kayıtlı verin yok/);
    expect((await createDeletionRequestAction({}, form({ scope: room.id }))).success).toBeTruthy();
    expect((await createDeletionRequestAction({}, form({ scope: "all" }))).error).toMatch(/Bekleyen/);
    expect((await getMyDataOverview()).pending).toBe(true);
    const [request] = await db.select().from(deletionRequest);

    for (const role of ["student", "teacher"] as const) {
      signInAs(role === "student" ? student : teacher);
      await expect(completeDeletionRequestAction({}, form({ requestId: request.id }))).rejects.toThrow(/REDIRECT/);
    }
    signInAs(admin);
    expect((await completeDeletionRequestAction({}, form({ requestId: request.id }))).success).toMatch(/1 konuşma/);
    expect((await completeDeletionRequestAction({}, form({ requestId: request.id }))).error).toBeDefined();

    expect((await db.select({ id: learningSession.id }).from(learningSession)).map((s) => s.id)).toEqual([elsewhere.sessionId]);
    const [done] = await db.select().from(deletionRequest);
    expect(done).toMatchObject({ status: "completed", deletedSessions: 1, resolvedById: admin.id });
    const events = await db.select().from(auditEvent).where(eq(auditEvent.targetId, request.id)).orderBy(auditEvent.createdAt);
    expect(events.map((e) => [e.action, e.details])).toEqual([
      ["deletion_request.create", { scope: "classroom", includeAssessments: false }],
      ["deletion_request.complete", { deletedSessions: 1, deletedImages: 0, deletedQuizAttempts: 0 }],
    ]);
  });

  it("an admin can reject with a reason the student sees (not stored in the audit log)", async () => {
    const { admin, student } = await scenario();
    signInAs(student);
    await createDeletionRequestAction({}, form({ scope: "all" }));
    const [request] = await db.select().from(deletionRequest);
    signInAs(admin);
    expect((await rejectDeletionRequestAction({}, form({ requestId: request.id, resolution: "" }))).error).toBeDefined();
    const reason = "Konuşmalar resmî bir disiplin incelemesi kapsamında.";
    expect((await rejectDeletionRequestAction({}, form({ requestId: request.id, resolution: reason }))).success).toBeTruthy();
    signInAs(student);
    expect((await getMyDataOverview()).requests[0]).toMatchObject({ status: "rejected", resolution: reason });
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "deletion_request.reject"));
    expect(JSON.stringify(event.details)).not.toContain("disiplin");
  });
});

describe("audit log privacy", () => {
  it("after every privacy action, no audit event contains conversation text, notes, names or e-mails", async () => {
    const { teacher, admin, room, student, conversation } = await scenario();
    await enableTranscripts(admin, room.id);
    signInAs(teacher);
    await getTranscript(room.id, conversation.sessionId);
    const reply = conversation.messages.find((m) => m.role === "assistant")!;
    await reviewResponseAction({}, form({ messageId: reply.id, verdict: "incorrect", note: "Öğretmenin özel notu burada" }));
    signInAs(student);
    await exportData(getRequest("/api/ogrenci/verilerim"));
    await createDeletionRequestAction({}, form({ scope: "all" }));
    const [request] = await db.select().from(deletionRequest);
    signInAs(admin);
    await completeDeletionRequestAction({}, form({ requestId: request.id }));
    await runRetentionCleanup();

    const everything = JSON.stringify(await db.select().from(auditEvent));
    for (const forbidden of [SECRET_TEXT, "Sentetik robot yanıtı", "Öğretmenin özel notu", student.name, student.email, teacher.email, "Okul gizlilik politikası"]) {
      expect(everything, forbidden).not.toContain(forbidden);
    }
    expect(await count("learning_session")).toBe(0);
  });
});
