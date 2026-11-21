// Shared fixtures for the agent database tests (Phases 8A–8B). Synthetic data and mock AI only.
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { db } from "@/db";
import { assessmentRecord, assignment, assignmentResource, classroom, learningResource, resourceChunk } from "@/db/schema";
import { assessmentKey } from "@/lib/assessment";
import { saveAssignmentAgentAction, setClassroomAgentAction, updateAgentPolicyAction } from "@/server/actions/agent";
import type { Planner, PlannerAction } from "@/server/agent/types";
import { chunkVector } from "@/server/resources/service";
import type { CurrentUser } from "@/server/session";
import { createClassroom, createPublishedPersona, createUser, enroll } from "./helpers";
import { signInAs } from "./session-mock";

export const form = (values: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) for (const v of [value].flat()) data.append(key, v);
  return data;
};

export const ALL_TOOLS = ["resources_search", "performance_summary", "quizzes_available"];

export async function addRecord(roomId: string, student: CurrentUser, score: number, title: string) {
  await db.insert(assessmentRecord).values({
    classroomId: roomId,
    studentId: student.id,
    title,
    subject: "fizik",
    topic: "Kırılma",
    score,
    maxScore: 100,
    assessmentDate: "2026-11-02",
    key: assessmentKey({ subject: "fizik", topic: "Kırılma", title, date: "2026-11-02" }),
  });
}

/** A class with two students, results for both, linked teacher notes, and a published assignment. */
export async function scenario() {
  const teacher = await createUser("teacher");
  const otherTeacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher, { aiEnabled: true });
  await db.update(classroom).set({ personalizationEnabled: true }).where(eq(classroom.id, room.id));
  const otherRoom = await createClassroom(otherTeacher, { aiEnabled: true });
  const a = await createUser("student");
  const b = await createUser("student");
  const outsider = await createUser("student");
  await enroll(room.id, a);
  await enroll(room.id, b);
  await enroll(otherRoom.id, outsider);
  const { versionIds } = await createPublishedPersona(teacher);
  const [task] = await db
    .insert(assignment)
    .values({
      classroomId: room.id,
      createdById: teacher.id,
      title: "Sentetik ödev: kırılma",
      instructions: "Kırılma indisini açıkla.",
      subject: "fizik",
      topic: "Kırılma",
      gradeLevel: 10,
      learningObjective: "Kırılmayı açıklar.",
      personaVersionId: versionIds[0],
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      personalization: "topic",
      sourcesMode: "prefer",
      publishedAt: new Date(),
    })
    .returning();
  // Results: A low, B high (B's must never reach A's turns).
  await addRecord(room.id, a, 30, "A sınavı");
  await addRecord(room.id, b, 95, "B sınavı");
  // Teacher notes linked to the assignment.
  const [resource] = await db
    .insert(learningResource)
    .values({ classroomId: room.id, ownerId: teacher.id, title: "Işık notları", kind: "txt", storageKey: "learning-resources/00000000-0000-4000-8000-000000000001.txt", byteSize: 10, contentHash: "0".repeat(64), chunkCount: 1, charCount: 80 })
    .returning();
  const content = "Kırılma indisi n = c / v ile hesaplanır. Işık yavaşlayınca kırılır.";
  await db.insert(resourceChunk).values({ resourceId: resource.id, classroomId: room.id, ordinal: 0, page: null, heading: null, content, tsv: chunkVector(null, content) });
  await db.insert(assignmentResource).values({ assignmentId: task.id, resourceId: resource.id, classroomId: room.id });
  return { teacher, otherTeacher, admin, room, otherRoom, a, b, outsider, task };
}

export async function enablePlatform(admin: CurrentUser, extra: Record<string, string> = {}) {
  signInAs(admin);
  return updateAgentPolicyAction({}, form({ enabled: "on", studentRunsPerDay: "40", classRunsPerDay: "400", ...extra }));
}

export async function configure(teacher: CurrentUser, assignmentId: string, values: { tools?: string[]; strategies?: string[]; maxSteps?: string; enabled?: boolean } = {}) {
  signInAs(teacher);
  const [{ revision }] = await db.select({ revision: assignment.revision }).from(assignment).where(eq(assignment.id, assignmentId));
  return saveAssignmentAgentAction(
    assignmentId,
    revision,
    {},
    form({
      tool: values.tools ?? ALL_TOOLS,
      strategy: values.strategies ?? ["concept_review", "scaffolded_hints", "source_guided", "socratic"],
      maxSteps: values.maxSteps ?? "4",
      ...(values.enabled === false ? {} : { enabled: "on" }),
    }),
  );
}

export async function enableAll(s: Awaited<ReturnType<typeof scenario>>) {
  expect((await enablePlatform(s.admin)).success).toBeTruthy();
  signInAs(s.teacher);
  expect((await setClassroomAgentAction({}, form({ classroomId: s.room.id, enabled: "true" }))).success).toBeTruthy();
  expect((await configure(s.teacher, s.task.id)).success).toBeTruthy();
}


/** Plays back fixed actions (a compromised or broken model). */
export function scripted(actions: (PlannerAction | (() => Promise<PlannerAction>))[]): Planner {
  let i = 0;
  return {
    kind: "scripted",
    model: null,
    usage: () => ({ inputTokens: 0, outputTokens: 0, measured: false }),
    async next() {
      const action = actions[Math.min(i++, actions.length - 1)];
      return typeof action === "function" ? action() : action;
    },
  };
}

