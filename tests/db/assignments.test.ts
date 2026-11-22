import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import { assignment, auditEvent, learningSession, personaVersion } from "@/db/schema";
import {
  createAssignmentAction,
  publishAssignmentAction,
  setAssignmentArchivedAction,
  updateAssignmentAction,
} from "@/server/actions/assignments";
import { setPersonaArchivedAction } from "@/server/actions/personas";
import { getTeacherAssignment, listStudentAssignments } from "@/server/queries/assignments";
import { getStudentCompanion } from "@/server/queries/companion";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createPublishedPersona, createUser, enroll, redirectedTo, setPlatformFeature, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  vi.restoreAllMocks();
  delete process.env.VERCEL;
});

function assignmentForm(personaVersionId: string, overrides: Record<string, string> = {}) {
  const data = new FormData();
  const values = {
    title: "Newton'un ikinci yasası",
    instructions: "Verilen üç durumda net kuvveti ve ivmeyi bul.",
    subject: "fizik",
    topic: "Kuvvet ve hareket",
    gradeLevel: "9",
    learningObjective: "F = m·a ilişkisini uygulayabilir.",
    dueAt: "",
    personaVersionId,
    hintLimit: "1",
    answerPolicy: "hints_only",
    responseLength: "",
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const idForm = (assignmentId: string, extra: Record<string, string> = {}) => {
  const data = new FormData();
  data.set("assignmentId", assignmentId);
  for (const [key, value] of Object.entries(extra)) data.set(key, value);
  return data;
};

/** A teacher, an open class with one student, a persona with two published versions. */
async function scenario() {
  const teacher = await createUser("teacher");
  const room = await createClassroom(teacher, { aiEnabled: true });
  const student = await createUser("student");
  await enroll(room.id, student);
  const { personaId, versionIds } = await createPublishedPersona(teacher, { versions: 2 });
  return { teacher, room, student, personaId, versionIds };
}

async function createAssignment(teacher: CurrentUser, classroomId: string, versionId: string, publish = true) {
  signInAs(teacher);
  const target = await redirectedTo(createAssignmentAction(classroomId, {}, assignmentForm(versionId)));
  const id = target.split("/").pop()!;
  if (publish) expect((await publishAssignmentAction({}, idForm(id))).success).toBeTruthy();
  return id;
}

async function json(response: Response) {
  return { status: response.status, body: await response.json() };
}

describe("assignment lifecycle (teacher)", () => {
  it("creates a draft pinned to a version, publishes it, and records both", async () => {
    const { teacher, room, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0], false);

    const [row] = await db.select().from(assignment).where(eq(assignment.id, id));
    expect(row).toMatchObject({
      classroomId: room.id,
      createdById: teacher.id,
      personaVersionId: versionIds[0],
      revision: 1,
      publishedAt: null,
      policy: { hintLimit: 1, answerPolicy: "hints_only", responseLength: null },
    });
    expect((await getTeacherAssignment(room.id, id)).status).toBe("draft");

    expect((await publishAssignmentAction({}, idForm(id))).success).toBeTruthy();
    expect((await publishAssignmentAction({}, idForm(id))).error).toMatch(/zaten yayımlanmış/);
    const events = await db.select().from(auditEvent).where(eq(auditEvent.targetId, id)).orderBy(auditEvent.createdAt);
    expect(events.map((e) => e.action)).toEqual(["assignment.create", "assignment.publish"]);
    expect(events[0].details).toMatchObject({ personaVersionId: versionIds[0], classroomId: room.id });
  });

  it("only uses the teacher's own, active persona versions, in the teacher's own open classes", async () => {
    const { teacher, room, personaId, versionIds } = await scenario();
    const other = await createUser("teacher");
    const foreign = await createPublishedPersona(other);
    const otherRoom = await createClassroom(other, { aiEnabled: true });
    const archivedRoom = await createClassroom(teacher, { archived: true });

    signInAs(teacher);
    const foreignVersion = await createAssignmentAction(room.id, {}, assignmentForm(foreign.versionIds[0]));
    expect(foreignVersion.fieldErrors?.personaVersionId).toBeDefined();
    expect((await createAssignmentAction(otherRoom.id, {}, assignmentForm(versionIds[0]))).error).toMatch(/Sınıf bulunamadı/);
    expect((await createAssignmentAction(archivedRoom.id, {}, assignmentForm(versionIds[0]))).error).toMatch(/arşivlenmiş/);

    await setPersonaArchivedAction({}, (() => { const f = new FormData(); f.set("personaId", personaId); f.set("archived", "true"); return f; })());
    expect((await createAssignmentAction(room.id, {}, assignmentForm(versionIds[0]))).fieldErrors?.personaVersionId).toBeDefined();
    expect(await count("assignment")).toBe(0);
  });

  it("publishing a newer persona version never changes the assignment; the teacher switches explicitly", async () => {
    const { teacher, room, personaId, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);

    // A third version appears (as publishPersonaAction would create it).
    const [{ config }] = await db.select({ config: personaVersion.config }).from(personaVersion).where(eq(personaVersion.id, versionIds[1]));
    await db.insert(personaVersion).values({ personaId, version: 3, config, createdById: teacher.id });
    const unchanged = await getTeacherAssignment(room.id, id);
    expect(unchanged.assignment.personaVersionId).toBe(versionIds[0]);
    expect(unchanged.newerPersonaVersion).toBe(3);

    await redirectedTo(updateAssignmentAction(id, 1, {}, assignmentForm(versionIds[1])));
    const [row] = await db.select().from(assignment).where(eq(assignment.id, id));
    expect(row).toMatchObject({ personaVersionId: versionIds[1], revision: 2 });
    const [event] = await db
      .select()
      .from(auditEvent)
      .where(sql`${auditEvent.targetId} = ${id} and ${auditEvent.action} = 'assignment.update'`);
    expect(event.details).toEqual({
      fields: ["personaVersionId"],
      revision: 2,
      personaVersion: { from: versionIds[0], to: versionIds[1] },
    });

    // A save from an outdated page is refused; an archived assignment can't be edited.
    expect((await updateAssignmentAction(id, 1, {}, assignmentForm(versionIds[0]))).error).toMatch(/başka bir yerde/);
    await setAssignmentArchivedAction({}, idForm(id, { archived: "true" }));
    expect((await updateAssignmentAction(id, 2, {}, assignmentForm(versionIds[0]))).error).toMatch(/Arşivlenmiş/);
  });

  it("another teacher, an admin or a student can't read or change the assignment", async () => {
    const { teacher, room, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);
    const before = await db.select().from(assignment).where(eq(assignment.id, id));

    signInAs(await createUser("teacher"));
    await expect(getTeacherAssignment(room.id, id)).rejects.toThrow();
    expect((await updateAssignmentAction(id, 1, {}, assignmentForm(versionIds[1]))).error).toBe("Ödev bulunamadı.");
    expect((await setAssignmentArchivedAction({}, idForm(id, { archived: "true" }))).error).toBe("Ödev bulunamadı.");

    for (const role of ["admin", "student"] as const) {
      signInAs(await createUser(role));
      await expect(createAssignmentAction(room.id, {}, assignmentForm(versionIds[0]))).rejects.toThrow(/REDIRECT/);
      await expect(updateAssignmentAction(id, 1, {}, assignmentForm(versionIds[1]))).rejects.toThrow(/REDIRECT/);
      await expect(publishAssignmentAction({}, idForm(id))).rejects.toThrow(/REDIRECT/);
    }
    expect(await db.select().from(assignment).where(eq(assignment.id, id))).toEqual(before);
  });
});

describe("assignment chat (student)", () => {
  it("answers with the assigned persona version and policy, and stores both with the session", async () => {
    const { teacher, room, student, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);
    const reply = vi.spyOn(aiProviders, "generateReply");

    signInAs(student);
    expect((await listStudentAssignments(room.id)).map((a) => a.id)).toEqual([id]);
    const { status, body } = await json(await talk(talkRequest({ classroomId: room.id, assignmentId: id, text: "İvme nedir?" })));
    expect(status).toBe(200);
    expect(body).toMatchObject({ assignmentId: id, persona: "Adım Adım Mentor v1", sessionRestarted: false, preview: false });

    const personality = reply.mock.calls[0][0].personality;
    expect(personality).toContain('Adın "Adım Adım Mentor v1"');
    expect(personality).toContain("Newton'un ikinci yasası");
    expect(personality).toContain("en fazla 1 ipucu"); // the assignment's override, not the persona's 2
    expect(personality).toContain("hiçbir durumda verme");

    const [session] = await db.select().from(learningSession).where(eq(learningSession.id, body.sessionId));
    expect(session).toMatchObject({ studentId: student.id, classroomId: room.id, assignmentId: id, personaVersionId: versionIds[0], assignmentRevision: 1 });
  });

  it("students can't override the persona or reach drafts, archived or other classes' assignments", async () => {
    const { teacher, room, student, versionIds } = await scenario();
    const published = await createAssignment(teacher, room.id, versionIds[0]);
    const draft = await createAssignment(teacher, room.id, versionIds[0], false);
    const archived = await createAssignment(teacher, room.id, versionIds[0]);
    await setAssignmentArchivedAction({}, idForm(archived, { archived: "true" }));
    const otherRoom = await createClassroom(teacher, { aiEnabled: true });
    const elsewhere = await createAssignment(teacher, otherRoom.id, versionIds[0]);

    signInAs(student);
    const override = await talk(talkRequest({ classroomId: room.id, assignmentId: published, persona: "template:sinav-stratejisti", text: "x" }));
    expect(override.status).toBe(403);
    for (const assignmentId of [draft, archived, elsewhere, "00000000-0000-4000-8000-000000000000"]) {
      expect((await talk(talkRequest({ classroomId: room.id, assignmentId, text: "x" }))).status, assignmentId).toBe(404);
    }
    // Not enrolled in the other class: the class itself is refused first.
    expect((await talk(talkRequest({ classroomId: otherRoom.id, assignmentId: elsewhere, text: "x" }))).status).toBe(404);
    expect((await listStudentAssignments(room.id)).map((a) => a.id)).toEqual([published]);
    expect(await count("learning_session")).toBe(0);
  });

  it("respects the class web robot switch and the production switch", async () => {
    const { teacher, student, versionIds } = await scenario();
    const closed = await createClassroom(teacher, { aiEnabled: false });
    await enroll(closed.id, student);
    const id = await createAssignment(teacher, closed.id, versionIds[0]);

    signInAs(student);
    const off = await json(await talk(talkRequest({ classroomId: closed.id, assignmentId: id, text: "x" })));
    expect([off.status, off.body.error.code]).toEqual([403, "COMPANION_DISABLED"]);
    expect((await listStudentAssignments(closed.id)).map((a) => a.id)).toEqual([id]); // visible, chat closed
    await setPlatformFeature("webRobot", false);
    expect((await talk(talkRequest({ classroomId: closed.id, assignmentId: id, text: "x" }))).status).toBe(503);
  });

  it("keeps general chat and assignment chat apart", async () => {
    const { teacher, room, student, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);
    signInAs(student);
    const general = await json(await talk(talkRequest({ classroomId: room.id, text: "genel soru" })));
    const assigned = await json(await talk(talkRequest({ classroomId: room.id, assignmentId: id, text: "ödev sorusu" })));
    expect(general.body).toMatchObject({ assignmentId: null, persona: null });

    // A session id only works in the chat it belongs to.
    expect((await talk(talkRequest({ classroomId: room.id, assignmentId: id, sessionId: general.body.sessionId, text: "x" }))).status).toBe(404);
    expect((await talk(talkRequest({ classroomId: room.id, sessionId: assigned.body.sessionId, text: "x" }))).status).toBe(404);

    const [generalRow] = await db.select().from(learningSession).where(eq(learningSession.id, general.body.sessionId));
    expect(generalRow).toMatchObject({ assignmentId: null, personaVersionId: null, assignmentRevision: null });
    const page = await getStudentCompanion(room.id);
    expect(page.session?.id).toBe(general.body.sessionId);
    expect(page.session?.messages.map((m) => m.content)).not.toContain("ödev sorusu");
  });

  it("after the teacher edits the assignment, the next turn starts a new session under the new version", async () => {
    const { teacher, room, student, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);
    signInAs(student);
    const first = await json(await talk(talkRequest({ classroomId: room.id, assignmentId: id, text: "1" })));

    signInAs(teacher);
    await redirectedTo(updateAssignmentAction(id, 1, {}, assignmentForm(versionIds[1], { hintLimit: "0" })));

    signInAs(student);
    const reply = vi.spyOn(aiProviders, "generateReply");
    const second = await json(
      await talk(talkRequest({ classroomId: room.id, assignmentId: id, sessionId: first.body.sessionId, text: "2" })),
    );
    expect(second.body).toMatchObject({ sessionRestarted: true, persona: "Adım Adım Mentor v2" });
    expect(second.body.sessionId).not.toBe(first.body.sessionId);
    expect(reply.mock.calls[0][0].history).toEqual([]); // the old conversation isn't carried over
    expect(reply.mock.calls[0][0].personality).toContain("İpucu verme");

    const third = await json(
      await talk(talkRequest({ classroomId: room.id, assignmentId: id, sessionId: second.body.sessionId, text: "3" })),
    );
    expect(third.body).toMatchObject({ sessionRestarted: false, sessionId: second.body.sessionId });

    const sessions = await db
      .select({ version: learningSession.personaVersionId, revision: learningSession.assignmentRevision })
      .from(learningSession)
      .orderBy(learningSession.createdAt);
    expect(sessions).toEqual([
      { version: versionIds[0], revision: 1 },
      { version: versionIds[1], revision: 2 },
    ]);
  });

  it("the database refuses a half-filled assignment session", async () => {
    const { teacher, room, student, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0]);
    const insert = db.insert(learningSession).values({ studentId: student.id, classroomId: room.id, assignmentId: id });
    const error = await insert.then(() => null, (e: Error & { cause?: Error }) => e);
    expect((error?.cause ?? error)?.message).toMatch(/learning_session_assignment_complete/);
  });
});

describe("assignment preview (teacher)", () => {
  it("uses the assignment's persona and policy and stores nothing; other teachers get 404", async () => {
    const { teacher, room, versionIds } = await scenario();
    const id = await createAssignment(teacher, room.id, versionIds[0], false);
    const reply = vi.spyOn(aiProviders, "generateReply");

    signInAs(teacher);
    const { status, body } = await json(await talk(talkRequest({ classroomId: room.id, assignmentId: id, text: "önizleme" })));
    expect(status).toBe(200);
    expect(body).toMatchObject({ preview: true, sessionId: null, persona: "Adım Adım Mentor v1", assignmentId: id });
    expect(reply.mock.calls[0][0].personality).toContain("Newton'un ikinci yasası");
    expect((await talk(talkRequest({ classroomId: room.id, assignmentId: id, persona: "default", text: "x" }))).status).toBe(400);
    expect(await count("learning_session")).toBe(0);

    signInAs(await createUser("teacher"));
    expect((await talk(talkRequest({ assignmentId: id, text: "x" }))).status).toBe(404);
  });
});
