import { type Page, expect, test } from "@playwright/test";
import sharp from "sharp";
import { EXIF_MARKER, syntheticImage } from "../../src/server/images/test-images";
import { TEST_TONE, lastUploadedRecording, useSyntheticMicrophone } from "./microphone";
import { countRows, fixture, insertAssignment, storageState } from "./support";

// The teacher allows photos, then students use them; these tests run in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const TITLE = "E2E Fotoğraflı Ödev";
let assignmentId = "";
let imageUrl = "";

const log = (page: Page) => page.getByTestId("companion-log").filter({ visible: true });
const pending = (page: Page) => page.getByRole("img", { name: "Gönderilecek fotoğrafın önizlemesi" });
const talkResponse = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");

/** Synthetic picture with EXIF (camera, GPS); the marker must never reach the server's copy. */
const homeworkPhoto = async () => ({
  name: "odev-fotografi.png",
  mimeType: "image/png",
  buffer: await syntheticImage("png", { exif: true }),
});

async function attach(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /^Fotoğraf(ı değiştir| ekle)$/ }).click();
  await (await chooser).setFiles(file);
}

/** Attaches a photo and waits until the browser has prepared it (sending is blocked until then). */
async function attachReady(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await attach(page, file);
  await expect(pending(page)).toBeVisible();
}

async function ask(page: Page, text: string) {
  const response = talkResponse(page);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return (await (await response).json()) as { text: string; sessionId: string | null; imageUrl: string | null; preview: boolean };
}

test.beforeAll(async () => {
  assignmentId = await insertAssignment({ classroomId: fixture().classrooms.math, title: TITLE, published: true });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("ödevde fotoğrafı açar ve önizlemede deneme fotoğrafı gönderir; hiçbir şey kaydedilmez", async ({ page }) => {
    const images = page.getByTestId("assignment-images").filter({ visible: true });
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}/odevler/${assignmentId}`);
    await expect(images).toContainText("Kapalı");
    await page.getByRole("link", { name: "Düzenle" }).click();
    await page.getByRole("checkbox", { name: /Öğrenciler bu ödevde fotoğraf gönderebilir/ }).check();
    await page.getByRole("button", { name: "Kaydet" }).click();
    await expect(images).toContainText("Açık");

    const sessions = await countRows("learning_session");
    const stored = await countRows("student_image");
    await page.getByRole("link", { name: "Öğrenci gibi önizle" }).click();
    await attachReady(page, await homeworkPhoto());
    const body = await ask(page, "Bu grafikteki doğrunun eğimi nedir?");
    expect(body).toMatchObject({ preview: true, sessionId: null, imageUrl: null });
    expect(body.text).toMatch(/görseli de aldım/);
    await expect(log(page).getByRole("img", { name: "Gönderilen fotoğraf" })).toBeVisible();
    expect(await countRows("learning_session")).toBe(sessions);
    expect(await countRows("student_image")).toBe(stored);
  });
});

test.describe("öğrenci A", () => {
  test.use({ storageState: storageState("studentA") });

  test("fotoğrafı önizler, kaldırır; yazarak ve sesle sorar; fotoğraflar konuşmada kalır", async ({ page }) => {
    await useSyntheticMicrophone(page);
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/odevler/${assignmentId}`);
    // A computer gets one button for a file; the camera button is for phones and tablets.
    await expect(page.getByRole("button", { name: "Fotoğraf ekle" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Fotoğraf çek" })).toHaveCount(0);

    // An unsupported type is refused in the browser, before any upload.
    const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#000" } }).gif().toBuffer();
    await attach(page, { name: "hareketli.gif", mimeType: "image/gif", buffer: gif });
    await expect(page.getByTestId("image-pending").filter({ visible: true })).toContainText("Yalnızca JPEG, PNG veya WebP");
    await page.getByRole("button", { name: "Kapat", exact: true }).click();

    await attachReady(page, await homeworkPhoto());
    await page.getByRole("button", { name: "Fotoğrafı kaldır" }).click();
    await expect(pending(page)).toHaveCount(0);

    await attachReady(page, await homeworkPhoto());
    const body = await ask(page, "Bu sorudaki eğimi nasıl bulurum?");
    expect(body.imageUrl).toMatch(/^\/api\/companion\/images\/[0-9a-f-]{36}$/);
    expect(body.text).toMatch(/görseli de aldım/);
    imageUrl = body.imageUrl!;
    await expect(pending(page)).toHaveCount(0);

    // The stored copy is private (no-store) and carries none of the original's EXIF.
    const stored = await page.request.get(imageUrl);
    expect(stored.status()).toBe(200);
    expect(stored.headers()["cache-control"]).toBe("private, no-store");
    expect(stored.headers()["content-type"]).toBe("image/jpeg");
    expect((await stored.body()).includes(Buffer.from(EXIF_MARKER))).toBe(false);

    // A photo with a spoken question (a known tone through the real capture; see microphone.ts).
    await attachReady(page, { name: "ikinci.jpg", mimeType: "image/jpeg", buffer: await syntheticImage("jpeg") });
    await page.getByRole("button", { name: "Mikrofonla konuş" }).click();
    await page.waitForTimeout(2_000);
    const voice = talkResponse(page);
    await page.getByRole("button", { name: "Bitir ve gönder" }).click();
    const voiceBody = await (await voice).json();
    // One upload carried both: the recorded tone and the photo.
    const wav = await lastUploadedRecording(page);
    expect(wav).toMatchObject({ sampleRate: 16000, channels: 1, hasImage: true });
    expect(wav.rms).toBeGreaterThan(TEST_TONE.amplitude / Math.SQRT2 / 2);
    expect(Math.abs(wav.frequency - TEST_TONE.frequency)).toBeLessThan(25);
    expect(voiceBody.transcript).toMatch(/saniyelik kayıt/);
    expect(voiceBody.imageUrl).toMatch(/^\/api\/companion\/images\//);
    await expect(log(page).getByRole("img", { name: "Gönderilen fotoğraf" })).toHaveCount(2);

    // After a reload the photos come from the server, next to their messages.
    await page.reload();
    const photos = log(page).getByRole("img", { name: "Gönderilen fotoğraf" });
    await expect(photos).toHaveCount(2);
    await expect(photos.first()).toHaveAttribute("src", imageUrl);
    await expect.poll(() => photos.first().evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  });

  test("genel sohbette fotoğraf düğmesi yok", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/robot`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Fotoğraf ekle" })).toHaveCount(0);
  });

  test("Verilerim sayfası fotoğrafları listeler ve indirtir", async ({ page }) => {
    await page.goto("/ogrenci/verilerim");
    const downloads = page.getByTestId("my-images").filter({ visible: true }).getByRole("link", { name: "İndir" });
    await expect(downloads).toHaveCount(2);
    const response = await page.request.get((await downloads.first().getAttribute("href"))!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-disposition"]).toMatch(/^attachment; filename="fotograf-/);
  });
});

for (const who of ["studentB", "outsider", "teacher"] as const) {
  test.describe(`başkası (${who})`, () => {
    test.use({ storageState: storageState(who) });

    test("öğrenci A'nın fotoğrafını açamaz ve indiremez", async ({ page }) => {
      expect(imageUrl).not.toBe("");
      expect((await page.request.get(imageUrl)).status()).toBe(404);
      const download = imageUrl.replace("/api/companion/images/", "/api/ogrenci/verilerim/gorseller/");
      expect((await page.request.get(download)).status()).toBe(404);
    });
  });
}

// On a phone the student can take the photo with the camera there and then, instead of saving it and
// choosing it from the gallery. Runs last: the tests above count this student's photos.
test.describe("öğrenci A telefonda", () => {
  test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, storageState: storageState("studentA") });

  test("kamerayla çektiği fotoğrafı hazırlayıp sorusuyla gönderir", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/odevler/${assignmentId}`);
    // The desktop's single button becomes a camera button and a gallery button.
    await expect(page.getByRole("button", { name: "Galeri", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Fotoğraf ekle" })).toHaveCount(0);

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Fotoğraf çek" }).tap();
    const camera = await chooser;
    // `capture` makes the phone open its rear camera rather than the file picker.
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    // Like a phone photo: large, taken sideways (EXIF orientation 6) and carrying camera and GPS data.
    await camera.setFiles({
      name: "IMG_0001.jpg",
      mimeType: "image/jpeg",
      buffer: await syntheticImage("jpeg", { width: 3000, height: 4000, exif: true, orientation: 6 }),
    });
    // Turned upright and scaled down in the browser before anything is uploaded.
    await expect(pending(page)).toBeVisible();
    await expect(page.getByTestId("image-pending").filter({ visible: true })).toContainText("1568×1176");
    await expect(page.getByRole("button", { name: "Yeniden çek" })).toBeVisible();

    const response = talkResponse(page);
    await page.getByRole("textbox", { name: "Yazarak konuş" }).fill("Defterimdeki bu denklemi nasıl çözerim?");
    await page.getByRole("button", { name: "Gönder" }).tap();
    const body = (await (await response).json()) as { imageUrl: string | null; text: string };
    expect(body.imageUrl).toMatch(/^\/api\/companion\/images\/[0-9a-f-]{36}$/);
    expect(body.text).toMatch(/görseli de aldım/);
    await expect(pending(page)).toHaveCount(0);
    await expect(log(page).getByRole("img", { name: "Gönderilen fotoğraf" }).last()).toHaveAttribute("src", /^blob:/);

    // The stored copy is the upright, scaled JPEG without the camera's EXIF.
    const stored = await page.request.get(body.imageUrl!);
    expect(stored.status()).toBe(200);
    const bytes = await stored.body();
    expect(bytes.includes(Buffer.from(EXIF_MARKER))).toBe(false);
    expect(await sharp(bytes).metadata()).toMatchObject({ format: "jpeg", width: 1568, height: 1176 });
  });
});
