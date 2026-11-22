import { readdir, readFile, utimes } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as talk } from "@/app/api/companion/talk/route";
import { GET as viewImage } from "@/app/api/companion/images/[id]/route";
import { GET as exportData } from "@/app/api/ogrenci/verilerim/route";
import { GET as downloadImage } from "@/app/api/ogrenci/verilerim/gorseller/[id]/route";
import { db } from "@/db";
import {
  actionRateLimit,
  assignment,
  auditEvent,
  deletionRequest,
  enrollment,
  learningMessage,
  learningSession,
  storageDeletionQueue,
  studentImage,
  user,
} from "@/db/schema";
import { COMPANION_LIMITS, COMPANION_MAX_IMAGE_BYTES } from "@/lib/companion-config";
import { updateAssignmentAction } from "@/server/actions/assignments";
import { completeDeletionRequestAction, createDeletionRequestAction, updateClassroomPrivacyAction } from "@/server/actions/privacy";
import { imageStore } from "@/server/images/config";
import { processStorageDeletions, queueOrphanedImages } from "@/server/images/lifecycle";
import { newImageKey } from "@/server/images/store";
import { EXIF_MARKER, syntheticImage } from "@/server/images/test-images";
import { runRetentionCleanup } from "@/server/privacy/retention";
import { RobotApiError } from "@/server/robot/errors";
import { aiProviders } from "@/server/robot/providers";
import type { CurrentUser } from "@/server/session";
import { count, createClassroom, createPublishedPersona, createUser, daysAgo, enroll, getRequest, params, redirectedTo, setPlatformFeature, talkRequest, wavFile } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  vi.restoreAllMocks();
  signInAs(null);
  for (const key of ["VERCEL", "WEB_ROBOT_ENABLED", "IMAGE_STORAGE", "STUDENT_IMAGES_ENABLED", "TRANSCRIPT_ACCESS_ENABLED"]) {
    delete process.env[key];
  }
});

const STORAGE_DIR = path.join(process.env.IMAGE_STORAGE_DIR!, "student-images");

async function storedFiles(): Promise<string[]> {
  return readdir(STORAGE_DIR).catch(() => []);
}

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

async function photo(format: "jpeg" | "png" | "webp" = "jpeg", options: Parameters<typeof syntheticImage>[1] = {}) {
  // The name and type the browser claims are irrelevant: only the bytes count.
  return new File([new Uint8Array(await syntheticImage(format, options))], "odevim.jpg", { type: "image/jpeg" });
}

/** A teacher, an open class with two students (plus one outsider), and a published assignment. */
async function scenario(options: { imagesEnabled?: boolean } = {}) {
  const teacher = await createUser("teacher");
  const admin = await createUser("admin");
  const room = await createClassroom(teacher, { aiEnabled: true });
  const student = await createUser("student");
  const classmate = await createUser("student");
  const outsider = await createUser("student");
  await enroll(room.id, student);
  await enroll(room.id, classmate);
  const { versionIds } = await createPublishedPersona(teacher);
  const [row] = await db
    .insert(assignment)
    .values({
      classroomId: room.id,
      createdById: teacher.id,
      title: "Sentetik ödev: doğrunun eğimi",
      instructions: "Grafikteki doğrunun eğimini bul ve yöntemini açıkla.",
      subject: "matematik",
      gradeLevel: 10,
      learningObjective: "Öğrenci grafikten eğim bulabilir.",
      personaVersionId: versionIds[0],
      policy: { hintLimit: null, answerPolicy: null, responseLength: null },
      imagesEnabled: options.imagesEnabled ?? true,
      publishedAt: new Date(),
    })
    .returning();
  return { teacher, admin, room, student, classmate, outsider, assignment: row, versionId: versionIds[0] };
}

async function send(who: CurrentUser, fields: Record<string, string | File>, headers: Record<string, string> = {}) {
  signInAs(who);
  const response = await talk(talkRequest(fields, headers));
  return { status: response.status, body: await response.json() };
}

/** A student turn with a photo in the scenario's assignment. */
async function sendPhoto(s: Awaited<ReturnType<typeof scenario>>, extra: Record<string, string | File> = {}) {
  const result = await send(s.student, {
    classroomId: s.room.id,
    assignmentId: s.assignment.id,
    text: "Bu sorudaki eğimi nasıl bulurum?",
    image: await photo("jpeg", { exif: true }),
    ...extra,
  });
  expect(result.status).toBe(200);
  const [image] = await db.select().from(studentImage);
  return { ...result, image };
}

async function view(who: CurrentUser | null, id: string, headers: Record<string, string> = {}) {
  signInAs(who);
  return viewImage(getRequest(`/api/companion/images/${id}`, headers), params({ id }));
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

describe("sending a photo (student, assignment with photos allowed)", () => {
  it("is cleaned, stored privately, linked to the message and shown to the AI", async () => {
    const s = await scenario();
    const reply = vi.spyOn(aiProviders, "generateReply");
    const { body, image } = await sendPhoto(s);

    expect(body.imageUrl).toBe(`/api/companion/images/${image.id}`);
    expect(body.text).toMatch(/görseli de aldım/);
    expect(image).toMatchObject({ contentType: "image/jpeg", width: 320, height: 200 });
    const [message] = await db.select().from(learningMessage).where(eq(learningMessage.id, image.messageId));
    expect(message).toMatchObject({ role: "user", content: "Bu sorudaki eğimi nasıl bulurum?", sessionId: body.sessionId });
    // The pending-upload safety row was claimed when the message was saved.
    expect(await count("storage_deletion_queue")).toBe(0);

    // One object, under a server-chosen name; no EXIF, GPS or camera data in it.
    const files = await storedFiles();
    expect(files).toEqual([path.basename(image.storageKey)]);
    const stored = await readFile(path.join(STORAGE_DIR, files[0]));
    expect(stored.length).toBe(image.byteSize);
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(stored.includes(Buffer.from(EXIF_MARKER))).toBe(false);

    const sent = reply.mock.calls[0][0];
    expect(sent.image?.mediaType).toBe("image/jpeg");
    expect(Buffer.from(sent.image!.data).equals(stored)).toBe(true);
  });

  it("accepts PNG and WebP, a photo without a question, and a photo with a voice message", async () => {
    const s = await scenario();
    const base = { classroomId: s.room.id, assignmentId: s.assignment.id };
    expect((await send(s.student, { ...base, image: await photo("png"), text: "PNG" })).status).toBe(200);
    const webp = await send(s.student, { ...base, image: await photo("webp") });
    expect(webp.status).toBe(200);
    expect(webp.body.transcript).toBe("");
    const voice = await send(s.student, { ...base, image: await photo(), audio: wavFile(1.5) });
    expect(voice.status).toBe(200);
    expect(voice.body.transcript).not.toBe("");

    const rows = await db
      .select({ content: learningMessage.content, inputMode: learningMessage.inputMode })
      .from(studentImage)
      .innerJoin(learningMessage, eq(learningMessage.id, studentImage.messageId))
      .orderBy(learningMessage.createdAt);
    expect(rows.map((r) => r.inputMode)).toEqual(["text", "text", "voice"]);
    expect(rows[1].content).toBe("");
    expect(await storedFiles()).toHaveLength(3);
  });

  it("rejects other formats, fakes, damaged and oversized files before any AI call or storage", async () => {
    const s = await scenario();
    const reply = vi.spyOn(aiProviders, "generateReply");
    const base = { classroomId: s.room.id, assignmentId: s.assignment.id, text: "Soru" };
    const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#000" } }).gif().toBuffer();
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#fff" } }).png().toBuffer();
    const big = new Uint8Array(COMPANION_MAX_IMAGE_BYTES + 10);
    big.set([0xff, 0xd8, 0xff]);
    const cases: Array<[File, number, string]> = [
      [new File([new Uint8Array(gif)], "a.png", { type: "image/png" }), 400, "INVALID_IMAGE"],
      [new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "a.jpg", { type: "image/jpeg" }), 400, "INVALID_IMAGE"],
      [new File(["bu bir fotoğraf değil"], "odev.jpg", { type: "image/jpeg" }), 400, "INVALID_IMAGE"],
      [new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])], "kirik.jpg", { type: "image/jpeg" }), 400, "INVALID_IMAGE"],
      [new File([new Uint8Array(bomb)], "dev.png", { type: "image/png" }), 400, "INVALID_IMAGE"],
      [new File([big], "buyuk.jpg", { type: "image/jpeg" }), 413, "PAYLOAD_TOO_LARGE"],
    ];
    for (const [file, status, code] of cases) {
      const result = await send(s.student, { ...base, image: file });
      expect([result.status, result.body.error.code]).toEqual([status, code]);
    }
    const asText = await send(s.student, { ...base, image: "data:image/jpeg;base64,AAAA" });
    expect([asText.status, asText.body.error.code]).toEqual([400, "INVALID_INPUT"]);

    expect(reply).not.toHaveBeenCalled();
    expect(await count("learning_message")).toBe(0);
    expect(await count("student_image")).toBe(0);
    expect(await count("storage_deletion_queue")).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it("only where the teacher allowed photos: never in general chat or other assignments", async () => {
    const s = await scenario({ imagesEnabled: false });
    const closed = await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect([closed.status, closed.body.error.code]).toEqual([403, "IMAGES_DISABLED"]);
    const general = await send(s.student, { classroomId: s.room.id, text: "Merhaba", image: await photo() });
    expect([general.status, general.body.error.code]).toEqual([403, "IMAGES_DISABLED"]);
    // Text in the same assignment still works.
    expect((await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, text: "Merhaba" })).status).toBe(200);

    // Another class's assignment: not found, whatever the photo.
    const other = await scenario();
    const foreign = await send(s.student, { classroomId: other.room.id, assignmentId: other.assignment.id, image: await photo() });
    expect(foreign.status).toBe(404);
    expect(await count("student_image")).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it("is off on Vercel without a private Blob store, when an admin switches it off and when STUDENT_IMAGES_ENABLED=0", async () => {
    const s = await scenario();
    const fields = async () => ({ classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    process.env.VERCEL = "1";
    expect((await send(s.student, await fields())).body.error.code).toBe("IMAGES_DISABLED");
    delete process.env.VERCEL;
    await setPlatformFeature("studentImages", false);
    expect((await send(s.student, await fields())).body.error.code).toBe("IMAGES_DISABLED");
    await setPlatformFeature("studentImages", true);
    process.env.STUDENT_IMAGES_ENABLED = "0";
    expect((await send(s.student, await fields())).body.error.code).toBe("IMAGES_DISABLED");
    expect(await count("student_image")).toBe(0);
  });

  it("has its own daily limit; text keeps working when it is reached", async () => {
    const s = await scenario();
    await db.insert(actionRateLimit).values({
      key: `companion:image-day:${s.student.id}`,
      count: COMPANION_LIMITS.imagesPerUserDay,
      windowStart: new Date(),
    });
    const limited = await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect([limited.status, limited.body.error.code]).toEqual([429, "RATE_LIMITED"]);
    expect((await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, text: "Merhaba" })).status).toBe(200);
    expect(await storedFiles()).toEqual([]);
  });

  it("follow-up questions resend the latest photo; a newer photo replaces it", async () => {
    const s = await scenario();
    const reply = vi.spyOn(aiProviders, "generateReply");
    const first = await sendPhoto(s);
    const base = { classroomId: s.room.id, assignmentId: s.assignment.id, sessionId: first.body.sessionId };

    await send(s.student, { ...base, text: "Peki b şıkkı?" });
    const followUp = reply.mock.calls[1][0];
    expect(followUp.image).toBeUndefined();
    expect(followUp.history[0].image?.data).toBeDefined();

    await send(s.student, { ...base, text: "İkinci sayfa", image: await photo("png") });
    const third = reply.mock.calls[2][0];
    expect(third.image).toBeDefined();
    expect(third.history[0]).toMatchObject({ hadImage: true });
    expect(third.history[0].image).toBeUndefined();
  });
});

describe("failures never leave a stored photo behind", () => {
  it("an AI error after storing deletes the object right away", async () => {
    const s = await scenario();
    vi.spyOn(aiProviders, "generateReply").mockRejectedValueOnce(new RobotApiError(502, "AI_UNAVAILABLE", "Yapay zekâ yok."));
    const result = await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect(result.status).toBe(502);
    expect(await count("student_image")).toBe(0);
    expect(await count("learning_message")).toBe(0);
    expect(await count("storage_deletion_queue")).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it("if that deletion fails too, the queue deletes the object on the next run", async () => {
    const s = await scenario();
    vi.spyOn(aiProviders, "generateReply").mockRejectedValueOnce(new Error("network down"));
    vi.spyOn(imageStore(), "delete").mockRejectedValueOnce(new Error("storage down"));
    const result = await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect(result.status).toBe(500);
    expect(await storedFiles()).toHaveLength(1);
    expect(await count("storage_deletion_queue")).toBe(1);

    expect(await processStorageDeletions()).toEqual({ deleted: 1, failed: 0 });
    expect(await storedFiles()).toEqual([]);
    expect(await count("storage_deletion_queue")).toBe(0);
  });

  it("a pending upload is not deleted before its grace period, then is (if the turn never finished)", async () => {
    const key = newImageKey();
    await db.insert(storageDeletionQueue).values({ storageKey: key, notBefore: sql`now() + interval '1 hour'` });
    await imageStore().put(key, new Uint8Array(await syntheticImage("jpeg")), "image/jpeg");
    expect(await processStorageDeletions()).toEqual({ deleted: 0, failed: 0 });
    expect(await storedFiles()).toHaveLength(1);
    await db.update(storageDeletionQueue).set({ notBefore: sql`now() - interval '1 minute'` });
    expect(await processStorageDeletions()).toEqual({ deleted: 1, failed: 0 });
    expect(await storedFiles()).toEqual([]);
  });
});

describe("teacher previews", () => {
  it("send test photos to the AI and store nothing", async () => {
    const s = await scenario();
    const reply = vi.spyOn(aiProviders, "generateReply");
    const assignmentPreview = await send(s.teacher, {
      classroomId: s.room.id,
      assignmentId: s.assignment.id,
      text: "Öğrenci gibi deniyorum",
      image: await photo(),
      // A preview ignores any session id it is given.
      sessionId: "6f1c1c4e-1d1b-4f3a-9a52-2f7f0c6b9e11",
    });
    expect(assignmentPreview.status).toBe(200);
    expect(assignmentPreview.body).toMatchObject({ preview: true, sessionId: null, imageUrl: null });
    expect(reply.mock.calls[0][0].image).toBeDefined();

    const sandbox = await send(s.teacher, { text: "Persona denemesi", image: await photo("webp") });
    expect(sandbox.status).toBe(200);

    expect(await count("learning_session")).toBe(0);
    expect(await count("student_image")).toBe(0);
    expect(await count("storage_deletion_queue")).toBe(0);
    expect(await storedFiles()).toEqual([]);
  });

  it("mirror students: no photos in a class's general-chat preview or an assignment without photos", async () => {
    const s = await scenario({ imagesEnabled: false });
    const general = await send(s.teacher, { classroomId: s.room.id, text: "Merhaba", image: await photo() });
    expect(general.body.error.code).toBe("IMAGES_DISABLED");
    const closed = await send(s.teacher, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect(closed.body.error.code).toBe("IMAGES_DISABLED");
  });

  it("keep only a marker for earlier photos in their browser history", async () => {
    const s = await scenario();
    const reply = vi.spyOn(aiProviders, "generateReply");
    const history = JSON.stringify([
      { role: "user", content: "", hadImage: true },
      { role: "assistant", content: "Fotoğrafı gördüm." },
    ]);
    expect((await send(s.teacher, { text: "Peki sonra?", history })).status).toBe(200);
    expect(reply.mock.calls[0][0].history[0]).toEqual({ role: "user", content: "", hadImage: true });
  });
});

describe("reading a photo", () => {
  it("the student who sent it can, while enrolled; the response is private and not sniffable", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    const response = await view(s.student, image.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.equals(await readFile(path.join(STORAGE_DIR, path.basename(image.storageKey))))).toBe(true);
  });

  it("nobody else can: classmates, outsiders, other teachers, signed-out users, other sites", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    const otherTeacher = await createUser("teacher");
    for (const who of [s.classmate, s.outsider, otherTeacher, s.admin]) expect((await view(who, image.id)).status).toBe(404);
    expect((await view(null, image.id)).status).toBe(401);
    expect((await view(s.student, image.id, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await view(s.student, "not-a-uuid")).status).toBe(404);
    expect((await view(s.student, "6f1c1c4e-1d1b-4f3a-9a52-2f7f0c6b9e11")).status).toBe(404);
  });

  it("the class's teacher only where transcripts are allowed, and every view is audited", async () => {
    const s = await scenario();
    const { image, body } = await sendPhoto(s);
    expect((await view(s.teacher, image.id)).status).toBe(404);
    expect(await db.$count(auditEvent, eq(auditEvent.action, "transcript.image_view"))).toBe(0);

    await enableTranscripts(s.admin, s.room.id);
    expect((await view(s.teacher, image.id)).status).toBe(200);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "transcript.image_view"));
    expect(event).toMatchObject({
      actorId: s.teacher.id,
      targetType: "student_image",
      targetId: image.id,
      details: { classroomId: s.room.id, sessionId: body.sessionId },
    });

    // The platform gate wins over the class switch.
    process.env.VERCEL = "1";
    expect((await view(s.teacher, image.id)).status).toBe(404);
  });

  it("leaving the class ends in-app access at once (student and teacher) but keeps the data and the student's download", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    await enableTranscripts(s.admin, s.room.id);
    await db.delete(enrollment).where(eq(enrollment.studentId, s.student.id));

    expect((await view(s.student, image.id)).status).toBe(404);
    expect((await view(s.teacher, image.id)).status).toBe(404);
    expect(await count("student_image")).toBe(1);
    expect(await storedFiles()).toHaveLength(1);

    const download = async (who: CurrentUser | null) => {
      signInAs(who);
      return downloadImage(getRequest(`/api/ogrenci/verilerim/gorseller/${image.id}`), params({ id: image.id }));
    };
    const own = await download(s.student);
    expect(own.status).toBe(200);
    expect(own.headers.get("content-disposition")).toMatch(/^attachment; filename="fotograf-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}\.jpg"$/);
    expect(own.headers.get("cache-control")).toBe("private, no-store");
    for (const who of [s.classmate, s.teacher, s.admin]) expect((await download(who)).status).toBe(404);
    expect((await download(null)).status).toBe(401);
  });

  it("photo records are immutable", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    await expect(db.update(studentImage).set({ storageKey: newImageKey() }).where(eq(studentImage.id, image.id))).rejects.toThrow();
  });
});

describe("export, retention and deletion", () => {
  it("the student's export lists photos with download links; the audit counts them", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    signInAs(s.student);
    const response = await exportData(getRequest("/api/ogrenci/verilerim"));
    const body = await response.json();
    const [said] = body.conversations[0].messages;
    expect(said.photo).toEqual({
      download: `/api/ogrenci/verilerim/gorseller/${image.id}`,
      contentType: "image/jpeg",
      bytes: image.byteSize,
      width: 320,
      height: 200,
    });
    expect(body.conversations[0].messages[1].photo).toBeNull();
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "student_data.export"));
    expect(event.details).toEqual({ conversations: 1, images: 1, assessments: 0, quizAttempts: 0 });
  });

  it("retention deletes expired conversations' photos and their stored objects", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    expect((await send(s.classmate, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() })).status).toBe(200);
    await db.update(learningSession).set({ lastMessageAt: daysAgo(40) }).where(eq(learningSession.studentId, s.student.id));

    const result = await runRetentionCleanup();
    expect(result).toMatchObject({ learningSessions: 1, studentImages: 1, storage: { deleted: 1, failed: 0 } });
    // Only the classmate's (recent) photo is left, as a record and as a stored object.
    const left = await db.select().from(studentImage);
    expect(left.map((r) => r.id)).not.toContain(image.id);
    expect(await storedFiles()).toEqual(left.map((r) => path.basename(r.storageKey)));
    expect(await count("storage_deletion_queue")).toBe(0);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "retention.cleanup"));
    expect(event.details).toMatchObject({ learningSessions: 1, studentImages: 1 });
  });

  it("a failed storage deletion is kept and retried later with a delay", async () => {
    const s = await scenario();
    await sendPhoto(s);
    await db.delete(learningSession);
    expect(await count("storage_deletion_queue")).toBe(1); // queued by the trigger

    vi.spyOn(imageStore(), "delete").mockRejectedValueOnce(new Error("storage down"));
    expect(await processStorageDeletions()).toEqual({ deleted: 0, failed: 1 });
    const [row] = await db.select().from(storageDeletionQueue);
    expect(row.attempts).toBe(1);
    expect(row.notBefore.getTime()).toBeGreaterThan(Date.now());
    expect(await storedFiles()).toHaveLength(1);

    expect(await processStorageDeletions()).toEqual({ deleted: 0, failed: 0 }); // not due yet
    await db.update(storageDeletionQueue).set({ notBefore: sql`now()` });
    expect(await processStorageDeletions()).toEqual({ deleted: 1, failed: 0 });
    expect(await storedFiles()).toEqual([]);
    expect(await count("storage_deletion_queue")).toBe(0);
  });

  it("deleting a student account cascades to the photo and queues its object", async () => {
    const s = await scenario();
    await sendPhoto(s);
    await db.delete(user).where(eq(user.id, s.student.id));
    expect(await count("student_image")).toBe(0);
    expect(await count("storage_deletion_queue")).toBe(1);
    expect(await processStorageDeletions()).toEqual({ deleted: 1, failed: 0 });
    expect(await storedFiles()).toEqual([]);
  });

  it("a completed deletion request removes the photos and the stored objects; the audit counts them", async () => {
    const s = await scenario();
    await sendPhoto(s);
    signInAs(s.student);
    expect((await createDeletionRequestAction({}, form({ scope: "all" }))).success).toBeTruthy();
    const [request] = await db.select().from(deletionRequest);
    signInAs(s.admin);
    expect((await completeDeletionRequestAction({}, form({ requestId: request.id }))).success).toBeTruthy();

    expect(await count("student_image")).toBe(0);
    expect(await count("storage_deletion_queue")).toBe(0);
    expect(await storedFiles()).toEqual([]);
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "deletion_request.complete"));
    expect(event.details).toEqual({ deletedSessions: 1, deletedImages: 1, deletedQuizAttempts: 0 });
  });

  it("the orphan sweep removes only old objects that no record refers to", async () => {
    const s = await scenario();
    const { image } = await sendPhoto(s);
    const old = new Date(Date.now() - 48 * 3600_000);
    const orphan = newImageKey();
    const recentOrphan = newImageKey();
    const pending = newImageKey();
    const bytes = new Uint8Array(await syntheticImage("jpeg"));
    for (const key of [orphan, recentOrphan, pending]) await imageStore().put(key, bytes, "image/jpeg");
    await db.insert(storageDeletionQueue).values({ storageKey: pending, notBefore: sql`now() + interval '1 hour'` });
    for (const key of [orphan, pending, image.storageKey]) await utimes(path.join(process.env.IMAGE_STORAGE_DIR!, key), old, old);

    expect(await queueOrphanedImages()).toBe(1);
    expect(await processStorageDeletions()).toEqual({ deleted: 1, failed: 0 });
    expect((await storedFiles()).sort()).toEqual(
      [image.storageKey, recentOrphan, pending].map((k) => path.basename(k)).sort(),
    );
    expect((await view(s.student, image.id)).status).toBe(200);
  });
});

describe("assignment photo switch", () => {
  it("is off by default, saved by the teacher, audited and starts new sessions", async () => {
    const s = await scenario({ imagesEnabled: false });
    signInAs(s.teacher);
    const values = {
      title: s.assignment.title,
      instructions: s.assignment.instructions,
      subject: s.assignment.subject,
      topic: "",
      gradeLevel: "10",
      learningObjective: s.assignment.learningObjective,
      dueAt: "",
      personaVersionId: s.versionId,
      hintLimit: "",
      answerPolicy: "",
      responseLength: "",
      imagesEnabled: "on",
    };
    await redirectedTo(updateAssignmentAction(s.assignment.id, 1, {}, form(values)));
    const [row] = await db.select().from(assignment).where(eq(assignment.id, s.assignment.id));
    expect(row).toMatchObject({ imagesEnabled: true, revision: 2 });
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.action, "assignment.update"));
    expect(event.details).toMatchObject({ fields: ["imagesEnabled"], imagesEnabled: true, revision: 2 });

    const sent = await send(s.student, { classroomId: s.room.id, assignmentId: s.assignment.id, image: await photo() });
    expect(sent.status).toBe(200);
  });
});
