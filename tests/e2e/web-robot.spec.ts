import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { TEST_TONE, lastUploadedRecording, useSyntheticMicrophone } from "./microphone";
import { countRows, fixture, storageState } from "./support";

const status = (page: Page) => page.getByTestId("companion-status");
const log = (page: Page) => page.getByTestId("companion-log");
const face = (page: Page) => page.getByRole("img", { name: /Robotun yüzü/ });

function talkResponse(page: Page) {
  return page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
}

async function sendText(page: Page, text: string) {
  const response = talkResponse(page);
  await page.getByLabel("Yazarak konuş").fill(text);
  await page.getByLabel("Yazarak konuş").press("Enter");
  return (await (await response).json()) as { emotion: string; audioUrl: string | null; text: string };
}

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("metinle ve mikrofonla konuşur, sesli yanıtı açar ve tekrar dinler", async ({ page }) => {
    await useSyntheticMicrophone(page);
    const { math } = fixture().classrooms;
    await page.goto("/ogrenci");
    await page.getByRole("link", { name: "Web robotu" }).click();
    await expect(page).toHaveURL("/ogrenci/robot");
    // Listed, but closed: not a link. (The previous page stays in the DOM, hidden, so filter to visible.)
    await expect(page.getByText("E2E 11-B Fizik").filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /E2E 11-B Fizik/ })).toHaveCount(0);
    await page.getByRole("link", { name: /E2E 10-A Matematik/ }).click();
    await expect(page).toHaveURL(`/ogrenci/siniflar/${math}/robot`);
    await expect(status(page)).toHaveText("Hazır");
    await expect(face(page)).toHaveAttribute("data-emotion", "neutral");
    await expect(page.getByText("Ses kaydın saklanmaz")).toBeVisible();
    await expect(page.getByRole("switch", { name: /Sesli yanıt/ })).not.toBeChecked();

    // 1. Text, spoken reply off by default.
    const first = await sendText(page, "Bir fonksiyonun grafiğini nasıl yorumlarım?");
    expect(first.audioUrl).toBeNull();
    await expect(log(page)).toContainText("Bir fonksiyonun grafiğini nasıl yorumlarım?");
    await expect(log(page)).toContainText(first.text);
    await expect(status(page)).toHaveText("Hazır");
    await expect(face(page)).toHaveAttribute("data-emotion", first.emotion);
    await expect(page.getByRole("button", { name: "Tekrar dinle" })).toHaveCount(0);

    // 2. Microphone: a known tone through the real capture, encoding and upload (see microphone.ts).
    await page.getByRole("button", { name: "Mikrofonla konuş" }).click();
    await expect(status(page)).toContainText("Dinliyorum");
    await expect(page.getByRole("meter", { name: "Mikrofon seviyesi" })).toBeVisible();
    await page.waitForTimeout(2_000);
    const voice = talkResponse(page);
    await page.getByRole("button", { name: "Bitir ve gönder" }).click();
    const voiceBody = await (await voice).json();
    // The browser recorded and encoded the tone: 16 kHz mono 16-bit, about 2 s, loud enough, at 440 Hz.
    const wav = await lastUploadedRecording(page);
    expect(wav).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(wav.seconds).toBeGreaterThan(1.2);
    expect(wav.seconds).toBeLessThan(4);
    expect(wav.rms).toBeGreaterThan(TEST_TONE.amplitude / Math.SQRT2 / 2);
    expect(Math.abs(wav.frequency - TEST_TONE.frequency)).toBeLessThan(25);
    // The server parsed the same recording (its length reaches speech-to-text).
    const heard = Number(/([\d.]+) saniyelik kayıt/.exec(voiceBody.transcript)?.[1]);
    expect(Math.abs(heard - wav.seconds)).toBeLessThan(0.15);
    await expect(log(page)).toContainText("Sen (sesli)");
    await expect(log(page)).toContainText(voiceBody.text);
    await expect(status(page)).toHaveText("Hazır");

    // 3. Spoken reply on: the face speaks, then returns to ready; the reply can be replayed.
    await page.getByRole("switch", { name: /Sesli yanıt/ }).check();
    const spoken = await sendText(page, "Sesli anlatır mısın?");
    expect(spoken.audioUrl).toMatch(/^\/api\/companion\/audio\//);
    await expect(status(page)).toHaveText("Konuşuyorum…");
    await expect(status(page)).toHaveText("Hazır", { timeout: 15_000 });
    await expect(face(page)).toHaveAttribute("data-emotion", "neutral");
    await page.getByRole("button", { name: "Tekrar dinle" }).click();
    await expect(status(page)).toHaveText("Konuşuyorum…");
    await expect(status(page)).toHaveText("Hazır", { timeout: 15_000 });

    // The conversation is still there after a reload (stored in the student's session).
    await page.reload();
    await expect(log(page)).toContainText("Bir fonksiyonun grafiğini nasıl yorumlarım?");
    await expect(log(page)).toContainText("Sesli anlatır mısın?");
  });

  test("sessiz bir kayıt gönderilmez; öğrenciye duyulmadığı söylenir", async ({ page }) => {
    await useSyntheticMicrophone(page, { ...TEST_TONE, amplitude: 0 });
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/robot`);
    await expect(status(page)).toHaveText("Hazır");
    let uploads = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/companion/talk")) uploads++;
    });
    await page.getByRole("button", { name: "Mikrofonla konuş" }).click();
    await expect(status(page)).toContainText("Dinliyorum");
    await page.waitForTimeout(1_200);
    await page.getByRole("button", { name: "Bitir ve gönder" }).click();
    await expect(page.getByText("Seni duyamadım. Mikrofona biraz daha yakın konuşmayı dene.")).toBeVisible();
    await expect(status(page)).toHaveText("Hazır");
    expect(uploads).toBe(0);
  });

  test("mikrofon izni reddedilince açıklama görür ve yazarak devam eder", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/robot`);
    await page.getByRole("button", { name: "Mikrofonla konuş" }).click();
    await expect(page.getByTestId("companion-notice")).toContainText("Mikrofon izni verilmedi");
    await expect(status(page)).toHaveText("Hazır");
    const reply = await sendText(page, "O zaman yazarak soruyorum.");
    await expect(log(page)).toContainText(reply.text);
  });

  test("kapalı sınıfta robotu kullanamaz; API de reddeder", async ({ page }) => {
    const { physics } = fixture().classrooms;
    await page.goto(`/ogrenci/siniflar/${physics}/robot`);
    await expect(page.getByText("Web robotu bu sınıfta kapalı")).toBeVisible();
    await expect(page.getByLabel("Yazarak konuş")).toHaveCount(0);

    const response = await page.request.post("/api/companion/talk", {
      multipart: { classroomId: physics, text: "Yine de deneyeyim" },
      headers: { origin: BASE_URL },
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).error.code).toBe("COMPANION_DISABLED");
  });
});

test("öğrenci başka öğrencinin sesli yanıtını ve konuşmasını açamaz", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const alice = await browser.newContext({ storageState: storageState("studentA") });
  const bob = await browser.newContext({ storageState: storageState("studentB") });
  try {
    const page = await alice.newPage();
    await page.goto(`/ogrenci/siniflar/${math}/robot`);
    await page.getByRole("switch", { name: /Sesli yanıt/ }).check();
    const responsePromise = talkResponse(page);
    await page.getByLabel("Yazarak konuş").fill("Bu benim sorum.");
    await page.getByLabel("Yazarak konuş").press("Enter");
    const body = await (await responsePromise).json();
    expect(body.audioUrl).toBeTruthy();
    expect((await page.request.get(body.audioUrl)).status()).toBe(200);

    const bobPage = await bob.newPage();
    expect((await bobPage.request.get(body.audioUrl)).status()).toBe(404);
    const hijack = await bobPage.request.post("/api/companion/talk", {
      multipart: { classroomId: math, sessionId: body.sessionId, text: "Ne sormuştu?" },
      headers: { origin: BASE_URL },
    });
    expect(hijack.status()).toBe(404);
    // Bob's own page shows none of Alice's messages.
    await bobPage.goto(`/ogrenci/siniflar/${math}/robot`);
    await expect(log(bobPage)).not.toContainText("Bu benim sorum.");
  } finally {
    await alice.close();
    await bob.close();
  }
});

test.describe("sınıfa kayıtlı olmayan öğrenci", () => {
  test.use({ storageState: storageState("outsider") });

  test("robot sayfasını açamaz ve API'yi kullanamaz", async ({ page }) => {
    const { math } = fixture().classrooms;
    await page.goto(`/ogrenci/siniflar/${math}/robot`);
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
    const response = await page.request.post("/api/companion/talk", {
      multipart: { classroomId: math, text: "x" },
      headers: { origin: BASE_URL },
    });
    expect(response.status()).toBe(404);
  });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("önizleme çalışır ve hiçbir öğrenci etkinlik kaydı oluşturmaz", async ({ page }) => {
    const before = { sessions: await countRows("learning_session"), messages: await countRows("learning_message") };
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}`);
    await page.getByRole("link", { name: "Önizle" }).click();
    await expect(page.getByText("Önizleme modu")).toBeVisible();

    const first = await sendText(page, "Önizleme sorusu 1");
    await expect(log(page)).toContainText(first.text);
    const second = await sendText(page, "Önizleme sorusu 2");
    // The preview remembers its own turns (kept in the browser).
    expect(second.text).toContain("2. mesajını");

    expect({ sessions: await countRows("learning_session"), messages: await countRows("learning_message") }).toEqual(before);
  });

  test("başka öğretmenin sınıfını önizleyemez", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.otherClass}/robot`);
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
  });

  test("web robotunu sınıf için açar; öğrenci kullanır; tekrar kapatır", async ({ page, browser }) => {
    const { physics } = fixture().classrooms;
    await page.goto(`/ogretmen/siniflar/${physics}`);
    await page.getByRole("button", { name: "Öğrencilere aç" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Öğrencilere aç" }).click();
    await expect(page.getByText("Web robotu bu sınıfın öğrencilerine açıldı.")).toBeVisible();

    const student = await browser.newContext({ storageState: storageState("studentA") });
    try {
      const studentPage = await student.newPage();
      await studentPage.goto(`/ogrenci/siniflar/${physics}`);
      await studentPage.getByRole("link", { name: "Robotla konuş" }).click();
      const reply = await sendText(studentPage, "Fizik sorusu");
      await expect(log(studentPage)).toContainText(reply.text);

      await page.getByRole("button", { name: "Öğrencilere kapat" }).click();
      await expect(page.getByText("Web robotu bu sınıf için kapatıldı.")).toBeVisible();
      await studentPage.reload();
      await expect(studentPage.getByText("Web robotu bu sınıfta kapalı")).toBeVisible();
    } finally {
      await student.close();
    }
  });
});
