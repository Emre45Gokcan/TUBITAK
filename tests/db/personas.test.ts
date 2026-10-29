import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import { auditEvent, persona, personaVersion } from "@/db/schema";
import { type PersonaConfig, personaFormDefaults } from "@/lib/persona";
import { findPersonaTemplate } from "@/lib/persona-templates";
import { setAiEnabledAction } from "@/server/actions/classrooms";
import {
  createPersonaAction,
  duplicatePersonaAction,
  publishPersonaAction,
  setPersonaArchivedAction,
  updatePersonaAction,
} from "@/server/actions/personas";
import { getMyPersona, listPreviewOptions } from "@/server/queries/personas";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createUser, enroll, talkRequest } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  vi.restoreAllMocks();
});

const socratic = findPersonaTemplate("sokratik-analist")!;

function editorForm(config: PersonaConfig, overrides: Record<string, string> = {}, extra: Record<string, string> = {}) {
  const data = new FormData();
  const values = { ...personaFormDefaults(config), ...overrides };
  for (const [key, value] of Object.entries(values)) if (key !== "subjects") data.set(key, value);
  for (const subject of values.subjects.split(",")) data.append("subjects", subject);
  for (const [key, value] of Object.entries(extra)) data.set(key, value);
  return data;
}

const idForm = (personaId: string, extra: Record<string, string> = {}) => {
  const data = new FormData();
  data.set("personaId", personaId);
  for (const [key, value] of Object.entries(extra)) data.set(key, value);
  return data;
};

/** Server Actions end with redirect(); this returns where they redirected to. */
async function redirectedTo(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    const digest = (error as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw error;
  }
  throw new Error("expected a redirect");
}

async function createFromTemplate(teacher: CurrentUser) {
  signInAs(teacher);
  const target = await redirectedTo(createPersonaAction({}, editorForm(socratic.config, {}, { template: socratic.key })));
  return target.split("/").pop()!;
}

/** Drizzle wraps Postgres errors; the trigger's message is on `cause`. */
async function rejectsAsImmutable(run: Promise<unknown>) {
  const error = await run.then(
    () => null,
    (e: Error & { cause?: Error }) => e,
  );
  expect(error, "expected the database to refuse").not.toBeNull();
  expect((error!.cause ?? error!).message).toMatch(/immutable/);
}

async function auditActions(personaId: string) {
  const rows = await db
    .select({ action: auditEvent.action, actorId: auditEvent.actorId, details: auditEvent.details })
    .from(auditEvent)
    .where(eq(auditEvent.targetId, personaId))
    .orderBy(auditEvent.createdAt);
  return rows;
}

describe("persona lifecycle", () => {
  it("create from template → edit → publish v1 → edit → publish v2; published versions never change", async () => {
    const teacher = await createUser("teacher");
    const id = await createFromTemplate(teacher);
    const [created] = await db.select().from(persona).where(eq(persona.id, id));
    expect(created).toMatchObject({ ownerId: teacher.id, name: "Sokratik Analist", revision: 1, copiedFrom: "template:sokratik-analist" });

    // Edit the draft: rename, another look, fewer hints.
    const edit1 = await redirectedTo(
      updatePersonaAction(id, 1, {}, editorForm(socratic.config, { name: "Fonksiyon Koçu", avatar: "forest", hintLimit: "1" })),
    );
    expect(edit1).toBe(`/ogretmen/personalar/${id}`);

    expect((await publishPersonaAction({}, idForm(id))).success).toContain("Sürüm 1");
    expect((await publishPersonaAction({}, idForm(id))).error).toBe("Yayımlanmamış bir değişiklik yok.");

    await redirectedTo(updatePersonaAction(id, 2, {}, editorForm(socratic.config, { name: "Fonksiyon Koçu 2", method: "step_by_step" })));
    expect((await publishPersonaAction({}, idForm(id))).success).toContain("Sürüm 2");

    const versions = await db.select().from(personaVersion).where(eq(personaVersion.personaId, id)).orderBy(personaVersion.version);
    expect(versions.map((v) => [v.version, v.config.character.name, v.config.teaching.method, v.config.teaching.hintLimit])).toEqual([
      [1, "Fonksiyon Koçu", "socratic", 1],
      [2, "Fonksiyon Koçu 2", "step_by_step", 3],
    ]);
    expect(versions.every((v) => v.createdById === teacher.id)).toBe(true);

    expect((await auditActions(id)).map((e) => [e.action, e.details])).toEqual([
      ["persona.create", { copiedFrom: "template:sokratik-analist" }],
      ["persona.update", { fields: ["name", "avatar", "hintLimit"], revision: 2 }],
      ["persona.publish", expect.objectContaining({ version: 1, revision: 2 })],
      // The second edit starts from the template again, so the look and hints change back too.
      ["persona.update", { fields: ["name", "avatar", "method", "hintLimit"], revision: 3 }],
      ["persona.publish", expect.objectContaining({ version: 2, revision: 3 })],
    ]);

    const detail = await getMyPersona(id);
    expect(detail).toMatchObject({ status: "published", unpublishedChanges: false });
    expect(detail.versions.map((v) => v.version)).toEqual([2, 1]);
  });

  it("the database refuses to change or delete published versions and audit events", async () => {
    const teacher = await createUser("teacher");
    const id = await createFromTemplate(teacher);
    await publishPersonaAction({}, idForm(id));

    await rejectsAsImmutable(db.update(personaVersion).set({ version: 99 }).where(eq(personaVersion.personaId, id)));
    await rejectsAsImmutable(db.execute(sql`update persona_version set config = '{}'::jsonb where persona_id = ${id}`));
    await rejectsAsImmutable(db.delete(personaVersion).where(eq(personaVersion.personaId, id)));
    await rejectsAsImmutable(db.execute(sql`update audit_event set action = 'x'`));
    await rejectsAsImmutable(db.execute(sql`delete from audit_event`));
    expect(await count("persona_version")).toBe(1);
  });

  it("refuses a save from an outdated page instead of overwriting newer changes", async () => {
    const teacher = await createUser("teacher");
    const id = await createFromTemplate(teacher);
    await redirectedTo(updatePersonaAction(id, 1, {}, editorForm(socratic.config, { name: "Yeni ad" })));
    const stale = await updatePersonaAction(id, 1, {}, editorForm(socratic.config, { name: "Eski sekme" }));
    expect(stale.error).toMatch(/başka bir yerde değiştirildi/);
    const [row] = await db.select().from(persona).where(eq(persona.id, id));
    expect(row.name).toBe("Yeni ad");
  });

  it("returns field errors with the editor's field names", async () => {
    signInAs(await createUser("teacher"));
    const result = await createPersonaAction({}, editorForm(socratic.config, { hintLimit: "9", gradeMin: "12", gradeMax: "9" }));
    expect(Object.keys(result.fieldErrors ?? {})).toEqual(expect.arrayContaining(["hintLimit", "gradeMax"]));
    expect(await count("persona")).toBe(0);
  });

  it("duplicates into a new draft and archives without losing versions", async () => {
    const teacher = await createUser("teacher");
    const id = await createFromTemplate(teacher);
    await publishPersonaAction({}, idForm(id));

    const copyId = (await redirectedTo(duplicatePersonaAction({}, idForm(id)))).split("/").pop()!;
    const [copy] = await db.select().from(persona).where(eq(persona.id, copyId));
    expect(copy).toMatchObject({ name: "Sokratik Analist (kopya)", copiedFrom: `persona:${id}`, publishedRevision: null });

    expect((await setPersonaArchivedAction({}, idForm(id, { archived: "true" }))).success).toBeTruthy();
    expect((await updatePersonaAction(id, 1, {}, editorForm(socratic.config))).error).toMatch(/Arşivlenmiş/);
    expect((await getMyPersona(id)).status).toBe("archived");
    expect(await count("persona_version")).toBe(1);
    await setPersonaArchivedAction({}, idForm(id, { archived: "false" }));
    expect((await getMyPersona(id)).status).toBe("published");
    expect((await auditActions(id)).map((e) => e.action).slice(-2)).toEqual(["persona.archive", "persona.restore"]);
  });
});

describe("persona ownership", () => {
  it("another teacher can't see, edit, publish, copy, archive or preview a teacher's persona", async () => {
    const owner = await createUser("teacher");
    const id = await createFromTemplate(owner);
    await publishPersonaAction({}, idForm(id));
    const [version] = await db.select().from(personaVersion).where(eq(personaVersion.personaId, id));
    const before = await db.select().from(persona).where(eq(persona.id, id));

    const other = await createUser("teacher");
    signInAs(other);
    await expect(getMyPersona(id)).rejects.toThrow();
    expect((await updatePersonaAction(id, 1, {}, editorForm(socratic.config, { name: "Ele geçirildi" }))).error).toBe("Persona bulunamadı.");
    expect((await publishPersonaAction({}, idForm(id))).error).toBe("Persona bulunamadı.");
    expect((await duplicatePersonaAction({}, idForm(id))).error).toBe("Persona bulunamadı.");
    expect((await setPersonaArchivedAction({}, idForm(id, { archived: "true" }))).error).toBe("Persona bulunamadı.");
    for (const ref of [`persona:${id}`, `version:${version.id}`]) {
      expect((await talk(talkRequest({ text: "x", persona: ref }))).status).toBe(404);
    }
    const options = await listPreviewOptions(other);
    expect(options.some((o) => o.ref.includes(id) || o.ref.includes(version.id))).toBe(false);

    expect(await db.select().from(persona).where(eq(persona.id, id))).toEqual(before);
    expect((await auditActions(id)).every((e) => e.actorId === owner.id)).toBe(true);
    expect(await count("persona")).toBe(1);
  });

  it("students and admins can't manage personas; admins may preview only the ready-made ones", async () => {
    const owner = await createUser("teacher");
    const id = await createFromTemplate(owner);

    for (const role of ["student", "admin"] as const) {
      signInAs(await createUser(role));
      await expect(createPersonaAction({}, editorForm(socratic.config))).rejects.toThrow(/REDIRECT/);
      await expect(updatePersonaAction(id, 1, {}, editorForm(socratic.config))).rejects.toThrow(/REDIRECT/);
      await expect(publishPersonaAction({}, idForm(id))).rejects.toThrow(/REDIRECT/);
      await expect(setPersonaArchivedAction({}, idForm(id, { archived: "true" }))).rejects.toThrow(/REDIRECT/);
    }
    // Still signed in as admin.
    expect((await talk(talkRequest({ text: "x", persona: `persona:${id}` }))).status).toBe(404);
    expect((await talk(talkRequest({ text: "x", persona: "template:hata-dedektifi" }))).status).toBe(200);
    expect(await count("persona_version")).toBe(0);
  });
});

describe("persona in the web robot", () => {
  it("a teacher preview answers with the chosen persona and still stores nothing about students", async () => {
    const teacher = await createUser("teacher");
    const id = await createFromTemplate(teacher);
    await redirectedTo(updatePersonaAction(id, 1, {}, editorForm(socratic.config, { name: "Türev Rehberi", language: "en" })));
    const reply = vi.spyOn(aiProviders, "generateReply");

    const response = await talk(talkRequest({ text: "Türev nedir?", persona: `persona:${id}` }));
    const body = await response.json();
    expect(body).toMatchObject({ success: true, preview: true, persona: "Türev Rehberi", sessionId: null });
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ channel: "web", personality: expect.stringContaining('Adın "Türev Rehberi"') }),
    );
    expect(reply.mock.calls[0][0].personality).toContain("İngilizce konuş");

    const template = await (await talk(talkRequest({ text: "x", persona: "template:arguman-atolyesi" }))).json();
    expect(template.persona).toBe("Argüman Atölyesi");
    const invalid = await talk(talkRequest({ text: "x", persona: "system:root" }));
    expect(invalid.status).toBe(400);
    expect(await count("learning_session")).toBe(0);
  });

  it("students can't choose a persona; they keep the default robot", async () => {
    const teacher = await createUser("teacher");
    const room = await createClassroom(teacher, { aiEnabled: true });
    const student = await createUser("student");
    await enroll(room.id, student);
    signInAs(student);

    const chosen = await talk(talkRequest({ classroomId: room.id, text: "x", persona: "template:sinav-stratejisti" }));
    expect(chosen.status).toBe(403);
    expect(await count("learning_message")).toBe(0);
    expect((await talk(talkRequest({ text: "x" }))).status).toBe(400); // no class: students always need one

    const reply = vi.spyOn(aiProviders, "generateReply");
    const ok = await (await talk(talkRequest({ classroomId: room.id, text: "Merhaba" }))).json();
    expect(ok.persona).toBeNull();
    expect(reply.mock.calls[0][0].personality).toContain("çalışma arkadaşısın");
  });

  it("records the web robot switch for a class in the audit log", async () => {
    const teacher = await createUser("teacher");
    const room = await createClassroom(teacher);
    signInAs(teacher);
    const data = new FormData();
    data.set("classroomId", room.id);
    data.set("aiEnabled", "true");
    await setAiEnabledAction({}, data);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.targetId, room.id));
    expect(event).toMatchObject({ action: "classroom.ai_enabled", actorId: teacher.id, targetType: "classroom" });
  });
});
