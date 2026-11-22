import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { fixture, insertAssignment, insertClassroom, storageState } from "./support";

// One synthetic class of its own, so tight budgets here never affect other specs. Runs in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

let classroomId = "";
let assignmentId = "";
const center = () => `/ogretmen/siniflar/${classroomId}/kontrol`;
const region = (page: Page, name: string) => page.getByRole("region", { name });

async function sendText(page: Page, text: string) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return response;
}

test.beforeAll(async () => {
  classroomId = await insertClassroom("E2E Kontrol Merkezi Sınıfı", [fixture().users.studentA.id]);
  assignmentId = await insertAssignment({ classroomId, title: "E2E Kontrol Ödevi", published: true });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("kontrol merkezini açar, platform ayarlarını görmez ve ödev sohbetini kapatır", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${classroomId}`);
    await page.getByRole("link", { name: "Kontrol merkezini aç" }).click();
    await expect(page.getByRole("heading", { name: "Yapay zekâ kontrol merkezi", level: 1 })).toBeVisible();
    // Platform switches belong to admins (/admin/ozellikler); teachers don't see them here.
    await expect(page.getByText("Platform ve yönetici kararları")).toHaveCount(0);

    await page.getByRole("tab", { name: /Ödevler/ }).click();
    const row = page.getByTestId(`assignment-row-${assignmentId}`);
    await row.getByTestId("assignment-chat").getByRole("button", { name: "Kapat" }).click();
    await expect(row.getByTestId("assignment-chat")).toContainText("Kapalı");
  });
});

test.describe("öğrenci (sohbet kapalı)", () => {
  test.use({ storageState: storageState("studentA") });

  test("ödevde robot kapalı olduğunu görür; API de reddeder", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}/odevler/${assignmentId}`);
    await expect(page.getByText("Öğretmenin bu ödevde robotla sohbeti kapattı").first()).toBeVisible();
    const response = await page.request.post("/api/companion/talk", {
      multipart: { classroomId, assignmentId, text: "yine de" },
      headers: { origin: BASE_URL },
    });
    expect(response.status()).toBe(403);
  });
});

test.describe("öğretmen (sınırlar)", () => {
  test.use({ storageState: storageState("teacher") });

  test("sohbeti yeniden açar ve öğrenci başına günlük mesajı 1'e indirir", async ({ page }) => {
    await page.goto(center());
    await page.getByRole("tab", { name: /Ödevler/ }).click();
    const row = page.getByTestId(`assignment-row-${assignmentId}`);
    await row.getByTestId("assignment-chat").getByRole("button", { name: "Aç" }).click();
    await expect(row.getByTestId("assignment-chat")).toContainText("Açık");

    await page.getByRole("tab", { name: "Kullanım ve sınırlar" }).click();
    const limits = region(page, "Sınıfın sınırlarını ayarla");
    await limits.getByLabel("Öğrenci başına günlük mesaj").fill("1");
    await limits.getByRole("button", { name: "Sınırları kaydet" }).click();
    await expect(page.getByText("Sınıfın günlük kullanım sınırları kaydedildi.").first()).toBeVisible();
    await expect(page.getByTestId("effective-limits").filter({ visible: true })).toContainText("1(sınıf)");
  });
});

test.describe("öğrenci (sınır)", () => {
  test.use({ storageState: storageState("studentA") });

  test("bir mesaj gönderir; ikincisi günlük sınıra takılır", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}/odevler/${assignmentId}`);
    expect((await sendText(page, "İlk sorum")).status()).toBe(200 as number);
    const second = await sendText(page, "İkinci sorum");
    expect(second.status()).toBe(429);
    await expect(page.getByTestId("companion-notice").filter({ visible: true })).toContainText("bugünkü robot kullanım hakkın doldu");
  });
});

test.describe("öğretmen ve yönetici (artış talebi)", () => {
  test("öğretmen ölçülen kullanımı ve tahmini maliyeti görür, daha yüksek sınır ister; yönetici onaylar", async ({ browser }) => {
    const teacher = await (await browser.newContext({ storageState: storageState("teacher") })).newPage();
    await teacher.goto(center());
    await teacher.getByRole("tab", { name: "Kullanım ve sınırlar" }).click();
    const measured = teacher.getByTestId("measured-usage").filter({ visible: true });
    // One answered message today; the turn refused over budget was not recorded.
    await expect(measured.getByRole("row", { name: /^Mesaj/ }).getByRole("cell").nth(1)).toHaveText("1");
    await expect(teacher.getByTestId("estimated-cost").filter({ visible: true })).toContainText("~");
    await expect(teacher.getByText("sağlayıcı faturası değildir").filter({ visible: true }).first()).toBeVisible();

    const request = region(teacher, "Daha yüksek sınır iste");
    await request.getByLabel("Sınıf için günlük mesaj").fill("800");
    await request.getByLabel("Gerekçe (yöneticiye)").fill("Sınav haftasında sınıf robotla daha çok çalışacak.");
    await request.getByRole("button", { name: "Yöneticiye gönder" }).click();
    await expect(teacher.getByTestId("pending-limit-request").filter({ visible: true })).toBeVisible();

    const admin = await (await browser.newContext({ storageState: storageState("admin") })).newPage();
    await admin.goto("/admin/kullanim");
    const item = admin.getByTestId("usage-requests").filter({ visible: true }).getByRole("listitem").filter({ hasText: "E2E Kontrol Merkezi Sınıfı" }).first();
    await expect(item).toContainText("400 → 800");
    await item.getByRole("button", { name: "Onayla" }).click();
    await expect(item).toContainText("Onaylandı");

    await teacher.reload();
    await expect(teacher.getByTestId("limit-requests").filter({ visible: true })).toContainText("Onaylandı");
    const classRow = teacher.getByTestId("effective-limits").filter({ visible: true }).getByRole("row", { name: /Sınıf için günlük mesaj/ });
    await expect(classRow).toContainText("800");
  });
});

test.describe("başka öğretmen", () => {
  test.use({ storageState: storageState("otherTeacher") });
  test("başka bir sınıfın kontrol merkezini açamaz", async ({ page }) => {
    await page.goto(center());
    await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
  });
});
