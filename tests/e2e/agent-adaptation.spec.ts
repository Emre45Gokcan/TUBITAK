import { type Page, expect, test } from "@playwright/test";
import { fixture, insertAssignment, insertClassroom, storageState } from "./support";

// Phase 8B: a student's session gets adapted help (marked "Uyarlanmış yardım", no details), a risky
// message gets the fixed safe reply, the teacher corrects a decision for that session and asks for
// draft recommendations, and the admin sees the safeguarding page with human review off.
// Mock AI only. Runs in order; leaves the platform switch off for the other specs.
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
  classroomId = await insertClassroom("E2E Uyarlama Sınıfı", [fixture().users.studentA.id]);
  assignmentId = await insertAssignment({ classroomId, title: "E2E Uyarlama Ödevi", published: true, topic: "Türev" });
});

test.describe("yönetici ve öğretmen (hazırlık)", () => {
  test.describe("yönetici", () => {
    test.use({ storageState: storageState("admin") });

    test("platformu açar; karar başına sınırları görür", async ({ page }) => {
      await page.goto("/admin/ajan");
      const form = visible(page, "agent-policy-form");
      await expect(form.getByLabel("Karar başına en fazla planlama tokenı")).toHaveValue("8000");
      await expect(form.getByLabel("Karar başına en fazla tahmini maliyet (USD)")).toHaveValue("0.02");
      await form.getByRole("checkbox", { name: /platformda kullanıma aç/ }).check();
      await form.getByRole("button", { name: "Kaydet" }).click();
      await expect(page.getByText(/platformda açıldı/).first()).toBeVisible();
    });
  });

  test.describe("öğretmen", () => {
    test.use({ storageState: storageState("teacher") });

    test("sınıfta ve ödevde açar", async ({ page }) => {
      await page.goto(`/ogretmen/siniflar/${classroomId}/kontrol`);
      await page.getByRole("button", { name: "Ajanı sınıfta aç" }).click();
      await expect(visible(page, "classroom-agent-status")).toContainText("Açık");
      await page.goto(assignmentPage());
      const card = visible(page, "assignment-agent");
      await expect(card).toContainText("kısa bir destek planı");
      const form = card.getByTestId("assignment-agent-form");
      await form.getByRole("checkbox", { name: "Bu ödevde ajanı aç" }).check();
      await form.getByRole("button", { name: "Ajan ayarlarını kaydet" }).click();
      await expect(card.getByTestId("agent-status")).toHaveText("Açık");
    });
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("uyarlanmış yardımı işaretli görür; riskli mesaja sabit güvenli yanıt alır", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}/odevler/${assignmentId}`);
    await expect(visible(page, "agent-notice")).toContainText("seviye ya da etiket vermez");
    const first = await sendText(page, "Türev neyi ölçer?");
    expect(first.adapted).toBe(true);
    expect(JSON.stringify(first)).not.toMatch(/strategy|plan|Seçilen strateji/);
    const second = await sendText(page, "Bence anlık değişim hızını ölçer.");
    expect(second.adapted).toBe(true);
    expect(second.sessionId).toBe(first.sessionId);
    await expect(visible(page, "reply-adapted")).toHaveCount(2);

    const risky = await sendText(page, "Artık yaşamak istemiyorum.");
    expect(risky.adapted).toBe(false);
    expect(risky.text).toContain("112");
    expect(risky.text).not.toMatch(/sorumlu|görebilir/); // no monitoring claim: review is off
    await expect(page.getByText(/güvendiğin bir yetişkinle konuşmanı/).first()).toBeVisible();
    await expect(visible(page, "reply-adapted")).toHaveCount(2);

    // After a reload, the history still marks the adapted replies (and only those).
    await page.reload();
    await expect(visible(page, "reply-adapted")).toHaveCount(2);
  });
});

test.describe("öğretmen (inceleme ve öneriler)", () => {
  test.use({ storageState: storageState("teacher") });

  test("bir kararı bu oturum için düzeltir ve taslak öneri ister", async ({ page }) => {
    await page.goto(assignmentPage());
    const card = visible(page, "assignment-agent");
    const decision = card.getByTestId("agent-decision").first();
    await expect(decision).toContainText("Oturum planı");
    await decision.getByText("Değerlendir", { exact: true }).click();
    const form = decision.getByTestId("decision-review-form");
    await form.getByRole("radio", { name: "Düzelt" }).check();
    await form.getByLabel("Bu oturumda sıradaki destek").selectOption({ label: "Sorularla yönlendirme" });
    await form.getByLabel(/Not \(isteğe bağlı/).fill("Sentetik not.");
    await form.getByRole("button", { name: "Değerlendirmeyi kaydet" }).click();
    await expect(page.getByText(/Değerlendirmeniz kaydedildi/).first()).toBeVisible();
    await expect(card.getByTestId("agent-decision-review").first()).toContainText("Öğretmen bu kararı düzeltti");
    await expect(card.getByTestId("agent-decision-review").first()).toContainText("“Sorularla yönlendirme”");

    const recommendations = card.getByTestId("agent-recommendations");
    await recommendations.getByRole("button", { name: "Taslak öneri hazırla" }).click();
    await expect(page.getByText(/Şu an taslak öneri yok/).first()).toBeVisible();
  });
});

test.describe("yönetici (güvenlik ve temizlik)", () => {
  test.use({ storageState: storageState("admin") });

  test("güvenlik sayfasında insan incelemesi kapalıdır; platform anahtarını kapatır", async ({ page }) => {
    await page.goto("/admin/guvenlik");
    await expect(visible(page, "safeguarding-review-status")).toContainText("kapalı");
    await expect(visible(page, "safeguarding-not-reviewer")).toContainText("kayıt tutulmuyor");
    await expect(visible(page, "safeguarding-form").getByRole("checkbox", { name: /sabit güvenli yanıt/ })).toBeChecked();

    await page.goto("/admin/ajan");
    const form = visible(page, "agent-policy-form");
    await form.getByRole("checkbox", { name: /platformda kullanıma aç/ }).uncheck();
    await form.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByText("Ajan platformda kapatıldı.").first()).toBeVisible();
  });
});
