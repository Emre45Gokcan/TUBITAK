import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import { assignment, enrollment, responseReview } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { getClassroomAnalytics } from "@/server/queries/analytics";
import type { CurrentUser } from "@/server/session";
import { createClassroom, createPublishedPersona, createUser, daysAgo, enroll, seedConversation } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  delete process.env.VERCEL;
  delete process.env.TRANSCRIPT_ACCESS_ENABLED;
});

async function createAssignmentRow(teacher: CurrentUser, classroomId: string, personaVersionId: string, title = "Sentetik ödev") {
  const [row] = await db
    .insert(assignment)
    .values({
      classroomId,
      createdById: teacher.id,
      title,
      instructions: "Sentetik yönerge",
      subject: "matematik",
      gradeLevel: 10,
      learningObjective: "Sentetik hedef",
      personaVersionId,
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      publishedAt: new Date(),
    })
    .returning({ id: assignment.id });
  return row.id;
}

/**
 * A class with three students and known activity:
 * - alice: 2 general-chat conversations (one with a voice message), 1 assignment conversation
 * - bob: 1 assignment conversation; one old conversation outside the 30-day range
 * - carol: nothing
 */
async function scenario() {
  const teacher = await createUser("teacher");
  const room = await createClassroom(teacher, { aiEnabled: true });
  const [alice, bob, carol] = [await createUser("student"), await createUser("student"), await createUser("student")];
  for (const s of [alice, bob, carol]) await enroll(room.id, s);
  const { versionIds } = await createPublishedPersona(teacher);
  const homework = await createAssignmentRow(teacher, room.id, versionIds[0]);
  const a = { id: homework, personaVersionId: versionIds[0] };

  await seedConversation({ student: alice, classroomId: room.id, messages: [
    { role: "user", at: daysAgo(2) },
    { role: "assistant", at: daysAgo(2) },
  ] });
  await seedConversation({ student: alice, classroomId: room.id, messages: [
    { role: "user", at: daysAgo(1), inputMode: "voice" },
    { role: "assistant", at: daysAgo(1) },
    { role: "user", at: daysAgo(1) },
    { role: "assistant", at: daysAgo(1) },
  ] });
  const aliceHomework = await seedConversation({ student: alice, classroomId: room.id, assignment: a, messages: [
    { role: "user", at: daysAgo(1) },
    { role: "assistant", at: daysAgo(1) },
  ] });
  await seedConversation({ student: bob, classroomId: room.id, assignment: a, messages: [
    { role: "user", at: daysAgo(3) },
    { role: "assistant", at: daysAgo(3) },
  ] });
  await seedConversation({ student: bob, classroomId: room.id, messages: [
    { role: "user", at: daysAgo(45) },
    { role: "assistant", at: daysAgo(45) },
  ] });
  return { teacher, room, alice, bob, carol, homework, versionId: versionIds[0], aliceHomework };
}

describe("classroom analytics", () => {
  it("counts stored messages in the range for currently enrolled students", async () => {
    const { teacher, room, alice, bob, carol } = await scenario();
    signInAs(teacher);
    const data = await getClassroomAnalytics(room.id, {});

    expect(data.summary).toEqual({ conversations: 4, activeStudents: 2, studentMessages: 5, replies: 5, voiceMessages: 1 });
    expect(data.enrolled).toBe(3);
    expect(data.filters.range.days).toBe(30);
    expect(data.trend).toHaveLength(30);
    expect(data.trend.reduce((sum, p) => sum + p.studentMessages, 0)).toBe(5);

    const byStudent = Object.fromEntries(data.students.rows.map((s) => [s.id, [s.conversations, s.studentMessages]]));
    expect(byStudent).toEqual({ [alice.id]: [3, 4], [bob.id]: [1, 1], [carol.id]: [0, 0] });

    expect(data.assignments).toEqual([expect.objectContaining({ participants: 2, conversations: 2, studentMessages: 2 })]);
    const personas = Object.fromEntries(data.personas.map((p) => [p.label, p.conversations]));
    expect(personas).toEqual({ "Varsayılan robot (genel sohbet)": 2, "Adım Adım Mentor v1 · sürüm 1": 2 });
    expect(data.transcripts).toBe(false);
    expect(data.conversations).toBeNull();
  });

  it("filters by student, chat, assignment, persona and date range", async () => {
    const { teacher, room, alice, bob, homework, versionId } = await scenario();
    signInAs(teacher);
    const summary = async (params: Record<string, string>) => (await getClassroomAnalytics(room.id, params)).summary;

    expect((await summary({ ogrenci: alice.id })).studentMessages).toBe(4);
    expect((await summary({ odev: "genel" })).conversations).toBe(2);
    expect((await summary({ odev: homework })).conversations).toBe(2);
    expect((await summary({ persona: "varsayilan" })).studentMessages).toBe(3);
    expect((await summary({ persona: versionId })).activeStudents).toBe(2);
    expect((await summary({ ogrenci: bob.id, odev: "genel" })).studentMessages).toBe(0); // the old one is out of range

    const today = istanbulDate(new Date());
    const longAgo = istanbulDate(daysAgo(60));
    expect((await summary({ baslangic: longAgo, bitis: today, ogrenci: bob.id })).studentMessages).toBe(2);
    const invalid = await getClassroomAnalytics(room.id, { baslangic: today, bitis: longAgo });
    expect(invalid.filters.range.problem).toMatch(/Bitiş tarihi/);
  });

  it("drops students who left the class and never counts teacher reviews as learning", async () => {
    const { teacher, room, alice, aliceHomework } = await scenario();
    await db.insert(responseReview).values({ messageId: aliceHomework.messages[1].id, reviewerId: teacher.id, verdict: "incorrect" });
    signInAs(teacher);
    const before = await getClassroomAnalytics(room.id, {});
    expect(before.personas.find((p) => p.versionId)?.flagged).toEqual({ incorrect: 1, helpful: 0, review: 0 });

    await db.delete(enrollment).where(eq(enrollment.studentId, alice.id));
    const after = await getClassroomAnalytics(room.id, {});
    expect(after.summary).toMatchObject({ activeStudents: 1, studentMessages: 1 });
    expect(after.students.rows.map((s) => s.id)).not.toContain(alice.id);
    expect(after.enrolled).toBe(2);
  });

  it("paginates the student table", async () => {
    const teacher = await createUser("teacher");
    const room = await createClassroom(teacher);
    for (let i = 0; i < 27; i++) await enroll(room.id, await createUser("student"));
    signInAs(teacher);
    const first = await getClassroomAnalytics(room.id, {});
    const second = await getClassroomAnalytics(room.id, { sayfa: "2" });
    expect([first.students.rows.length, second.students.rows.length, first.students.pageCount]).toEqual([25, 2, 2]);
    expect(new Set([...first.students.rows, ...second.students.rows].map((s) => s.id)).size).toBe(27);
  });

  it("is only for the class's own teacher", async () => {
    const { room } = await scenario();
    signInAs(await createUser("teacher"));
    await expect(getClassroomAnalytics(room.id, {})).rejects.toThrow(); // notFound
    for (const role of ["student", "admin"] as const) {
      signInAs(await createUser(role));
      await expect(getClassroomAnalytics(room.id, {})).rejects.toThrow(/REDIRECT/);
    }
  });
});
