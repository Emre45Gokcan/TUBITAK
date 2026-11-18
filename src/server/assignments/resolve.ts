import "server-only";
import { and, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { assignment, classroom, personaVersion } from "@/db/schema";
import type { PersonalizationMode } from "@/lib/assessment";
import type { SourcesMode } from "@/lib/resources";
import { assignmentPolicySchema } from "@/lib/assignment";
import { type PersonaAvatar, personaConfigSchema } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import type { CompanionAccess } from "@/server/companion/access";
import { manageableBy } from "@/server/queries/classrooms";
import { RobotApiError } from "@/server/robot/errors";
import type { TurnConfig } from "@/server/robot/turn";
import { assignmentTurnConfig } from "./prompt";

export type ResolvedAssignment = {
  id: string;
  /** The assignment's class (from its row). */
  classroomId: string;
  revision: number;
  personaVersionId: string;
  personaLabel: string;
  avatar: PersonaAvatar;
  /** The teacher allows photos in this assignment (the platform gate is checked separately). */
  imagesEnabled: boolean;
  /** Teacher's resources for source-grounded answers (Phase 7B; the platform gate is checked separately). */
  sourcesMode: SourcesMode;
  /** Assignment and class settings for results-based help (the platform gate is checked separately). */
  personalization: { mode: PersonalizationMode; classEnabled: boolean; subject: string; topic: string };
  turnConfig: TurnConfig;
};

const NOT_FOUND = () => new RobotApiError(404, "NOT_FOUND", "Ödev bulunamadı.");

/**
 * The assignment a web robot turn runs under, resolved only from the database:
 * - student: a published, non-archived assignment of the class `access` already verified
 *   (enrolled, class open, web robot on). Drafts, archived assignments and other classes' ids: 404.
 *   An assignment whose chat the teacher switched off: 403.
 * - preview: any assignment in a class the teacher manages (admins: any class).
 * The persona version and help policy always come from the assignment row, never from the request.
 */
export async function resolveAssignmentForTalk(access: CompanionAccess, assignmentId: string): Promise<ResolvedAssignment> {
  if (!uuidSchema.safeParse(assignmentId).success) throw NOT_FOUND();

  const conditions: (SQL | undefined)[] = [eq(assignment.id, assignmentId)];
  if (access.purpose === "student") {
    conditions.push(eq(assignment.classroomId, access.classroom.id), isNotNull(assignment.publishedAt), isNull(assignment.archivedAt));
  } else {
    conditions.push(manageableBy(access.user));
    if (access.classroom) conditions.push(eq(assignment.classroomId, access.classroom.id));
  }

  const [row] = await db
    .select({
      id: assignment.id,
      classroomId: assignment.classroomId,
      sourcesMode: assignment.sourcesMode,
      title: assignment.title,
      instructions: assignment.instructions,
      subject: assignment.subject,
      topic: assignment.topic,
      gradeLevel: assignment.gradeLevel,
      learningObjective: assignment.learningObjective,
      policy: assignment.policy,
      revision: assignment.revision,
      personaVersionId: assignment.personaVersionId,
      imagesEnabled: assignment.imagesEnabled,
      personalization: assignment.personalization,
      chatEnabled: assignment.chatEnabled,
      classPersonalization: classroom.personalizationEnabled,
      config: personaVersion.config,
    })
    .from(assignment)
    .innerJoin(classroom, eq(classroom.id, assignment.classroomId))
    .innerJoin(personaVersion, eq(personaVersion.id, assignment.personaVersionId))
    .where(and(...conditions));
  if (!row) throw NOT_FOUND();
  // The teacher's per-assignment switch (Phase 7A). Previews still work, so it can be tested first.
  if (access.purpose === "student" && !row.chatEnabled) {
    throw new RobotApiError(403, "COMPANION_DISABLED", "Öğretmenin bu ödevde robotla sohbeti kapattı.");
  }

  const config = personaConfigSchema.safeParse(row.config);
  const policy = assignmentPolicySchema.safeParse(row.policy);
  if (!config.success || !policy.success) throw new RobotApiError(500, "INTERNAL", "Ödev ayarları okunamadı.");

  return {
    id: row.id,
    classroomId: row.classroomId,
    sourcesMode: row.sourcesMode,
    revision: row.revision,
    personaVersionId: row.personaVersionId,
    personaLabel: config.data.character.name,
    avatar: config.data.character.avatar,
    imagesEnabled: row.imagesEnabled,
    personalization: {
      mode: row.personalization,
      classEnabled: row.classPersonalization,
      subject: row.subject,
      topic: row.topic,
    },
    turnConfig: assignmentTurnConfig(config.data, { ...row, policy: policy.data }),
  };
}
