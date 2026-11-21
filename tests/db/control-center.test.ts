import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { GET as exportData } from "@/app/api/ogrenci/verilerim/route";
import { db } from "@/db";
import { assignment, auditEvent, classroom, deletionRequest, usageEvent, usageLimitRequest } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { DEFAULT_PLATFORM_POLICY, HARD_MAX, USAGE_LIMIT_KEYS } from "@/lib/usage";
import {
  requestUsageLimitChangeAction,
  resolveUsageLimitRequestAction,
  setAssignmentAiSettingAction,
  updateClassUsageLimitsAction,
  updatePlatformUsagePolicyAction,
  updateSupportRulesAction,
} from "@/server/actions/control-center";
import { completeDeletionRequestAction, createDeletionRequestAction } from "@/server/actions/privacy";
import { syntheticImage } from "@/server/images/test-images";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { getAssessmentOverview } from "@/server/queries/assessments";
import { getControlCenter, getUsageAdministration } from "@/server/queries/control-center";
import { RobotApiError } from "@/server/robot/errors";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { classUsageLimits } from "@/server/usage/policy";
import { count, createClassroom, createPublishedPersona, createUser, enroll, talkRequest, wavFile } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const today = () => istanbulDate(new Date());

async function scenario() {
  const teacher = await createUser("teacher");
  const otherTeacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher, { aiEnabled: true });
  const otherRoom = await createClassroom(otherTeacher, { aiEnabled: true });
  const a = await createUser("student");
  const b = await createUser("student");
  await enroll(room.id, a);
  await enroll(room.id, b);
  const { versionIds } = await createPublishedPersona(teacher);
  const [task] = await db
    .insert(assignment)
    .values({
      classroomId: room.id,
      createdById: teacher.id,
      title: "Sentetik ödev",
      instructions: "Sentetik yönerge metni.",
      subject: "matematik",
      gradeLevel: 10,
      learningObjective: "Sentetik hedef.",
      personaVersionId: versionIds[0],
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      imagesEnabled: true,
      publishedAt: new Date(),
    })
    .returning();
  return { teacher, otherTeacher, admin, room, otherRoom, a, b, task };
}

async function say(who: CurrentUser, fields: Record<string, string | File>) {
  signInAs(who);
  const response = await talk(talkRequest(fields));
  return { status: response.status, body: await response.json() };
}

async function setLimits(teacher: CurrentUser, roomId: string, values: Record<string, string>) {
  signInAs(teacher);
  return updateClassUsageLimitsAction(roomId, {}, form(values));
}

describe("daily budgets are enforced on the server", () => {
  it("per student: the next turn over budget is refused, records nothing and calls no AI", async () => {
    const s = await scenario();
    expect((await setLimits(s.teacher, s.room.id, { studentMessagesPerDay: "2" })).success).toBeTruthy();
    for (let i = 0; i < 2; i++) expect((await say(s.a, { classroomId: s.room.id, text: `soru ${i}` })).status).toBe(200);

    const reply = vi.spyOn(aiProviders, "generateReply");
    const before = await count("usage_event");
    const over = await say(s.a, { classroomId: s.room.id, text: "bir tane daha" });
    expect([over.status, over.body.error.code, over.body.error.message]).toEqual([429, "RATE_LIMITED", expect.stringMatching(/bugünkü robot kullanım hakkın/)]);
    expect(reply).not.toHaveBeenCalled();
    expect(await count("usage_event")).toBe(before);
    // Another student of the class is not affected.
    expect((await say(s.b, { classroomId: s.room.id, text: "merhaba" })).status).toBe(200);
  });

  it("per class: all students together, with a message that says it's the class's budget", async () => {
    const s = await scenario();
    await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "2" });
    expect((await say(s.a, { classroomId: s.room.id, text: "1" })).status).toBe(200);
    expect((await say(s.b, { classroomId: s.room.id, text: "2" })).status).toBe(200);
    const over = await say(s.b, { classroomId: s.room.id, text: "3" });
    expect([over.status, over.body.error.message]).toEqual([429, expect.stringMatching(/Sınıfın bugünkü/)]);
  });

  it("voice and photo budgets apply only to turns that use them", async () => {
    const s = await scenario();
    await setLimits(s.teacher, s.room.id, { studentVoicePerDay: "1", studentImagesPerDay: "1" });
    expect((await say(s.a, { classroomId: s.room.id, audio: wavFile(1.2) })).status).toBe(200);
    // A spoken reply counts as voice too.
    expect((await say(s.a, { classroomId: s.room.id, text: "sesli yanıt", speak: "1" })).status).toBe(429);
    expect((await say(s.a, { classroomId: s.room.id, text: "yazılı" })).status).toBe(200);

    const photo = async () => new File([new Uint8Array(await syntheticImage("jpeg"))], "a.jpg", { type: "image/jpeg" });
    expect((await say(s.a, { classroomId: s.room.id, assignmentId: s.task.id, image: await photo() })).status).toBe(200);
    expect((await say(s.a, { classroomId: s.room.id, assignmentId: s.task.id, image: await photo() })).status).toBe(429);
    expect((await say(s.a, { classroomId: s.room.id, assignmentId: s.task.id, text: "fotoğrafsız" })).status).toBe(200);
  });

  it("counts failed turns (they may have cost), resets each day, and doesn't count teacher previews", async () => {
    const s = await scenario();
    await setLimits(s.teacher, s.room.id, { studentMessagesPerDay: "2" });
    vi.spyOn(aiProviders, "generateReply").mockRejectedValueOnce(new RobotApiError(502, "AI_UNAVAILABLE", "yok"));
    expect((await say(s.a, { classroomId: s.room.id, text: "1" })).status).toBe(502);
    const [failed] = await db.select().from(usageEvent);
    expect(failed.status).toBe("failed");
    expect((await say(s.a, { classroomId: s.room.id, text: "2" })).status).toBe(200);
    expect((await say(s.a, { classroomId: s.room.id, text: "3" })).status).toBe(429);

    // Yesterday's turns don't count today.
    await db.update(usageEvent).set({ day: "2026-01-01" }).where(eq(usageEvent.userId, s.a.id));
    expect((await say(s.a, { classroomId: s.room.id, text: "yeni gün" })).status).toBe(200);

    // Teacher previews are recorded (for the usage view) but never use the class budget.
    for (let i = 0; i < 3; i++) expect((await say(s.teacher, { classroomId: s.room.id, text: `önizleme ${i}` })).status).toBe(200);
    expect(await db.$count(usageEvent, eq(usageEvent.purpose, "preview"))).toBe(3);
  });

  it("records what each turn used: estimated tokens (labelled as such), recording length, spoken characters", async () => {
    const s = await scenario();
    await say(s.a, { classroomId: s.room.id, audio: wavFile(1.5), speak: "1" });
    const [event] = await db.select().from(usageEvent);
    expect(event).toMatchObject({
      status: "completed",
      purpose: "student",
      day: today(),
      voice: true,
      image: false,
      model: "claude-sonnet-5-5",
      tokensMeasured: false,
      recordingSeconds: 1.5,
    });
    expect(event.inputTokens).toBeGreaterThan(100);
    expect(event.outputTokens).toBeGreaterThan(10);
    expect(event.spokenChars).toBeGreaterThan(10);
  });
});

describe("class budgets: teacher, request, admin", () => {
  it("a teacher may lower budgets and go up to the platform default, not above; changes are audited as numbers", async () => {
    const s = await scenario();
    expect((await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "400", studentMessagesPerDay: "20" })).success).toBeTruthy();
    const above = await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "401" });
    expect(above.fieldErrors?.classMessagesPerDay?.[0]).toMatch(/En fazla 400/);
    expect((await setLimits(s.teacher, s.room.id, { studentMessagesPerDay: "0" })).fieldErrors?.studentMessagesPerDay).toBeTruthy();
    expect((await setLimits(s.teacher, s.room.id, { studentMessagesPerDay: "abc" })).fieldErrors?.studentMessagesPerDay).toBeTruthy();
    expect((await classUsageLimits(s.room.id)).studentMessagesPerDay).toBe(20);

    // An empty field returns to the platform default.
    await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "400" });
    expect((await classUsageLimits(s.room.id)).studentMessagesPerDay).toBe(DEFAULT_PLATFORM_POLICY.defaults.studentMessagesPerDay);

    const events = await db.select().from(auditEvent).where(eq(auditEvent.action, "classroom.usage_limits_changed"));
    expect(events[0].details).toEqual({ classMessagesPerDay: { from: null, to: 400 }, studentMessagesPerDay: { from: null, to: 20 } });
  });

  it("only the class's teacher can change its budgets, settings or request more", async () => {
    const s = await scenario();
    expect((await setLimits(s.otherTeacher, s.room.id, { studentMessagesPerDay: "1" })).error).toBe("Sınıf bulunamadı.");
    signInAs(s.otherTeacher);
    expect((await requestUsageLimitChangeAction(s.room.id, {}, form({ classMessagesPerDay: "800", reason: "Sınav haftası yoğun kullanım" }))).error).toBe("Sınıf bulunamadı.");
    expect((await updateSupportRulesAction(s.room.id, {}, form({ classMinStudents: "6" }))).error).toBe("Sınıf bulunamadı.");
    expect((await setAssignmentAiSettingAction({}, form({ assignmentId: s.task.id, setting: "chatEnabled", value: "false", revision: "1" }))).error).toBe("Ödev bulunamadı.");
    await expect(getControlCenter(s.room.id)).rejects.toThrow();
    for (const who of [s.a, s.admin]) {
      signInAs(who);
      await expect(getControlCenter(s.room.id)).rejects.toThrow(/REDIRECT/);
      await expect(updateClassUsageLimitsAction(s.room.id, {}, form({}))).rejects.toThrow(/REDIRECT/);
    }
    expect(await classUsageLimits(s.room.id)).toEqual(DEFAULT_PLATFORM_POLICY.defaults);
  });

  it("higher budgets need an admin's approval, never beyond the platform ceiling", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    const request = (values: Record<string, string>) => requestUsageLimitChangeAction(s.room.id, {}, form(values));
    expect((await request({ classMessagesPerDay: "1001", reason: "Sınav haftası yoğun kullanım" })).fieldErrors?.classMessagesPerDay?.[0]).toMatch(/üst sınırı 1000/);
    expect((await request({ classMessagesPerDay: "300", reason: "Sınav haftası yoğun kullanım" })).fieldErrors?.classMessagesPerDay?.[0]).toMatch(/kendiniz/);
    expect((await request({ classMessagesPerDay: "800", reason: "kısa" })).fieldErrors?.reason).toBeTruthy();
    expect((await request({ classMessagesPerDay: "800", reason: "Sınav haftası yoğun kullanım" })).success).toBeTruthy();
    expect((await request({ classImagesPerDay: "200", reason: "Sınav haftası yoğun kullanım" })).error).toMatch(/bekleyen bir talep/);
    expect((await classUsageLimits(s.room.id)).classMessagesPerDay).toBe(400);

    // Teachers can't approve their own requests.
    const [pending] = await db.select().from(usageLimitRequest);
    await expect(resolveUsageLimitRequestAction({}, form({ requestId: pending.id, decision: "approve" }))).rejects.toThrow(/REDIRECT/);

    signInAs(s.admin);
    expect((await getUsageAdministration()).requests[0]).toMatchObject({ status: "pending", requested: { classMessagesPerDay: 800 } });
    expect((await resolveUsageLimitRequestAction({}, form({ requestId: pending.id, decision: "approve" }))).success).toBeTruthy();
    expect((await classUsageLimits(s.room.id)).classMessagesPerDay).toBe(800);

    // The teacher may now keep or lower the approved value, but not go beyond it.
    expect((await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "800" })).success).toBeTruthy();
    expect((await setLimits(s.teacher, s.room.id, { classMessagesPerDay: "801" })).fieldErrors?.classMessagesPerDay).toBeTruthy();

    signInAs(s.teacher);
    await request({ classImagesPerDay: "250", reason: "Fotoğraflı ödev haftası" });
    const [second] = await db.select().from(usageLimitRequest).where(eq(usageLimitRequest.status, "pending"));
    signInAs(s.admin);
    expect((await resolveUsageLimitRequestAction({}, form({ requestId: second.id, decision: "reject", resolution: "" }))).error).toBeTruthy();
    expect((await resolveUsageLimitRequestAction({}, form({ requestId: second.id, decision: "reject", resolution: "Bütçe bu dönem yetersiz." }))).success).toBeTruthy();
    expect((await classUsageLimits(s.room.id)).classImagesPerDay).toBe(150);
    signInAs(s.teacher);
    expect((await getControlCenter(s.room.id)).requests.map((r) => [r.status, r.resolution])).toEqual([
      ["rejected", "Bütçe bu dönem yetersiz."],
      ["approved", null],
    ]);
  });

  it("the admin's ceilings bind everyone at once, and can't exceed the hard maximum in code", async () => {
    const s = await scenario();
    const policyForm = (overrides: Record<string, string> = {}) =>
      form({
        ...Object.fromEntries(USAGE_LIMIT_KEYS.flatMap((k) => [[`default.${k}`, String(DEFAULT_PLATFORM_POLICY.defaults[k])], [`ceiling.${k}`, String(DEFAULT_PLATFORM_POLICY.ceilings[k])]])),
        ...overrides,
      });
    await db.update(classroom).set({ usageLimits: { classMessagesPerDay: 900 } }).where(eq(classroom.id, s.room.id));
    signInAs(s.teacher);
    await expect(updatePlatformUsagePolicyAction({}, policyForm())).rejects.toThrow(/REDIRECT/);

    signInAs(s.admin);
    expect((await updatePlatformUsagePolicyAction({}, policyForm({ "ceiling.studentMessagesPerDay": String(HARD_MAX.studentMessagesPerDay + 1) }))).fieldErrors?.["ceiling.studentMessagesPerDay"]).toBeTruthy();
    expect((await updatePlatformUsagePolicyAction({}, policyForm({ "default.classMessagesPerDay": "700", "ceiling.classMessagesPerDay": "600" }))).fieldErrors?.["default.classMessagesPerDay"]).toBeTruthy();
    expect((await updatePlatformUsagePolicyAction({}, policyForm({ "default.classMessagesPerDay": "300", "ceiling.classMessagesPerDay": "500" }))).success).toBeTruthy();
    // The class's approved 900 is now capped at the new ceiling; unset values follow the new default.
    expect((await classUsageLimits(s.room.id)).classMessagesPerDay).toBe(500);
    expect((await classUsageLimits(s.otherRoom.id)).classMessagesPerDay).toBe(300);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "platform.usage_policy_changed"));
    expect(event.details).toEqual({ classMessagesPerDay: { default: { from: 400, to: 300 }, ceiling: { from: 1000, to: 500 } } });
  });
});

describe("assignment AI settings from the control center", () => {
  const toggle = (taskId: string, setting: string, value: string, revision: number) =>
    setAssignmentAiSettingAction({}, form({ assignmentId: taskId, setting, value, revision: String(revision) }));

  it("closing an assignment's chat stops students (403) but not the teacher's preview, without a new revision", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    expect((await toggle(s.task.id, "chatEnabled", "false", 1)).success).toBeTruthy();
    const closed = await say(s.a, { classroomId: s.room.id, assignmentId: s.task.id, text: "x" });
    expect([closed.status, closed.body.error.code]).toEqual([403, "COMPANION_DISABLED"]);
    expect((await say(s.teacher, { classroomId: s.room.id, assignmentId: s.task.id, text: "önizleme" })).status).toBe(200);
    const [row] = await db.select().from(assignment).where(eq(assignment.id, s.task.id));
    expect(row).toMatchObject({ chatEnabled: false, revision: 1 });
    signInAs(s.teacher);
    await toggle(s.task.id, "chatEnabled", "true", 1);
    expect((await say(s.a, { classroomId: s.room.id, assignmentId: s.task.id, text: "x" })).status).toBe(200);
    expect((await db.select({ action: auditEvent.action }).from(auditEvent).where(eq(auditEvent.targetId, s.task.id))).map((e) => e.action)).toEqual([
      "assignment.chat_disabled",
      "assignment.chat_enabled",
    ]);
  });

  it("photos and personalization behave like the assignment form: revision check, new revision, same audit", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    expect((await toggle(s.task.id, "imagesEnabled", "false", 1)).success).toBeTruthy();
    expect((await toggle(s.task.id, "personalization", "topic", 1)).error).toMatch(/başka bir yerde değiştirildi/);
    expect((await toggle(s.task.id, "personalization", "topic", 2)).success).toBeTruthy();
    expect((await toggle(s.task.id, "personalization", "everything", 3)).error).toBe("Geçersiz ayar.");
    const [row] = await db.select().from(assignment).where(eq(assignment.id, s.task.id));
    expect(row).toMatchObject({ imagesEnabled: false, personalization: "topic", revision: 3 });
    const events = await db.select().from(auditEvent).where(and(eq(auditEvent.targetId, s.task.id), eq(auditEvent.action, "assignment.update")));
    expect(events.map((e) => e.details)).toEqual([
      { fields: ["imagesEnabled"], revision: 2, imagesEnabled: false },
      { fields: ["personalization"], revision: 3, personalization: "topic" },
    ]);
    // Personalization is still off in practice: the class switch is off by default.
    expect((await getControlCenter(s.room.id)).classroom.personalizationEnabled).toBe(false);
  });

  it("archived assignments can't be changed", async () => {
    const s = await scenario();
    await db.update(assignment).set({ archivedAt: new Date() }).where(eq(assignment.id, s.task.id));
    signInAs(s.teacher);
    expect((await toggle(s.task.id, "chatEnabled", "false", 1)).error).toMatch(/Arşivlenmiş/);
  });
});

describe("support rules", () => {
  it("are configurable within bounds (class suggestions need at least five students) and used by the results page", async () => {
    const s = await scenario();
    signInAs(s.teacher);
    expect((await updateSupportRulesAction(s.room.id, {}, form({ classMinStudents: "4" }))).fieldErrors?.classMinStudents).toBeTruthy();
    expect((await updateSupportRulesAction(s.room.id, {}, form({ classMinStudents: "8", studentBelowPercent: "40" }))).success).toBeTruthy();
    expect((await getAssessmentOverview(s.room.id)).rules).toMatchObject({ classMinStudents: 8, studentBelowPercent: 40, studentMinResults: 2 });
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "classroom.support_rules_changed"));
    expect(event.details).toEqual({ studentBelowPercent: { from: 50, to: 40 }, classMinStudents: { from: 5, to: 8 } });
  });
});

describe("control center view", () => {
  it("shows measured usage, estimated cost and today's use per student, and the settings history without student content", async () => {
    const s = await scenario();
    await say(s.a, { classroomId: s.room.id, text: "Gizli öğrenci sorusu" });
    await say(s.a, { classroomId: s.room.id, audio: wavFile(1.2) });
    await say(s.teacher, { classroomId: s.room.id, text: "önizleme" });
    await setLimits(s.teacher, s.room.id, { studentMessagesPerDay: "50" });
    signInAs(s.teacher);
    const view = await getControlCenter(s.room.id);
    expect(view.usage.today.student).toMatchObject({ turns: 2, voice: 1, images: 0, failed: 0, measuredTokens: 0 });
    expect(view.usage.today.preview.turns).toBe(1);
    expect(view.usage.today.student.estimatedCost).toBeGreaterThan(0);
    expect(view.usage.students.find((x) => x.id === s.a.id)).toMatchObject({ messages: 2, voice: 1 });
    expect(view.limits.effective.studentMessagesPerDay).toBe(50);
    expect(view.gates).toEqual({ webRobot: true, images: true, assessments: true, personalization: true, transcripts: true, resources: true, miniAssessments: true, quizAi: true, agent: false });
    expect(view.resources).toEqual({ active: 0, archived: 0, chunks: 0, citedLast30Days: 0 });
    expect(view.history.map((h) => h.action)).toContain("classroom.usage_limits_changed");
    expect(JSON.stringify(await db.select().from(auditEvent))).not.toMatch(/Gizli öğrenci sorusu|Sentetik student/);
  });
});

describe("privacy of usage records", () => {
  it("are kept for USAGE_RETENTION_DAYS, deleted with a deletion request, and included in the student's export", async () => {
    const s = await scenario();
    await say(s.a, { classroomId: s.room.id, text: "x" });
    await say(s.b, { classroomId: s.room.id, text: "y" });

    signInAs(s.a);
    const body = await (await exportData(new Request("http://localhost/api/ogrenci/verilerim", { headers: { "sec-fetch-site": "same-origin" } }))).json();
    expect(body.usage).toEqual([{ date: today(), classroom: s.room.name, messages: 1, voice: 0, images: 0 }]);

    expect((await createDeletionRequestAction({}, form({ scope: "all" }))).success).toBeTruthy();
    const [request] = await db.select().from(deletionRequest);
    signInAs(s.admin);
    await completeDeletionRequestAction({}, form({ requestId: request.id }));
    expect((await db.select().from(usageEvent)).map((e) => e.userId)).toEqual([s.b.id]);

    await db.update(usageEvent).set({ day: "2020-01-01" });
    expect((await runRetentionCleanup()).usageEvents).toBe(1);
    expect(await count("usage_event")).toBe(0);
  });
});
