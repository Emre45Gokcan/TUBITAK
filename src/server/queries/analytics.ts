import "server-only";
import { type SQL, and, asc, eq, inArray, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { assignment, classroom, enrollment, personaVersion, user } from "@/db/schema";
import { type AnalyticsFilters, type TrendPoint, fillTrend, parseAnalyticsFilters } from "@/lib/analytics";
import type { PersonaConfig } from "@/lib/persona";
import { uuidSchema } from "@/lib/validation";
import { defaultRetentionDays, transcriptAccessAllowed } from "@/server/privacy/config";
import { requireRole } from "@/server/session";

export const ANALYTICS_PAGE_SIZE = 25;

/**
 * The base of every dashboard number: stored messages in the date range, of sessions in this
 * class that match the filters, by students who are *currently* enrolled. Previews are never
 * stored, so they never count. Retention-deleted conversations are gone and don't count either.
 */
function messagesInScope(classroomId: string, f: AnalyticsFilters): SQL {
  const conditions: SQL[] = [
    sql`s.classroom_id = ${classroomId}`,
    sql`m.created_at >= ${f.range.start.toISOString()}::timestamptz`,
    sql`m.created_at < ${f.range.end.toISOString()}::timestamptz`,
  ];
  if (f.studentId) conditions.push(sql`s.student_id = ${f.studentId}`);
  if (f.assignment === "general") conditions.push(sql`s.assignment_id is null`);
  else if (f.assignment) conditions.push(sql`s.assignment_id = ${f.assignment}`);
  if (f.persona === "default") conditions.push(sql`s.persona_version_id is null`);
  else if (f.persona) conditions.push(sql`s.persona_version_id = ${f.persona}`);
  return sql`
    with msgs as (
      select m.id, m.role, m.input_mode, m.created_at, m.session_id, s.student_id, s.assignment_id, s.persona_version_id
      from learning_message m
      join learning_session s on s.id = m.session_id
      join enrollment e on e.classroom_id = s.classroom_id and e.student_id = s.student_id
      where ${sql.join(conditions, sql` and `)}
    )`;
}

async function rows<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}

/** The teacher's own class (404 otherwise), with its privacy settings. */
async function ownClassroom(classroomId: string) {
  const teacher = await requireRole("teacher");
  if (!uuidSchema.safeParse(classroomId).success) notFound();
  const [room] = await db
    .select({
      id: classroom.id,
      name: classroom.name,
      transcriptAccess: classroom.transcriptAccess,
      retentionDays: classroom.retentionDays,
    })
    .from(classroom)
    .where(and(eq(classroom.id, classroomId), eq(classroom.teacherId, teacher.id)));
  if (!room) notFound();
  return { teacher, room };
}

export async function getClassroomAnalytics(classroomId: string, params: Record<string, string | string[] | undefined>) {
  const { room } = await ownClassroom(classroomId);
  const filters = parseAnalyticsFilters(params, new Date());
  const scope = messagesInScope(room.id, filters);
  const offset = (filters.page - 1) * ANALYTICS_PAGE_SIZE;
  const transcripts = (await transcriptAccessAllowed()) && room.transcriptAccess;

  const [summary, trend, students, studentTotal, byAssignment, byPersona, options, conversations] = await Promise.all([
    rows<{ conversations: number; active_students: number; student_messages: number; replies: number; voice_messages: number }>(sql`
      ${scope}
      select count(distinct session_id)::int as conversations,
             count(distinct student_id)::int as active_students,
             (count(*) filter (where role = 'user'))::int as student_messages,
             (count(*) filter (where role = 'assistant'))::int as replies,
             (count(*) filter (where role = 'user' and input_mode = 'voice'))::int as voice_messages
      from msgs`),
    rows<{ bucket: string; student_messages: number; conversations: number }>(sql`
      ${scope}
      select to_char(date_trunc(${sql.raw(`'${filters.range.bucket}'`)}, created_at at time zone 'Europe/Istanbul'), 'YYYY-MM-DD') as bucket,
             (count(*) filter (where role = 'user'))::int as student_messages,
             count(distinct session_id)::int as conversations
      from msgs group by 1 order by 1`),
    rows<{ id: string; name: string; conversations: number; student_messages: number; last_activity: string | null }>(sql`
      ${scope}
      , per_student as (
        select student_id, count(distinct session_id)::int as conversations,
               (count(*) filter (where role = 'user'))::int as student_messages, max(created_at) as last_activity
        from msgs group by student_id
      )
      select u.id, u.name, coalesce(p.conversations, 0) as conversations,
             coalesce(p.student_messages, 0) as student_messages, p.last_activity
      from enrollment e
      join "user" u on u.id = e.student_id
      left join per_student p on p.student_id = u.id
      where e.classroom_id = ${room.id} ${filters.studentId ? sql`and u.id = ${filters.studentId}` : sql``}
      order by u.name, u.id
      limit ${ANALYTICS_PAGE_SIZE} offset ${offset}`),
    db.$count(enrollment, eq(enrollment.classroomId, room.id)),
    rows<{ id: string; title: string; status: string; persona_version_id: string; participants: number; conversations: number; student_messages: number }>(sql`
      ${scope}
      , per_assignment as (
        select assignment_id, count(distinct student_id)::int as participants,
               count(distinct session_id)::int as conversations,
               (count(*) filter (where role = 'user'))::int as student_messages
        from msgs where assignment_id is not null group by assignment_id
      )
      select a.id, a.title, case when a.archived_at is not null then 'archived' when a.published_at is not null then 'published' else 'draft' end as status,
             a.persona_version_id, coalesce(p.participants, 0) as participants,
             coalesce(p.conversations, 0) as conversations, coalesce(p.student_messages, 0) as student_messages
      from assignment a left join per_assignment p on p.assignment_id = a.id
      where a.classroom_id = ${room.id} and (a.published_at is not null or p.assignment_id is not null)
      order by a.created_at desc`),
    rows<{ persona_version_id: string | null; participants: number; conversations: number; student_messages: number; flagged_incorrect: number; flagged_helpful: number; flagged_review: number }>(sql`
      ${scope}
      select msgs.persona_version_id,
             count(distinct msgs.student_id)::int as participants,
             count(distinct msgs.session_id)::int as conversations,
             (count(*) filter (where msgs.role = 'user'))::int as student_messages,
             (count(r.id) filter (where r.verdict = 'incorrect'))::int as flagged_incorrect,
             (count(r.id) filter (where r.verdict = 'helpful'))::int as flagged_helpful,
             (count(r.id) filter (where r.verdict = 'needs_review'))::int as flagged_review
      from msgs left join response_review r on r.message_id = msgs.id
      group by msgs.persona_version_id
      order by conversations desc`),
    filterOptions(room.id),
    transcripts ? conversationList(scope, filters) : Promise.resolve(null),
  ]);

  const versionIds = [
    ...new Set([...byPersona.map((p) => p.persona_version_id), ...byAssignment.map((a) => a.persona_version_id)].filter(Boolean)),
  ] as string[];
  const labels = await versionLabels(versionIds);
  const s = summary[0];

  return {
    classroom: room,
    filters,
    options,
    retentionDays: room.retentionDays ?? defaultRetentionDays(),
    transcripts,
    enrolled: studentTotal,
    summary: {
      conversations: s.conversations,
      activeStudents: s.active_students,
      studentMessages: s.student_messages,
      replies: s.replies,
      voiceMessages: s.voice_messages,
    },
    trend: fillTrend(
      filters.range,
      trend.map<TrendPoint>((t) => ({ bucket: t.bucket, studentMessages: t.student_messages, conversations: t.conversations })),
    ),
    students: {
      rows: students.map((r) => ({
        id: r.id,
        name: r.name,
        conversations: r.conversations,
        studentMessages: r.student_messages,
        lastActivity: r.last_activity ? new Date(r.last_activity) : null,
      })),
      page: filters.page,
      pageCount: Math.max(1, Math.ceil((filters.studentId ? 1 : studentTotal) / ANALYTICS_PAGE_SIZE)),
    },
    assignments: byAssignment.map((a) => ({
      id: a.id,
      title: a.title,
      status: a.status,
      persona: labels.get(a.persona_version_id) ?? "—",
      participants: a.participants,
      conversations: a.conversations,
      studentMessages: a.student_messages,
    })),
    personas: byPersona.map((p) => ({
      versionId: p.persona_version_id,
      label: p.persona_version_id ? (labels.get(p.persona_version_id) ?? "—") : "Varsayılan robot (genel sohbet)",
      participants: p.participants,
      conversations: p.conversations,
      studentMessages: p.student_messages,
      flagged: { incorrect: p.flagged_incorrect, helpful: p.flagged_helpful, review: p.flagged_review },
    })),
    conversations,
  };
}

async function versionLabels(ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const found = await db
    .select({ id: personaVersion.id, version: personaVersion.version, config: personaVersion.config })
    .from(personaVersion)
    .where(inArray(personaVersion.id, ids));
  return new Map(found.map((v) => [v.id, `${(v.config as PersonaConfig).character.name} · sürüm ${v.version}`]));
}

/** Choices for the filter form: the class's students, assignments and persona versions in use. */
async function filterOptions(classroomId: string) {
  const [students, assignments, versions] = await Promise.all([
    db
      .select({ id: user.id, name: user.name })
      .from(enrollment)
      .innerJoin(user, eq(user.id, enrollment.studentId))
      .where(eq(enrollment.classroomId, classroomId))
      .orderBy(asc(user.name)),
    db
      .select({ id: assignment.id, title: assignment.title })
      .from(assignment)
      .where(eq(assignment.classroomId, classroomId))
      .orderBy(asc(assignment.title)),
    rows<{ id: string; version: number; config: PersonaConfig }>(sql`
      select distinct v.id, v.version, v.config
      from persona_version v
      where v.id in (
        select persona_version_id from assignment where classroom_id = ${classroomId}
        union
        select persona_version_id from learning_session where classroom_id = ${classroomId} and persona_version_id is not null
      )`),
  ]);
  return {
    students,
    assignments,
    personas: versions
      .map((v) => ({ id: v.id, label: `${v.config.character.name} · sürüm ${v.version}` }))
      .sort((a, b) => a.label.localeCompare(b.label, "tr")),
  };
}

/** Conversations with activity in the range, newest first (only listed where transcripts are allowed). */
async function conversationList(scope: SQL, f: AnalyticsFilters) {
  const offset = (f.conversationPage - 1) * ANALYTICS_PAGE_SIZE;
  const [list, [{ total }]] = await Promise.all([
    rows<{ id: string; student_name: string; assignment_title: string | null; persona_version_id: string | null; messages: number; last_activity: string }>(sql`
      ${scope}
      , per_session as (
        select session_id, count(*)::int as messages, max(created_at) as last_activity from msgs group by session_id
      )
      select s.id, u.name as student_name, a.title as assignment_title, s.persona_version_id, p.messages, p.last_activity
      from per_session p
      join learning_session s on s.id = p.session_id
      join "user" u on u.id = s.student_id
      left join assignment a on a.id = s.assignment_id
      order by p.last_activity desc, s.id
      limit ${ANALYTICS_PAGE_SIZE} offset ${offset}`),
    rows<{ total: number }>(sql`${scope} select count(distinct session_id)::int as total from msgs`),
  ]);
  const labels = await versionLabels([...new Set(list.map((c) => c.persona_version_id).filter(Boolean))] as string[]);
  return {
    rows: list.map((c) => ({
      id: c.id,
      studentName: c.student_name,
      assignmentTitle: c.assignment_title,
      persona: c.persona_version_id ? (labels.get(c.persona_version_id) ?? "—") : "Varsayılan robot",
      messages: c.messages,
      lastActivity: new Date(c.last_activity),
    })),
    page: f.conversationPage,
    pageCount: Math.max(1, Math.ceil(total / ANALYTICS_PAGE_SIZE)),
  };
}
