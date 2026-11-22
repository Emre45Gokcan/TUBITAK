import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import {
  assignmentIdByTitle,
  countRows,
  fixture,
  insertAssignment,
  sessionVersions,
  storageState,
} from "./support";

// One teacher builds an assignment that students then use, so these tests run in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const TITLE = "E2E Eğim Ödevi";
const assignedPersona = (page: Page) => page.getByTestId("assignment-persona").filter({ visible: true });
const QUESTION = "Eğimi bulmak için hangi iki noktayı seçmeliyim?";

async function confirm(page: Page, button: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
}

async function send(page: Page, text: string) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return (await (await response).json()) as Record<string, unknown> & { text: string; sessionId: string | null };
}

test.describe("öğretmen ödevleri", () => {
  test.use({ storageState: storageState("teacher") });

  test("ödev oluşturur, yayımlanmış bir persona sürümüne bağlar ve yayımlar", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}`);
    await page.getByRole("link", { name: "Yeni ödev" }).click();

    await page.getByRole("textbox", { name: "Başlık" }).fill(TITLE);
    await page.getByRole("textbox", { name: "Yönerge" }).fill("Grafikteki doğrunun eğimini iki nokta seçerek bul ve yorumla.");
    await page.getByRole("textbox", { name: "Öğrenme hedefi" }).fill("Doğrusal bir fonksiyonun eğimini grafikten bulabilir.");
    await page.getByRole("combobox", { name: "Sınıf düzeyi" }).selectOption("10");
    await page.getByRole("textbox", { name: "Konu (isteğe bağlı)" }).fill("Eğim");
    await page.getByLabel(/Teslim tarihi/).filter({ visible: true }).fill("2026-12-20T23:59");
    await expect(page.getByRole("combobox", { name: "Web robotunun personası" })).toHaveValue(fixture().assignmentPersona.versionId);
    await page.getByRole("combobox", { name: "İpucu sınırı" }).selectOption("1");
    await page.getByRole("combobox", { name: "Cevap açıklama politikası" }).selectOption("hints_only");
    await expect(page.getByText("Sunucu ipuçlarını sayamaz")).toBeVisible();
    await page.getByRole("button", { name: "Taslak olarak kaydet" }).click();

    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText(TITLE);
    await expect(heading).toContainText("Taslak");
    await expect(assignedPersona(page)).toContainText("E2E Ödev Personası · sürüm 1");
    await confirm(page, "Yayımla");
    await expect(page.getByText("Ödev yayımlandı.")).toBeVisible();
    await expect(heading).toContainText("Yayımlandı");
    await expect(page.getByTestId("assignment-audit")).toContainText("Oluşturuldu");
  });

  test("persona sayfasından bir sınıfa atar: ödev formu persona seçili açılır", async ({ page }) => {
    const { assignmentPersona, classrooms } = fixture();
    await page.goto(`/ogretmen/personalar/${assignmentPersona.id}`);
    await expect(page.getByRole("heading", { name: "Web robotunda kullan" })).toBeVisible();
    // The assignment created above is listed as a place where this persona is in use.
    await expect(page.getByRole("link", { name: new RegExp(TITLE) })).toBeVisible();

    await page
      .locator(`a[href="/ogretmen/siniflar/${classrooms.math}/odevler/yeni?persona=${assignmentPersona.versionId}"]`)
      .filter({ visible: true })
      .click();
    await expect(page.getByRole("heading", { name: "Yeni ödev", level: 1 })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Web robotunun personası" })).toHaveValue(assignmentPersona.versionId);
    await expect(page.getByRole("link", { name: /Seçili personayı dene/ })).toHaveAttribute(
      "href",
      `/ogretmen/personalar/onizle?persona=version:${assignmentPersona.versionId}`,
    );
  });

  test("öğrenci gibi önizler; önizleme hiçbir öğrenci kaydı oluşturmaz", async ({ page }) => {
    const before = await countRows("learning_session");
    const id = await assignmentIdByTitle(TITLE);
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}/odevler/${id}`);
    await page.getByRole("link", { name: "Öğrenci gibi önizle" }).click();
    const body = await send(page, "Önizleme sorusu");
    expect(body).toMatchObject({ preview: true, assignmentId: id, persona: "E2E Ödev Personası", sessionId: null });
    expect(await countRows("learning_session")).toBe(before);
  });
});

test.describe("öğrenci ödevi", () => {
  test.use({ storageState: storageState("studentA") });

  test("ödevi görür, yardım kurallarını okur ve atanmış personayla çalışır", async ({ page }) => {
    const { math } = fixture().classrooms;
    await page.goto(`/ogrenci/siniflar/${math}`);
    const item = page.getByRole("link", { name: new RegExp(TITLE) });
    await expect(item).toContainText("Yardımcı: E2E Ödev Personası");
    await item.click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await expect(page.getByTestId("help-rules")).toContainText("en fazla 1 ipucu");
    await expect(page.getByTestId("help-rules")).toContainText("Tam çözümü vermez");

    const body = await send(page, QUESTION);
    expect(body).toMatchObject({ assignmentId: await assignmentIdByTitle(TITLE), persona: "E2E Ödev Personası", sessionRestarted: false });
    await expect(page.getByTestId("companion-log")).toContainText(body.text);
    expect(await sessionVersions(await assignmentIdByTitle(TITLE))).toEqual([1]);

    await page.reload();
    await expect(page.getByTestId("companion-log")).toContainText(QUESTION);
    // General chat is separate: the assignment conversation doesn't show up there.
    await page.goto(`/ogrenci/siniflar/${math}/robot`);
    await expect(page.getByTestId("companion-log")).not.toContainText(QUESTION);
  });

  test("persona seçemez; başka sınıfın, taslak ya da arşivlenmiş ödevi açamaz", async ({ page }) => {
    const { math, physics } = fixture().classrooms;
    const id = await assignmentIdByTitle(TITLE);
    const override = await page.request.post("/api/companion/talk", {
      multipart: { classroomId: math, assignmentId: id, persona: "template:sinav-stratejisti", text: "x" },
      headers: { origin: BASE_URL },
    });
    expect(override.status()).toBe(403);

    const draft = await insertAssignment({ classroomId: math, title: "E2E Taslak Ödev", published: false });
    await page.goto(`/ogrenci/siniflar/${math}/odevler/${draft}`);
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
    // An assignment of another class, sent with this class's id.
    const elsewhere = await insertAssignment({ classroomId: physics, title: "E2E Fizik Ödevi", published: true });
    const crossClass = await page.request.post("/api/companion/talk", {
      multipart: { classroomId: math, assignmentId: elsewhere, text: "x" },
      headers: { origin: BASE_URL },
    });
    expect(crossClass.status()).toBe(404);

    // The physics class has the web robot off: the assignment is visible, the chat isn't.
    await page.goto(`/ogrenci/siniflar/${physics}/odevler/${elsewhere}`);
    await expect(page.getByText("Robot bu ödev için şu an kapalı")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Yazarak konuş" })).toHaveCount(0);
  });
});

test.describe("persona sürümü değişikliği", () => {
  test("yeni persona sürümü ödevi değiştirmez; öğretmen açıkça seçince öğrenci yeni konuşmaya geçer", async ({ browser }) => {
    const { math } = fixture().classrooms;
    const { id: personaId, name } = fixture().assignmentPersona;
    const assignmentId = await assignmentIdByTitle(TITLE);
    const teacher = await (await browser.newContext({ storageState: storageState("teacher") })).newPage();
    const student = await (await browser.newContext({ storageState: storageState("studentA") })).newPage();

    // The student has the assignment open with the version 1 conversation.
    await student.goto(`/ogrenci/siniflar/${math}/odevler/${assignmentId}`);
    await expect(student.getByTestId("companion-log")).toContainText(QUESTION);

    // The teacher publishes version 2 of the persona.
    await teacher.goto(`/ogretmen/personalar/${personaId}/duzenle`);
    await teacher.getByRole("combobox", { name: "Yanıt uzunluğu" }).selectOption("medium");
    await teacher.getByRole("button", { name: "Taslağı kaydet" }).click();
    await confirm(teacher, "Yayımla");
    await expect(teacher.getByText("Sürüm 2 yayımlandı.")).toBeVisible();

    // The assignment still uses version 1 and says a newer one exists.
    await teacher.goto(`/ogretmen/siniflar/${math}/odevler/${assignmentId}`);
    await expect(assignedPersona(teacher)).toContainText("sürüm 1");
    await expect(teacher.getByText(/daha yeni bir sürümü var \(sürüm 2\)/).filter({ visible: true })).toBeVisible();

    // The student keeps talking to version 1.
    expect(await send(student, "Hâlâ ilk sürüm mü?")).toMatchObject({ sessionRestarted: false });
    expect(await sessionVersions(assignmentId)).toEqual([1]);

    // The teacher explicitly switches the assignment to version 2.
    await teacher.getByRole("link", { name: "Düzenle" }).click();
    await teacher.getByRole("combobox", { name: "Web robotunun personası" }).selectOption({ label: `${name} · sürüm 2 (en yeni)` });
    await teacher.getByRole("button", { name: "Kaydet", exact: true }).click();
    await expect(assignedPersona(teacher)).toContainText("sürüm 2");
    await expect(teacher.getByTestId("assignment-audit").filter({ visible: true })).toContainText("Düzenlendi (revizyon 2): Persona sürümü");

    // The student's next message starts a new session under version 2, and they are told why.
    const body = await send(student, "Şimdi ne değişti?");
    expect(body).toMatchObject({ sessionRestarted: true });
    await expect(student.getByTestId("companion-notice")).toContainText("yeni bir konuşma başladı");
    await expect(student.getByTestId("companion-log")).not.toContainText(QUESTION);
    expect(await sessionVersions(assignmentId)).toEqual([1, 2]);

    await teacher.context().close();
    await student.context().close();
  });
});

test.describe("erişim sınırları", () => {
  test("sınıfta olmayan öğrenci ödevi açamaz; arşivlenen ödev öğrenciden kaybolur", async ({ browser }) => {
    const { math } = fixture().classrooms;
    const assignmentId = await assignmentIdByTitle(TITLE);
    const outsider = await (await browser.newContext({ storageState: storageState("outsider") })).newPage();
    await outsider.goto(`/ogrenci/siniflar/${math}/odevler/${assignmentId}`);
    await expect(outsider.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();

    const otherTeacher = await (await browser.newContext({ storageState: storageState("otherTeacher") })).newPage();
    await otherTeacher.goto(`/ogretmen/siniflar/${math}/odevler/${assignmentId}`);
    await expect(otherTeacher.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();

    const teacher = await (await browser.newContext({ storageState: storageState("teacher") })).newPage();
    await teacher.goto(`/ogretmen/siniflar/${math}/odevler/${assignmentId}`);
    await confirm(teacher, "Arşivle");
    await expect(teacher.getByRole("heading", { level: 1 })).toContainText("Arşivlendi");

    const student = await (await browser.newContext({ storageState: storageState("studentA") })).newPage();
    await student.goto(`/ogrenci/siniflar/${math}`);
    await expect(student.getByRole("link", { name: new RegExp(TITLE) })).toHaveCount(0);
    await student.goto(`/ogrenci/siniflar/${math}/odevler/${assignmentId}`);
    await expect(student.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();

    for (const page of [outsider, otherTeacher, teacher, student]) await page.context().close();
  });
});
