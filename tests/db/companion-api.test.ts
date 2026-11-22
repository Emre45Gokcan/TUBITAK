import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { GET as getAudio } from "@/app/api/companion/audio/[id]/route";
import { POST as talk, maxDuration } from "@/app/api/companion/talk/route";
import { db } from "@/db";
import { actionRateLimit, classroom, companionAudio, learningMessage, learningSession, usageEvent } from "@/db/schema";
import { istanbulDate } from "@/lib/analytics";
import { COMPANION_LIMITS } from "@/lib/companion-config";
import { DEFAULT_PLATFORM_POLICY } from "@/lib/usage";
import { parseWav } from "@/lib/wav";
import { setAiEnabledAction } from "@/server/actions/classrooms";
import { count, createClassroom, createUser, enroll, getRequest, params, setPlatformFeature, talkRequest, wavFile } from "./helpers";
import { signInAs } from "./session-mock";

afterEach(() => {
  signInAs(null);
  delete process.env.VERCEL;
  delete process.env.WEB_ROBOT_ENABLED;
});

/** A teacher, an open class with two students, and a third student who isn't in it. */
async function scenario() {
  const teacher = await createUser("teacher");
  const open = await createClassroom(teacher, { aiEnabled: true });
  const [alice, bob, outsider] = [await createUser("student"), await createUser("student"), await createUser("student")];
  await enroll(open.id, alice);
  await enroll(open.id, bob);
  return { teacher, open, alice, bob, outsider };
}

async function json(response: Response) {
  return { status: response.status, body: await response.json() };
}

describe("POST /api/companion/talk — students", () => {
  it("answers a text turn and stores it in the student's own session", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);

    const { status, body } = await json(await talk(talkRequest({ classroomId: open.id, text: "Türev nedir?" })));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      preview: false,
      transcript: "Türev nedir?",
      text: expect.stringContaining("Simülasyon yanıtı"),
      audioUrl: null,
    });

    const [session] = await db.select().from(learningSession);
    expect(session).toMatchObject({ id: body.sessionId, studentId: alice.id, classroomId: open.id });
    const messages = await db.select().from(learningMessage).orderBy(learningMessage.createdAt);
    expect(messages.map((m) => [m.role, m.inputMode])).toEqual([
      ["user", "text"],
      ["assistant", null],
    ]);
    expect(await count("companion_audio")).toBe(0);
  });

  it("continues the same session with its history", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);
    const first = await json(await talk(talkRequest({ classroomId: open.id, text: "Merhaba" })));
    const second = await json(
      await talk(talkRequest({ classroomId: open.id, sessionId: first.body.sessionId, text: "Devam" })),
    );
    expect(second.body.sessionId).toBe(first.body.sessionId);
    // The mock counts the user turns it was given as history.
    expect(second.body.text).toContain("2. mesajını");
    expect(await count("learning_session")).toBe(1);
    expect(await count("learning_message")).toBe(4);
  });

  it("transcribes a voice turn and serves the spoken reply to its owner only", async () => {
    const { teacher, open, alice, bob } = await scenario();
    signInAs(alice);
    const { status, body } = await json(
      await talk(talkRequest({ classroomId: open.id, audio: wavFile(1.5), speak: "1" })),
    );
    expect(status).toBe(200);
    expect(body.transcript).toContain("1.5 saniyelik kayıt");
    expect(body.audioUrl).toMatch(/^\/api\/companion\/audio\/[0-9a-f-]{36}$/);
    const [message] = await db.select().from(learningMessage).where(eq(learningMessage.role, "user"));
    expect(message.inputMode).toBe("voice");

    const id = body.audioUrl.split("/").pop();
    const own = await getAudio(getRequest(body.audioUrl), params({ id }));
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toContain("no-store");
    expect(parseWav(new Uint8Array(await own.arrayBuffer()))).not.toBeNull();

    for (const other of [bob, teacher]) {
      signInAs(other);
      expect((await getAudio(getRequest(body.audioUrl), params({ id }))).status).toBe(404);
    }
    signInAs(null);
    expect((await getAudio(getRequest(body.audioUrl), params({ id }))).status).toBe(401);
  });

  it("ignores user ids in the request: the student comes from the session", async () => {
    const { open, alice, bob } = await scenario();
    signInAs(alice);
    const { body } = await json(
      await talk(talkRequest({ classroomId: open.id, text: "x", studentId: bob.id, userId: bob.id, ownerId: bob.id })),
    );
    const [session] = await db.select().from(learningSession).where(eq(learningSession.id, body.sessionId));
    expect(session.studentId).toBe(alice.id);
  });

  it("refuses another student's session id, even in the same class", async () => {
    const { open, alice, bob } = await scenario();
    signInAs(alice);
    const mine = await json(await talk(talkRequest({ classroomId: open.id, text: "gizli soru" })));

    signInAs(bob);
    const { status, body } = await json(
      await talk(talkRequest({ classroomId: open.id, sessionId: mine.body.sessionId, text: "ne sordu?" })),
    );
    expect(status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
    expect(await count("learning_message")).toBe(2);
  });

  it("refuses a session id from another class", async () => {
    const { teacher, open, alice } = await scenario();
    const other = await createClassroom(teacher, { aiEnabled: true });
    await enroll(other.id, alice);
    signInAs(alice);
    const first = await json(await talk(talkRequest({ classroomId: open.id, text: "x" })));
    const moved = await talk(talkRequest({ classroomId: other.id, sessionId: first.body.sessionId, text: "y" }));
    expect(moved.status).toBe(404);
  });

  it("is closed to students outside the class, in closed classes and in archived classes", async () => {
    const { teacher, open, alice, outsider } = await scenario();
    const closed = await createClassroom(teacher, { aiEnabled: false });
    const archived = await createClassroom(teacher, { aiEnabled: true, archived: true });
    await enroll(closed.id, alice);
    await enroll(archived.id, alice);

    signInAs(outsider);
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(404);

    signInAs(alice);
    for (const target of [closed, archived]) {
      const { status, body } = await json(await talk(talkRequest({ classroomId: target.id, text: "x" })));
      expect(status).toBe(403);
      expect(body.error.code).toBe("COMPANION_DISABLED");
    }
    expect((await talk(talkRequest({ classroomId: "not-a-uuid", text: "x" }))).status).toBe(400);
    expect(await count("learning_session")).toBe(0);
  });

  it("requires a signed-in, active account", async () => {
    const { open } = await scenario();
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(401);

    const pending = await createUser("teacher", "pending");
    signInAs(pending);
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(403);
  });

  it("rejects requests from other sites", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);
    const foreign = await talk(talkRequest({ classroomId: open.id, text: "x" }, { origin: "https://evil.example" }));
    expect(foreign.status).toBe(403);
    const crossSite = await talk(talkRequest({ classroomId: open.id, text: "x" }, { "sec-fetch-site": "cross-site" }));
    expect(crossSite.status).toBe(403);
    expect(await count("learning_session")).toBe(0);
  });

  it("validates the input before any AI call", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);
    const cases: Array<[Record<string, string | File>, number, string]> = [
      [{ classroomId: open.id }, 400, "INVALID_INPUT"],
      [{ classroomId: open.id, text: "a".repeat(1001) }, 400, "INVALID_INPUT"],
      [{ classroomId: open.id, audio: new File(["not audio"], "x.wav") }, 400, "INVALID_AUDIO"],
      [{ classroomId: open.id, audio: wavFile(31, 8000) }, 413, "PAYLOAD_TOO_LARGE"],
    ];
    for (const [fields, status, code] of cases) {
      const response = await json(await talk(talkRequest(fields)));
      expect([response.status, response.body.error.code]).toEqual([status, code]);
    }
    const huge = await talk(talkRequest({ classroomId: open.id, text: "x" }, { "content-length": String(5 * 1024 * 1024) }));
    expect(huge.status).toBe(413);
    expect(await count("learning_message")).toBe(0);
  });

  it("never stores a silent recording", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);
    const { body } = await json(await talk(talkRequest({ classroomId: open.id, audio: wavFile(0.2) })));
    expect(body).toMatchObject({ transcript: "", sessionId: null, text: "Seni duyamadım. Tekrar söyler misin?" });
    expect(await count("learning_session")).toBe(0);
  });

  it("limits turns per student and per class", async () => {
    const { open, alice, bob } = await scenario();
    const now = new Date();
    await db.insert(actionRateLimit).values({ key: `companion:user:${alice.id}`, count: COMPANION_LIMITS.userPer10Min, windowStart: now });
    signInAs(alice);
    const limited = await json(await talk(talkRequest({ classroomId: open.id, text: "x" })));
    expect([limited.status, limited.body.error.code]).toEqual([429, "RATE_LIMITED"]);

    // The class's daily budget (Phase 7A: metered per Istanbul day; platform default 400 messages).
    const day = istanbulDate(new Date());
    const classBudget = DEFAULT_PLATFORM_POLICY.defaults.classMessagesPerDay;
    await db.insert(usageEvent).values(
      Array.from({ length: classBudget }, () => ({ userId: alice.id, classroomId: open.id, purpose: "student" as const, day })),
    );
    signInAs(bob);
    const classLimited = await json(await talk(talkRequest({ classroomId: open.id, text: "x" })));
    expect([classLimited.status, classLimited.body.error.message]).toEqual([429, expect.stringMatching(/Sınıfın bugünkü/)]);
    expect(await count("learning_message")).toBe(0);
  });

  it("is on by default on Vercel; the admin switch or WEB_ROBOT_ENABLED=0 turns it off", async () => {
    const { open, alice } = await scenario();
    signInAs(alice);
    process.env.VERCEL = "1";
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(200);
    await setPlatformFeature("webRobot", false);
    const off = await json(await talk(talkRequest({ classroomId: open.id, text: "x" })));
    expect([off.status, off.body.error.code]).toEqual([503, "FEATURE_DISABLED"]);
    await setPlatformFeature("webRobot", true);
    process.env.WEB_ROBOT_ENABLED = "0";
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(503);
  });

  it("allows up to 120 s per request (Vercel Fluid compute)", () => {
    expect(maxDuration).toBe(120);
  });
});

describe("POST /api/companion/talk — teacher preview", () => {
  it("works in the teacher's own class and never creates student activity records", async () => {
    const { teacher, open, alice } = await scenario();
    signInAs(alice);
    const studentTurn = await json(await talk(talkRequest({ classroomId: open.id, text: "öğrenci sorusu" })));
    const before = { sessions: await count("learning_session"), messages: await count("learning_message") };

    signInAs(teacher);
    const history = JSON.stringify([
      { role: "user", content: "önceki soru" },
      { role: "assistant", content: "önceki yanıt" },
    ]);
    // Even with a student's session id, a preview reads and writes nothing of the student's.
    const { status, body } = await json(
      await talk(
        talkRequest({ classroomId: open.id, text: "Önizleme", sessionId: studentTurn.body.sessionId, history, speak: "1" }),
      ),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ preview: true, sessionId: null });
    expect(body.text).toContain("2. mesajını"); // used the browser-held preview history, not the student's
    expect({ sessions: await count("learning_session"), messages: await count("learning_message") }).toEqual(before);

    // The spoken reply is a 10-minute file owned by the teacher, linked to no session.
    const [audio] = await db.select().from(companionAudio);
    expect(audio).toMatchObject({ ownerId: teacher.id, sessionId: null });
  });

  it("works before the class is opened to students", async () => {
    const teacher = await createUser("teacher");
    const closed = await createClassroom(teacher, { aiEnabled: false });
    signInAs(teacher);
    expect((await talk(talkRequest({ classroomId: closed.id, text: "x" }))).status).toBe(200);
  });

  it("is limited to the teacher's own classes; admins may preview any class", async () => {
    const { open } = await scenario();
    const otherTeacher = await createUser("teacher");
    signInAs(otherTeacher);
    expect((await talk(talkRequest({ classroomId: open.id, text: "x" }))).status).toBe(404);

    signInAs(await createUser("admin"));
    const { body } = await json(await talk(talkRequest({ classroomId: open.id, text: "x" })));
    expect(body.preview).toBe(true);
    expect(await count("learning_session")).toBe(0);
  });
});

describe("setAiEnabledAction", () => {
  const form = (classroomId: string, aiEnabled: boolean) => {
    const data = new FormData();
    data.set("classroomId", classroomId);
    data.set("aiEnabled", String(aiEnabled));
    return data;
  };
  const aiEnabled = async (id: string) =>
    (await db.select({ on: classroom.aiEnabled }).from(classroom).where(eq(classroom.id, id)))[0].on;

  it("new classes start closed; only the owning teacher opens and closes them", async () => {
    const teacher = await createUser("teacher");
    const target = await createClassroom(teacher);
    expect(await aiEnabled(target.id)).toBe(false);

    signInAs(await createUser("teacher"));
    expect(await setAiEnabledAction({}, form(target.id, true))).toEqual({ error: "Sınıf bulunamadı." });
    signInAs(await createUser("admin"));
    await expect(setAiEnabledAction({}, form(target.id, true))).rejects.toThrow(/REDIRECT/);
    signInAs(await createUser("student"));
    await expect(setAiEnabledAction({}, form(target.id, true))).rejects.toThrow(/REDIRECT/);
    expect(await aiEnabled(target.id)).toBe(false);

    signInAs(teacher);
    expect((await setAiEnabledAction({}, form(target.id, true))).success).toBeTruthy();
    expect(await aiEnabled(target.id)).toBe(true);
    await setAiEnabledAction({}, form(target.id, false));
    expect(await aiEnabled(target.id)).toBe(false);
  });
});
