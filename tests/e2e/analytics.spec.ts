import { readFileSync } from "node:fs";
import { type Browser, type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { auditCount, fixture, insertAssignment, storageState } from "./support";

// One class's story: activity → dashboard → transcript access → general chat switch → deletion.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const QUESTION = "E2E analiz sorusu: türev ile limit arasındaki ilişki nedir?";

async function as(browser: Browser, user: Parameters<typeof storageState>[0]) {
  return (await browser.newContext({ storageState: storageState(user) })).newPage();
}

async function send(page: Page, text: string) {
  const response = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk") && r.request().method() === "POST");
  await page.getByRole("textbox", { name: "Yazarak konuş" }).fill(text);
  await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
  return response;
}

const stat = (page: Page, label: string) => page.getByTestId(`stat-${label}`).filter({ visible: true });

test("öğrenci konuşur; öğretmen panelde yalnızca sayıları görür ve filtreler", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const student = await as(browser, "studentB");
  await student.goto(`/ogrenci/siniflar/${math}/robot`);
  await expect(student.getByText("Öğretmenin yalnızca sayısal özetleri görür")).toBeVisible();
  await send(student, QUESTION);
  await send(student, "İkinci mesaj");

  const teacher = await as(browser, "teacher");
  await teacher.goto(`/ogretmen/siniflar/${math}`);
  await teacher.getByRole("link", { name: "Sınıf analizini aç" }).click();
  await expect(stat(teacher, "Öğrenci mesajı")).toContainText("2");
  await expect(stat(teacher, "Konuşma")).toContainText("1");
  await expect(stat(teacher, "Aktif öğrenci")).toContainText("1 / 2 (%50)");
  await expect(teacher.getByText("öğrenmeyi, başarıyı ya da ödevin tamamlandığını göstermez")).toBeVisible();
  await expect(teacher.getByText("İpucu sayısı ve cevap politikasına uyum ölçülmediği için gösterilmez")).toBeVisible();
  await expect(teacher.getByRole("link", { name: "Konuşmayı aç" })).toHaveCount(0);
  await expect(teacher.getByText(QUESTION)).toHaveCount(0);

  // Filter to the other student: nothing.
  await teacher.getByRole("combobox", { name: "Öğrenci" }).selectOption({ label: fixture().users.studentA.name });
  await teacher.getByRole("button", { name: "Uygula" }).click();
  await expect(teacher).toHaveURL(new RegExp(`ogrenci=${fixture().users.studentA.id}`));
  await expect(stat(teacher, "Öğrenci mesajı")).toContainText("0");
  await student.context().close();
  await teacher.context().close();
});

test("yönetici konuşma erişimini açar; öğretmen okur ve değerlendirir; her okuma denetlenir", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const admin = await as(browser, "admin");
  await admin.goto(`/admin/siniflar/${math}`);
  await admin.getByRole("checkbox", { name: /Öğretmen konuşma metinlerini okuyabilir/ }).check();
  await admin.getByRole("textbox", { name: /Dayanak/ }).fill("E2E sentetik test: okul gizlilik politikası 2026/E2E");
  await admin.getByRole("button", { name: "Kaydet", exact: true }).click();
  await expect(admin.getByText("Gizlilik ayarları kaydedildi.")).toBeVisible();

  const student = await as(browser, "studentB");
  await student.goto(`/ogrenci/siniflar/${math}/robot`);
  await expect(student.getByText("Öğretmenin bu sınıftaki konuşmalarını okuyabilir.")).toBeVisible();

  const teacher = await as(browser, "teacher");
  const viewsBefore = await auditCount("transcript.view");
  await teacher.goto(`/ogretmen/siniflar/${math}/analiz`);
  await teacher.getByRole("link", { name: "Konuşmayı aç" }).first().click();
  await expect(teacher.getByTestId("transcript")).toContainText(QUESTION);
  expect(await auditCount("transcript.view")).toBe(viewsBefore + 1);

  const firstReply = teacher.getByRole("form", { name: "Yanıtı değerlendir" }).first();
  await firstReply.getByRole("radio", { name: "Yanlış" }).check();
  await firstReply.getByRole("textbox").fill("E2E notu: yanıt eksik.");
  await firstReply.getByRole("button", { name: "Kaydet" }).click();
  await expect(teacher.getByText("Değerlendirme kaydedildi.").first()).toBeVisible();

  const transcriptUrl = teacher.url();
  await teacher.goto(`/ogretmen/siniflar/${math}/analiz`);
  await expect(teacher.getByTestId("personas-table").filter({ visible: true })).toContainText("1 / 0");

  // Switched off again: the list and the transcript are closed.
  await admin.reload();
  await admin.getByRole("checkbox", { name: /Öğretmen konuşma metinlerini okuyabilir/ }).uncheck();
  await admin.getByRole("button", { name: "Kaydet", exact: true }).click();
  await expect(admin.getByText("Gizlilik ayarları kaydedildi.")).toBeVisible();
  const viewsAfter = await auditCount("transcript.view");
  await teacher.goto(transcriptUrl);
  await expect(teacher.getByText("Konuşma metinlerine erişim kapalı").first()).toBeVisible();
  await expect(teacher.getByText(QUESTION)).toHaveCount(0);
  expect(await auditCount("transcript.view")).toBe(viewsAfter); // a refused read isn't a read
  await teacher.goto(`/ogretmen/siniflar/${math}/analiz`);
  await expect(teacher.getByRole("link", { name: "Konuşmayı aç" })).toHaveCount(0);
  for (const page of [admin, student, teacher]) await page.context().close();
});

test("öğretmen genel sohbeti kapatır; ödev sohbeti çalışmaya devam eder", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const teacher = await as(browser, "teacher");
  await teacher.goto(`/ogretmen/siniflar/${math}`);
  await teacher.getByRole("button", { name: "Genel sohbeti kapat" }).click();
  await expect(teacher.getByTestId("general-chat-status").filter({ visible: true })).toContainText("kapalı");

  const student = await as(browser, "studentB");
  await student.goto(`/ogrenci/siniflar/${math}`);
  await expect(student.getByRole("link", { name: "Robotla konuş" })).toHaveCount(0);
  await student.goto(`/ogrenci/siniflar/${math}/robot`);
  await expect(student.getByText("Bu sınıfta genel sohbet kapalı").first()).toBeVisible();
  const general = await student.request.post("/api/companion/talk", { multipart: { classroomId: math, text: "x" }, headers: { origin: BASE_URL } });
  expect(general.status()).toBe(403);

  const assignmentId = await insertAssignment({ classroomId: math, title: "E2E Analiz Ödevi", published: true });
  const homework = await student.request.post("/api/companion/talk", {
    multipart: { classroomId: math, assignmentId, text: "Ödev sorusu" },
    headers: { origin: BASE_URL },
  });
  expect(homework.status()).toBe(200);

  // Back on for the other test files.
  await teacher.reload();
  await teacher.getByRole("button", { name: "Genel sohbeti aç" }).click();
  await expect(teacher.getByTestId("general-chat-status").filter({ visible: true })).toContainText("açık");
  await student.context().close();
  await teacher.context().close();
});

test("öğrenci verilerini indirir ve silme talebi gönderir; yönetici tamamlar", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const student = await as(browser, "studentB");
  await student.goto("/ogrenci/verilerim");
  await expect(student.getByTestId("my-data")).toContainText("E2E 10-A Matematik");

  const download = student.waitForEvent("download");
  await student.getByRole("link", { name: /Konuşmalarımı indir/ }).click();
  const file = await (await download).path();
  const exported = JSON.parse(readFileSync(file, "utf8"));
  expect(JSON.stringify(exported.conversations)).toContain(QUESTION);
  expect(await auditCount("student_data.export")).toBeGreaterThan(0);

  await student.getByRole("button", { name: "Silme talebi gönder" }).click();
  await expect(student.getByTestId("my-requests").filter({ visible: true })).toContainText("Bekliyor");

  const admin = await as(browser, "admin");
  await admin.goto("/admin/gizlilik");
  const row = admin.getByRole("row", { name: new RegExp(fixture().users.studentB.name) });
  await row.getByRole("button", { name: "Sil ve tamamla" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "Sil ve tamamla" }).click();
  await expect(admin.getByText(/Talep tamamlandı: \d+ konuşma, \d+ değerlendirme gönderimi silindi/)).toBeVisible();

  await student.reload();
  await expect(student.getByText("Saklanan bir konuşman yok.")).toBeVisible();
  await expect(student.getByTestId("my-requests").filter({ visible: true })).toContainText("Tamamlandı");

  const teacher = await as(browser, "teacher");
  await teacher.goto(`/ogretmen/siniflar/${math}/analiz`);
  await expect(stat(teacher, "Öğrenci mesajı")).toContainText("0");

  await admin.getByRole("button", { name: "Temizliği şimdi çalıştır" }).click();
  await admin.getByRole("dialog").getByRole("button", { name: "Çalıştır", exact: true }).click();
  await expect(admin.getByText(/Temizlik tamamlandı/)).toBeVisible();
  await admin.reload();
  await expect(admin.getByTestId("last-cleanup")).not.toContainText("henüz çalışmadı");
  for (const page of [student, admin, teacher]) await page.context().close();
});

test("başka öğretmen ve öğrenciler sınıf analizini açamaz", async ({ browser }) => {
  const { math } = fixture().classrooms;
  const other = await as(browser, "otherTeacher");
  await other.goto(`/ogretmen/siniflar/${math}/analiz`);
  await expect(other.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
  const student = await as(browser, "studentA");
  await student.goto(`/ogretmen/siniflar/${math}/analiz`);
  await expect(student).toHaveURL(/\/ogrenci$/);
  await other.context().close();
  await student.context().close();
});
