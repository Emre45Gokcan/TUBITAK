import { type Page, expect, test } from "@playwright/test";
import { fixture, insertAssignment, insertClassroom, storageState } from "./support";

// Phase 7C: a teacher builds and publishes a mini assessment (with an approved AI draft), a student
// answers it, the teacher reviews with an AI suggestion, the student sees the confirmed result.
// One class of its own; runs in order. Mock AI only.
test.describe.configure({ mode: "serial" });

const TITLE = "E2E Kırılma Mini Değerlendirmesi";
const MODEL_ANSWER = "E2E-GIZLI-ORNEK-YANIT";
const EXPLANATION = "E2E-GIZLI-ACIKLAMA";
let classroomId = "";
let quizUrl = "";

const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

test.beforeAll(async () => {
  classroomId = await insertClassroom("E2E Değerlendirme Sınıfı", [fixture().users.studentA.id]);
  await insertAssignment({ classroomId, title: "E2E Değerlendirme Ödevi", published: true });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("oluşturur, soru ekler, yapay zekâ taslağını onaylar ve yayımlar", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${classroomId}`);
    await page.getByRole("link", { name: "Mini değerlendirmeler" }).click();
    await expect(page.getByRole("heading", { name: "Mini değerlendirmeler", level: 1 })).toBeVisible();

    const meta = visible(page, "quiz-meta-form");
    await meta.getByLabel("Başlık").fill(TITLE);
    await meta.getByLabel("Öğrenme hedefi").fill("Kırılmayı ışığın hızındaki değişimle açıklar.");
    await meta.getByLabel("Konu").fill("Kırılma");
    await meta.getByLabel("Ders").selectOption("fizik");
    await meta.getByLabel("Bağlı ödev (isteğe bağlı)").selectOption({ label: "E2E Değerlendirme Ödevi" });
    await meta.getByRole("button", { name: "Oluştur ve soru ekle" }).click();
    await expect(page).toHaveURL(/\/degerlendirmeler\/[0-9a-f-]{36}$/);
    quizUrl = new URL(page.url()).pathname;

    const add = visible(page, "quiz-item-add-form");
    await add.getByLabel("Soru metni").fill("Kırılma indisi neyi gösterir?");
    await add.getByLabel("1. seçenek", { exact: true }).fill("Işığın boşluktaki hızının ortamdaki hızına oranını");
    await add.getByLabel("2. seçenek", { exact: true }).fill("Işığın rengini");
    await add.getByLabel("1. seçenek doğru").check();
    await add.getByLabel(/^Puan/).fill("2");
    await add.getByLabel(/^Açıklama/).fill(EXPLANATION);
    await add.getByRole("button", { name: "Soruyu ekle" }).click();
    await expect(visible(page, "quiz-items").getByTestId("quiz-item-1")).toContainText("Kırılma indisi neyi gösterir?");

    const add2 = visible(page, "quiz-item-add-form");
    await add2.getByLabel("Soru türü").selectOption("teach_back");
    await add2.getByLabel("Soru metni").fill("Kırılmayı bir arkadaşına anlatır gibi açıkla.");
    await add2.getByLabel(/Değerlendirme ölçütleri/).fill("3 | Hız değişimini anlatır");
    await add2.getByLabel(/Örnek yanıt/).fill(MODEL_ANSWER);
    await add2.getByRole("button", { name: "Soruyu ekle" }).click();
    await expect(visible(page, "quiz-items").getByTestId("quiz-item-2")).toContainText("arkadaşına anlatır");

    const ai = visible(page, "quiz-ai-draft-form");
    await ai.getByLabel("Çoktan seçmeli").fill("1");
    await ai.getByLabel("Kısa yanıt").fill("0");
    await ai.getByLabel("Kendi sözlerinle açıkla (teach-back)").fill("0");
    await ai.getByRole("button", { name: "Taslak soru iste" }).click();
    const draftItem = visible(page, "quiz-items").getByTestId("quiz-item-3");
    await expect(draftItem.getByTestId("ai-draft-badge")).toBeVisible();
    await expect(visible(page, "publish-problems")).toContainText("onaylanmadı");

    await draftItem.getByRole("button", { name: "Taslağı onayla" }).click();
    await expect(draftItem.getByTestId("ai-draft-badge")).toHaveCount(0);
    await page.getByRole("button", { name: "Yayımla", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Yayımla" }).click();
    await expect(visible(page, "quiz-status")).toContainText("Yayımlandı · sürüm 1");

    // The preview is the student view: no model answer, no explanation.
    await page.goto(`${quizUrl}/onizle`);
    await expect(visible(page, "quiz-preview")).toContainText("Kırılma indisi neyi gösterir?");
    await expect(visible(page, "quiz-preview")).not.toContainText(MODEL_ANSWER);
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("yanıtlar; sayfa anahtar ya da örnek yanıt içermez; sonuç öğretmen onayını bekler", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${classroomId}`);
    await page.getByRole("link", { name: "Değerlendirmelere git" }).click();
    await visible(page, "student-quiz-list").getByRole("link", { name: TITLE }).click();
    await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();

    // Nothing private in the HTML or the React payload sent to the browser.
    const html = await page.content();
    for (const secret of [MODEL_ANSWER, EXPLANATION, "correctOptionId", "modelAnswer", "Hız değişimini anlatır"]) expect(html).not.toContain(secret);

    const form = visible(page, "quiz-take-form");
    await form.getByLabel("Işığın boşluktaki hızının ortamdaki hızına oranını").check();
    await form.getByRole("radiogroup", { name: "3. soru seçenekleri" }).getByRole("radio").first().check();
    await form.getByLabel("2. soru yanıtın").fill("Işık başka bir ortama geçince hızı değişir, bu yüzden yönü kırılır.");
    await form.getByRole("button", { name: "Yanıtlarımı gönder" }).click();
    await expect(visible(page, "quiz-submitted")).toBeVisible();
    await expect(visible(page, "my-attempt-1").getByTestId("my-score-pending")).toContainText("inceliyor");
    await expect(visible(page, "quiz-take-form")).toHaveCount(0);
  });
});

test.describe("öğretmen (inceleme)", () => {
  test.use({ storageState: storageState("teacher") });

  test("yapay zekâ önerisini görür, puanı kendisi onaylar", async ({ page }) => {
    await page.goto(quizUrl);
    await visible(page, "quiz-attempts").getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: /1\. deneme/ })).toBeVisible();
    await page.getByRole("button", { name: "Puan önerisi iste" }).click();
    const review = visible(page, "quiz-review-form");
    const written = review.getByTestId("review-item-2");
    await expect(written.getByTestId("ai-suggestion")).toContainText("Yapay zekâ önerisi");
    await written.getByRole("button", { name: "Puan önerisini forma aktar" }).click();
    await expect(written.getByLabel(/Öğretmen puanı/)).not.toHaveValue("");
    // The teacher changes the suggested score before confirming; the AI's feedback isn't adopted.
    await written.getByLabel(/Öğretmen puanı/).fill("2,5");
    await review.getByLabel("Genel geri bildirim (isteğe bağlı)").fill("Açıklaman net, bir örnek ekleyebilirsin.");
    await review.getByRole("button", { name: "Puanları onayla ve kaydet" }).click();
    await expect(page.getByText("Değerlendirme kaydedildi.").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: /1\. deneme/ })).toBeVisible();
  });
});

test.describe("öğrenci (sonuç)", () => {
  test.use({ storageState: storageState("studentA") });

  test("onaylanan puanı ve öğretmen geri bildirimini görür", async ({ page }) => {
    await page.goto(quizUrl.replace("/ogretmen/", "/ogrenci/"));
    const attempt = visible(page, "my-attempt-1");
    // 2 (multiple choice) + 2,5 (teacher's score) + 1 (the approved AI-drafted question) of 6.
    await expect(attempt.getByTestId("my-score")).toContainText("5,5");
    await expect(attempt.getByTestId("my-score")).toContainText("/ 6");
    await expect(attempt.getByTestId("my-feedback")).toContainText("bir örnek ekleyebilirsin");
    const html = await page.content();
    expect(html).not.toContain(MODEL_ANSWER);
    // The AI's feedback wasn't adopted by the teacher, so it never reaches the student.
    expect(html).not.toContain("Simülasyon önerisi");
  });
});
