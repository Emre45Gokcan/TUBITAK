// Regression: the unchanged Raspberry Pi client (raspberry-pi/main.py) still talks to this server.
// Uses a synthetic robot in the local e2e database, a generated WAV and fake AI. No hardware needed.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { parseWav, toneWav } from "../../src/lib/wav";
import { STATE_DIR, countRows, fixture } from "./support";

const python = path.resolve("raspberry-pi/.venv/bin/python");

test("Raspberry Pi istemcisi bir konuşma turunu tamamlar (sahte yapay zekâ)", async () => {
  test.skip(!existsSync(python), "raspberry-pi/.venv is not set up");
  const { robot } = fixture();
  const envFile = path.join(STATE_DIR, "robot.env");
  const wav = path.join(STATE_DIR, "robot-input.wav");
  const reply = path.join(STATE_DIR, "robot-reply.wav");
  writeFileSync(envFile, `ROBOT_API_URL=${BASE_URL}\nROBOT_DEVICE_ID=${robot.deviceId}\nROBOT_DEVICE_TOKEN=${robot.token}\n`, {
    mode: 0o600,
  });
  writeFileSync(wav, toneWav(1.5, 16000));
  const before = await countRows("robot_message");

  const run = spawnSync(
    python,
    ["main.py", "--env-file", envFile, "--wav", wav, "--once", "--no-audio", "--display", "console", "--save-reply", reply],
    { cwd: path.resolve("raspberry-pi"), encoding: "utf8", timeout: 60_000 },
  );

  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toMatch(/Robot \((happy|neutral|angry)\): Simülasyon yanıtı/);
  expect(parseWav(new Uint8Array(readFileSync(reply)))).not.toBeNull();
  expect(await countRows("robot_message")).toBe(before + 2);
});
