import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { refractionPdf, riskyTestPdfs } from "../../src/server/resources/test-pdfs";
import { countRows, fixture, insertAssignment, insertClassroom, storageState } from "./support";

// Phase 7B: a teacher uploads synthetic notes, links them to an assignment, previews it; a student
// gets an answer with a cited excerpt (mock AI). One class of its own; runs in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const TITLE = "E2E Işık Notları";
let classroomId = "";
let assignmentId = "";
let resourceId = "";
const library = () => `/ogretmen/siniflar/${classroomId}/kaynaklar`;
const assignmentPage = () => `/ogretmen/siniflar/${classroomId}/odevler/${assignmentId}`;

async function sendText(page: Page, text: string) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return response;
}

const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

test.beforeAll(async () => {
  classroomId = await insertClassroom("E2E Kaynak Sınıfı", [fixture().users.studentA.id]);
  assignmentId = await insertAssignment({ classroomId, title: "E2E Kaynak Ödevi", published: true, topic: "Kırılma" });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("sınıf sayfasından kaynaklara gider, PDF yükler; şifreli PDF reddedilir", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${classroomId}`);
    await page.getByRole("link", { name: "Ders kaynakları" }).click();
    await expect(page.getByRole("heading", { name: "Ders kaynakları", level: 1 })).toBeVisible();

    const form = visible(page, "resource-upload-form");
    await form.getByLabel(/^Başlık/).fill(TITLE);
    await form.getByLabel(/^Dosya/).setInputFiles({ name: "isik.pdf", mimeType: "application/pdf", buffer: Buffer.from(refractionPdf(3)) });
    await form.getByRole("button", { name: "Yükle" }).click();
    await expect(form.getByText(`“${TITLE}” yüklendi`)).toBeVisible();
    const row = visible(page, "resource-list").getByRole("row", { name: new RegExp(TITLE) });
    await expect(row).toBeVisible();
    resourceId = (await row.getAttribute("data-testid"))!.replace("resource-row-", "");

    const encrypted = riskyTestPdfs(["Işık kırılır. ".repeat(30)]).encrypted;
    await form.getByLabel(/^Dosya/).setInputFiles({ name: "sifreli.pdf", mimeType: "application/pdf", buffer: Buffer.from(encrypted) });
    await form.getByRole("button", { name: "Yükle" }).click();
    await expect(form.getByText(/Şifreli ya da parola korumalı/)).toBeVisible();
    await expect(visible(page, "resource-list").getByRole("row")).toHaveCount(2); // header + one resource
  });

  test("ödevde kaynakları açar, arama denemesini görür ve önizlemede kaynaklı yanıt alır", async ({ page }) => {
    await page.goto(assignmentPage());
    await expect(visible(page, "assignment-sources-status")).toContainText("Kapalı");
    const form = visible(page, "assignment-sources-form");
    await form.getByLabel("Kaynak kullanımı").selectOption("prefer");
    await form.getByRole("checkbox", { name: new RegExp(TITLE) }).check();
    await form.getByRole("button", { name: "Kaynak ayarlarını kaydet" }).click();
    await expect(visible(page, "assignment-sources-status")).toContainText("Kaynaklara öncelik ver: 1 kaynak seçili");

    await page.getByRole("textbox", { name: /Arama denemesi/ }).fill("Kırılma indisi nasıl hesaplanır?");
    await page.getByRole("button", { name: "Dene" }).click();
    await expect(visible(page, "source-search-test")).toContainText("Gönderilir");

    const sessionsBefore = await countRows("learning_session");
    await page.goto(`${assignmentPage()}/onizle`);
    expect((await sendText(page, "Kırılma indisi nasıl hesaplanır?")).status()).toBe(200 as number);
    const sources = visible(page, "reply-sources").last();
    await expect(sources).toContainText(TITLE);
    await expect(sources).toContainText("Kırılma indisi");
    // A preview stores nothing.
    expect(await countRows("learning_session")).toBe(sessionsBefore);
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("kaynak bildirimini görür; yanıtın altında başlık ve alıntı vardır, dosya yoktur", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}/odevler/${assignmentId}`);
    await expect(visible(page, "sources-notice")).toContainText("öğretmeninin seçtiği ders materyallerinden");
    const response = await sendText(page, "Snell yasası nedir?");
    const body = await response.json();
    expect(body.sources[0]).toMatchObject({ title: TITLE, page: 2 });
    expect(JSON.stringify(body)).not.toMatch(/learning-resources|\/kaynaklar\//);
    const sources = visible(page, "reply-sources").last();
    await expect(sources).toContainText(`${TITLE} · s. 2`);
    await expect(sources.getByRole("link")).toHaveCount(0);
    await expect(page.getByTestId("companion-log").filter({ visible: true })).not.toContainText("[K1]");

    // After a reload the stored reply still shows its source.
    await page.reload();
    await expect(visible(page, "reply-sources").last()).toContainText(TITLE);
    // The teacher's file route is closed to students.
    const file = await page.request.get(`/api/ogretmen/siniflar/${classroomId}/kaynaklar/${resourceId}/dosya`, { headers: { origin: BASE_URL } });
    expect(file.status()).toBe(403);
  });
});

test.describe("öğretmen (dosya değiştirme ve kontrol merkezi)", () => {
  test.use({ storageState: storageState("teacher") });

  test("dosyayı değiştirir; parçalar yenilenir ve kontrol merkezi kaynakları gösterir", async ({ page }) => {
    await page.goto(`${library()}/${resourceId}`);
    await expect(visible(page, "resource-chunks")).toContainText("Snell");
    const replaceForm = visible(page, "resource-replace-form");
    await replaceForm.getByLabel(/^Yeni dosya/).setInputFiles({
      name: "yeni.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(`Kırılma indisi (yeni sürüm): n = c / v. ${"Işık ortam değiştirince kırılır. ".repeat(10)}`),
    });
    await replaceForm.getByRole("button", { name: "Dosyayı değiştir" }).click();
    await expect(replaceForm.getByText(/Dosya değiştirildi \(sürüm 2/)).toBeVisible();
    await expect(visible(page, "resource-chunks")).not.toContainText("Snell");

    await page.goto(`/ogretmen/siniflar/${classroomId}/kontrol`);
    await page.getByRole("tab", { name: /Ödevler/ }).click();
    await expect(page.getByTestId(`assignment-row-${assignmentId}`).getByTestId("assignment-sources")).toContainText("1 kaynak");
    await page.getByRole("tab", { name: "Kaynaklar ve destek" }).click();
    await expect(visible(page, "resource-summary")).toContainText("1 etkin kaynak");
  });
});
