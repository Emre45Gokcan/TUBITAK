// Regression tests for the physical robot's API after the shared-pipeline refactor.
// The Raspberry Pi client (raspberry-pi/api_client.py) depends on these exact response shapes.
import { describe, expect, it } from "vitest";
import { GET as getCompanionAudio } from "@/app/api/companion/audio/[id]/route";
import { POST as companionTalk } from "@/app/api/companion/talk/route";
import { GET as getRobotAudio } from "@/app/api/robot/audio/[id]/route";
import { POST as heartbeat } from "@/app/api/robot/heartbeat/route";
import { POST as robotTalk, maxDuration } from "@/app/api/robot/talk/route";
import { parseWav } from "@/lib/wav";
import { count, createClassroom, createRobot, createUser, enroll, getRequest, params, talkRequest, wavFile } from "./helpers";
import { signInAs } from "./session-mock";

function deviceHeaders(deviceId: string, token: string) {
  return { authorization: `Bearer ${token}`, "x-robot-id": deviceId };
}

function robotTalkRequest(headers: Record<string, string>, audio: File = wavFile(1.5)) {
  const form = new FormData();
  form.set("audio", audio);
  return new Request("http://localhost/api/robot/talk", { method: "POST", body: form, headers });
}

describe("robot API contract", () => {
  it("POST /api/robot/talk returns exactly the fields the Pi client reads", async () => {
    const { robot, token } = await createRobot();
    const response = await robotTalk(robotTalkRequest(deviceHeaders(robot.deviceId, token)));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(
      ["audioExpiresAt", "audioUrl", "emotion", "robotId", "success", "text", "transcript"].sort(),
    );
    expect(body).toMatchObject({
      success: true,
      robotId: robot.deviceId,
      transcript: expect.stringContaining("1.5 saniyelik kayıt"),
      text: expect.stringContaining("1. mesajını"),
      emotion: expect.stringMatching(/^(happy|neutral|angry)$/),
      audioUrl: expect.stringMatching(/^http:\/\/localhost\/api\/robot\/audio\/[0-9a-f-]{36}$/),
    });

    // The reply is WAV (the Pi plays it with aplay/afplay), downloadable with the device token.
    const id = body.audioUrl.split("/").pop();
    const audio = await getRobotAudio(getRequest(`/api/robot/audio/${id}`, deviceHeaders(robot.deviceId, token)), params({ id }));
    expect(audio.status).toBe(200);
    expect(audio.headers.get("content-type")).toBe("audio/wav");
    expect(parseWav(new Uint8Array(await audio.arrayBuffer()))).not.toBeNull();
  });

  it("keeps per-robot memory when it is on, and stores nothing when it is off", async () => {
    const withMemory = await createRobot({ memoryEnabled: true });
    const headers = deviceHeaders(withMemory.robot.deviceId, withMemory.token);
    await robotTalk(robotTalkRequest(headers));
    const second = await (await robotTalk(robotTalkRequest(headers))).json();
    expect(second.text).toContain("2. mesajını");
    expect(await count("robot_message")).toBe(4);

    const noMemory = await createRobot({ memoryEnabled: false });
    await robotTalk(robotTalkRequest(deviceHeaders(noMemory.robot.deviceId, noMemory.token)));
    expect(await count("robot_message")).toBe(4);
  });

  it("POST /api/robot/heartbeat keeps its response shape", async () => {
    const { robot, token } = await createRobot();
    const body = await (await heartbeat(new Request("http://localhost/api/robot/heartbeat", {
      method: "POST",
      headers: deviceHeaders(robot.deviceId, token),
    }))).json();
    expect(Object.keys(body).sort()).toEqual(["enabledEmotions", "name", "robotId", "serverTime", "success"]);
    expect(body).toMatchObject({ success: true, robotId: robot.deviceId, enabledEmotions: ["happy", "neutral", "angry"] });
  });

  it("rejects wrong tokens, deactivated robots and bad audio as before", async () => {
    const { robot, token } = await createRobot();
    const wrong = await robotTalk(robotTalkRequest(deviceHeaders(robot.deviceId, "rbt_wrong")));
    expect([wrong.status, (await wrong.json()).error.code]).toEqual([401, "UNAUTHORIZED"]);

    const off = await createRobot({ deactivated: true });
    const deactivated = await robotTalk(robotTalkRequest(deviceHeaders(off.robot.deviceId, off.token)));
    expect([deactivated.status, (await deactivated.json()).error.code]).toEqual([403, "ROBOT_DEACTIVATED"]);

    const bad = await robotTalk(robotTalkRequest(deviceHeaders(robot.deviceId, token), new File(["x"], "x.wav")));
    expect([bad.status, (await bad.json()).error.code]).toEqual([400, "INVALID_AUDIO"]);

    const long = await robotTalk(robotTalkRequest(deviceHeaders(robot.deviceId, token), wavFile(61, 8000)));
    expect(long.status).toBe(413);
  });

  it("allows up to 120 s per request, as the web robot does", () => {
    expect(maxDuration).toBe(120);
  });
});

describe("device auth and session auth stay separate", () => {
  it("a device token doesn't open the web robot, and a session doesn't open the robot API", async () => {
    const { robot, token } = await createRobot();
    const teacher = await createUser("teacher");
    const room = await createClassroom(teacher, { aiEnabled: true });
    const student = await createUser("student");
    await enroll(room.id, student);

    // No session, only device headers → 401 on the web robot.
    signInAs(null);
    const viaDevice = await companionTalk(talkRequest({ classroomId: room.id, text: "x" }, deviceHeaders(robot.deviceId, token)));
    expect(viaDevice.status).toBe(401);

    // A signed-in student without device headers → 401 on the robot API.
    signInAs(student);
    expect((await robotTalk(robotTalkRequest({}))).status).toBe(401);
  });

  it("robot audio can't be fetched through the web robot's audio route", async () => {
    const { robot, token } = await createRobot();
    const body = await (await robotTalk(robotTalkRequest(deviceHeaders(robot.deviceId, token)))).json();
    const id = body.audioUrl.split("/").pop();
    signInAs(await createUser("admin"));
    expect((await getCompanionAudio(getRequest(`/api/companion/audio/${id}`), params({ id }))).status).toBe(404);
  });
});
