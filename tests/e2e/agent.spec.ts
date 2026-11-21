import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { fixture, insertAssignment, insertClassroom, storageState } from "./support";

// Phase 8A: the admin opens the platform switch, the teacher switches the agent on for a class and
// configures one assignment, previews it (with the decision explanation), a student chats, the
// teacher reads the decision log and stops the agent at once. Mock AI only. Runs in order.
test.describe.configure({ mode: "serial" });

let classroomId = "";
let assignmentId = "";
const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });
const assignmentPage = () => `/ogretmen/siniflar/${classroomId}/odevler/${assignmentId}`;

async function sendText(page: Page, text: string) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return (await response).json();
}

test.beforeAll(async () => {
  classroomId = await insertClassroom("E2E Ajan Sınıfı", [fixture().users.studentA.id]);
  assignmentId = await insertAssignment({ classroomId, title: "E2E Ajan Ödevi", published: true, topic: "Fonksiyonlar" });
});

test.describe("yönetici", () => {
  test.use({ storageState: storageState("admin") });

  test("platform anahtarını açar (varsayılan kapalı)", async ({ page }) => {
    await page.goto("/admin/ajan");
    const form = visible(page, "agent-policy-form");
    const toggle = form.getByRole("checkbox", { name: /platformda kullanıma aç/ });
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await form.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText(/platformda açıldı/).first()).toBeVisible();
  });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("sınıfta açar, ödevi yapılandırır ve önizlemede karar açıklamasını görür", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${classroomId}/kontrol`);
    await expect(visible(page, "agent-gate")).toContainText("Açık");
    await page.getByRole("button", { name: "Ajanı sınıfta aç" }).click();
    await expect(visible(page, "classroom-agent-status")).toContainText("Açık");
    await expect(page.getByTestId(`assignment-row-${assignmentId}`).getByTestId("assignment-agent")).toContainText("Yapılandırılmadı");

    await page.goto(assignmentPage());
    const card = visible(page, "assignment-agent");
    await expect(card.getByTestId("agent-status")).toHaveText("Kapalı");
    const form = card.getByTestId("assignment-agent-form");
    await form.getByRole("checkbox", { name: /Uygun mini değerlendirmeler/ }).check();
    await form.getByRole("checkbox", { name: "Bu ödevde ajanı aç" }).check();
    await form.getByRole("button", { name: "Ajan ayarlarını kaydet" }).click();
    await expect(card.getByTestId("agent-status")).toHaveText("Açık");

    await page.goto(`${assignmentPage()}/onizle`);
    const body = await sendText(page, "Fonksiyon grafiğini nasıl yorumlarım?");
    expect(body.agent.outcome).toBe("adapted");
    await expect(visible(page, "preview-agent-decision").last()).toContainText("Seçilen strateji");
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("ajan bildirimini görür; yanıt karar ayrıntısı içermez", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}/odevler/${assignmentId}`);
    await expect(visible(page, "agent-notice")).toContainText("Notlarını değiştiremez");
    const body = await sendText(page, "Fonksiyon grafiğinde artan aralığı nasıl bulurum?");
    expect(body.agent).toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/Seçilen strateji|strategy_select/);
  });
});

test.describe("öğretmen (karar kaydı ve durdurma)", () => {
  test.use({ storageState: storageState("teacher") });

  test("kararları açıklamalarıyla görür ve ajanı hemen kapatır", async ({ page }) => {
    await page.goto(assignmentPage());
    const card = visible(page, "assignment-agent");
    const decisions = card.getByTestId("agent-decisions");
    await expect(decisions).toContainText("Sentetik Öğrenci A");
    await expect(decisions).toContainText("Seçilen strateji");
    await card.getByRole("button", { name: "Ajanı hemen kapat" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Ajanı kapat" }).click();
    await expect(card.getByTestId("agent-status")).toHaveText("Kapalı");
  });
});

test.describe("yönetici (temizlik)", () => {
  test.use({ storageState: storageState("admin") });

  test("platform anahtarını kapatır", async ({ page }) => {
    await page.goto("/admin/ajan");
    const form = visible(page, "agent-policy-form");
    await form.getByRole("checkbox", { name: /platformda kullanıma aç/ }).uncheck();
    await form.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Ajan platformda kapatıldı.").first()).toBeVisible();
    const response = await page.request.get("/admin/ajan", { headers: { origin: BASE_URL } });
    expect(response.status()).toBe(200);
  });
});
