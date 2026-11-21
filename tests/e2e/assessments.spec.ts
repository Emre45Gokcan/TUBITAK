import { type Page, expect, test } from "@playwright/test";
import { readXlsx } from "../../src/server/assessments/spreadsheet";
import { countRows, fixture, insertAssignment, storageState } from "./support";

// One teacher imports results, corrects one and opts an assignment into personalization;
// students then see the notice and their own results. Runs in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const TITLE = "E2E Kişiselleştirilmiş Ödev";
let assignmentId = "";
const results = () => `/ogretmen/siniflar/${fixture().classrooms.math}/olcme`;
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

function csv(rows: (string | number)[][]) {
  const header = "student_id;student_name;assessment_title;subject;topic;score;max_score;assessment_date";
  return { name: "e2e-sonuclar.csv", mimeType: "text/csv", buffer: Buffer.from([header, ...rows.map((r) => r.join(";"))].join("\r\n")) };
}

function resultsFile() {
  const { studentA, studentB } = fixture().users;
  return csv([
    [studentA.id, studentA.name, "1. Quiz", "Matematik", "Eğim", 35, 100, day(20)],
    [studentA.id, studentA.name, "2. Quiz", "Matematik", "Eğim", 45, 100, day(10)],
    [studentB.id, studentB.name, "2. Quiz", "Matematik", "Eğim", 90, 100, day(10)],
    ["bilinmeyen-ogrenci", "Kimse", "2. Quiz", "Matematik", "Eğim", 50, 100, day(10)],
    [studentA.id, studentA.name, "2. Quiz", "Matematik", "Eğim", 45, 100, day(10)],
  ]);
}

async function upload(page: Page, file: ReturnType<typeof csv>) {
  await page.getByLabel(/Sonuç dosyası/).filter({ visible: true }).setInputFiles(file);
  await page.getByRole("button", { name: "Yükle ve önizle" }).click();
  await expect(page).toHaveURL(/\/olcme\/aktarim\/[0-9a-f-]{36}$/);
}

async function confirm(page: Page, button: string | RegExp, dialogButton: string) {
  await page.getByRole("button", { name: button }).click();
  await page.getByRole("dialog").getByRole("button", { name: dialogButton, exact: true }).click();
}

test.beforeAll(async () => {
  assignmentId = await insertAssignment({ classroomId: fixture().classrooms.math, title: TITLE, published: true, topic: "Eğim" });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("şablonu indirir, dosyayı yükler, önizlemede hataları görür ve onaylar", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}`);
    await page.getByRole("link", { name: "Ölçme sonuçlarını aç" }).click();
    await expect(page.getByRole("heading", { name: "Ölçme sonuçları", level: 1 })).toBeVisible();

    // The template lists the class's students by platform id.
    const template = await page.request.get(`/api/ogretmen/siniflar/${fixture().classrooms.math}/olcme/sablon?format=xlsx`);
    expect(template.status()).toBe(200);
    const ids = readXlsx(new Uint8Array(await template.body())).rows.slice(1).map((r) => (r[0].kind === "string" ? r[0].value : ""));
    expect(ids).toContain(fixture().users.studentA.id);
    expect(ids).not.toContain(fixture().users.outsider.id);

    const before = await countRows("assessment_record");
    await upload(page, resultsFile());
    await expect(page.getByTestId("import-errors").filter({ visible: true })).toContainText("Satır 5");
    await expect(page.getByTestId("import-duplicates").filter({ visible: true })).toContainText("Satır 6");
    await expect(page.getByTestId("import-new").filter({ visible: true }).getByRole("row")).toHaveCount(4); // header + 3
    expect(await countRows("assessment_record")).toBe(before); // nothing saved before confirming

    await confirm(page, "3 sonucu aktar", "Aktar");
    await expect(page.getByText("3 sonuç eklendi").first()).toBeVisible();
    expect(await countRows("assessment_record")).toBe(before + 3);

    await page.goto(results());
    await expect(page.getByTestId("topic-table").filter({ visible: true })).toContainText("Eğim");
    // Student A's last two results are both below 50%: a rule-based suggestion with its evidence.
    await expect(page.getByTestId("suggestions").filter({ visible: true })).toContainText(fixture().users.studentA.name);
    await expect(page.getByTestId("import-history").filter({ visible: true })).toContainText("Aktarıldı");
  });

  test("aynı dosya yeniden yüklenince hiçbir şey eklenmez; önizleme iptal edilebilir", async ({ page }) => {
    await page.goto(results());
    const before = await countRows("assessment_record");
    await upload(page, resultsFile());
    await expect(page.getByText("Bu dosyanın aynısı").first()).toBeVisible();
    await expect(page.getByTestId("import-existing").filter({ visible: true }).getByRole("row")).toHaveCount(4);
    await page.getByRole("button", { name: "İptal et" }).click();
    await expect(page).toHaveURL(new RegExp(`${results()}$`));
    expect(await countRows("assessment_record")).toBe(before);
  });

  test("bir sonucu gerekçesiyle düzeltir", async ({ page }) => {
    await page.goto(results());
    await page.getByRole("link", { name: fixture().users.studentA.name }).first().click();
    await expect(page.getByRole("heading", { name: fixture().users.studentA.name, level: 1 })).toBeVisible();
    const first = page.getByTestId("student-results").filter({ visible: true }).getByRole("row").nth(1);
    await first.getByText("Düzelt", { exact: true }).click();
    await first.getByLabel("Puan", { exact: true }).fill("38");
    await first.getByLabel("Düzeltme gerekçesi").fill("Kâğıt yeniden okundu");
    await first.getByRole("button", { name: "Düzeltmeyi kaydet" }).click();
    await expect(first).toContainText("Düzeltildi");
    await expect(first).toContainText("38/100");
  });

  test("sınıfta ve ödevde kişiselleştirmeyi açar; öğrenci için gönderilecek bağlamı görür", async ({ page }) => {
    await page.goto(results());
    await confirm(page, "Sınıfta aç", "Sınıfta aç");
    await expect(page.getByTestId("personalization-status").filter({ visible: true })).toHaveText("Sınıfta açık");

    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}/odevler/${assignmentId}/duzenle`);
    await page.getByRole("combobox", { name: "Kişiselleştirme" }).selectOption("topic");
    await page.getByRole("button", { name: "Kaydet" }).click();
    await expect(page.getByTestId("assignment-personalization").filter({ visible: true })).toContainText("Açık");

    await page.getByRole("combobox", { name: /neyin gönderileceğini/ }).selectOption({ label: fixture().users.studentA.name });
    await page.getByRole("button", { name: "Göster" }).click();
    const preview = page.getByTestId("personalization-preview").filter({ visible: true });
    await expect(preview).toContainText("sonuç aralığı %0-39");
    await expect(preview).toContainText("sonuç aralığı %40-59");
  });
});

test.describe("öğrenci A", () => {
  test.use({ storageState: storageState("studentA") });

  test("ödevde bilgilendirilir; robot yanıtı kendi sonuçlarıyla kişiselleştirilir", async ({ page }) => {
    await page.goto(`/ogrenci/siniflar/${fixture().classrooms.math}/odevler/${assignmentId}`);
    await expect(page.getByTestId("personalization-notice").filter({ visible: true })).toContainText("adın ve puanların gönderilmez");
    const decisions = await countRows("personalization_decision");
    const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
    await page.getByRole("textbox", { name: "Yazarak konuş" }).fill("Eğimi nasıl bulurum?");
    await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
    expect(await (await response).json()).toMatchObject({ success: true, personalized: true });
    expect(await countRows("personalization_decision")).toBe(decisions + 1);
  });

  test("Verilerim'de yalnızca kendi sonuçlarını görür", async ({ page }) => {
    await page.goto("/ogrenci/verilerim");
    const table = page.getByTestId("my-assessments").filter({ visible: true });
    await expect(table.getByRole("row")).toHaveCount(3); // header + own 2
    await expect(table).toContainText("38/100");
    await expect(table).not.toContainText("90/100");
  });
});

test.describe("başkaları", () => {
  test.describe("diğer öğretmen", () => {
    test.use({ storageState: storageState("otherTeacher") });
    test("başka bir sınıfın sonuçlarını ve şablonunu açamaz", async ({ page }) => {
      await page.goto(results());
      await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
      expect((await page.request.get(`/api/ogretmen/siniflar/${fixture().classrooms.math}/olcme/sablon`)).status()).toBe(404);
    });
  });

  test.describe("öğrenci B", () => {
    test.use({ storageState: storageState("studentB") });
    test("öğretmen sayfasına giremez; Verilerim'de yalnızca kendi sonucu var", async ({ page }) => {
      await page.goto(results());
      // Redirected to the student's own home page.
      await expect(page).toHaveURL(/\/ogrenci$/);
      await page.goto("/ogrenci/verilerim");
      const table = page.getByTestId("my-assessments").filter({ visible: true });
      await expect(table.getByRole("row")).toHaveCount(2);
      await expect(table).toContainText("90/100");
    });
  });
});
