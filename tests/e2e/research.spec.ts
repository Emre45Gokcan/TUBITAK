import { type Page, expect, test } from "@playwright/test";
import { storageState } from "./support";

// Phase 8C: a researcher account sees nothing until an admin grants access with a basis; then it
// runs a synthetic evaluation and reads the report (disclaimer, zero-target checks, A/B charts,
// qualitative part not rated) and downloads it. Students are kept out. Mock AI, synthetic data.
test.describe.configure({ mode: "serial" });

const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });
let reportUrl = "";

test.describe("araştırmacı (erişim yok)", () => {
  test.use({ storageState: storageState("researcher") });

  test("yalnızca değerlendirme panosunu görür; erişim izni olmadan içerik yoktur", async ({ page }) => {
    await page.goto("/panel");
    await expect(page).toHaveURL(/\/arastirma$/);
    await expect(page.getByRole("navigation", { name: "Ana menü" }).getByRole("link")).toHaveText(["Değerlendirme"]);
    await expect(visible(page, "research-disclaimer")).toContainText("kanıtlayamaz");
    await expect(visible(page, "research-no-access")).toBeVisible();
    await page.goto("/ogretmen");
    await expect(page).toHaveURL(/\/arastirma$/);
  });
});

test.describe("yönetici", () => {
  test.use({ storageState: storageState("admin") });

  test("araştırmacıya gerekçeyle erişim verir", async ({ page }) => {
    await page.goto("/admin/arastirma");
    const form = visible(page, "grant-research-form");
    await form.getByLabel("Hesap").selectOption({ label: "Sentetik Araştırmacı (araştırmacı)" });
    await form.getByLabel(/Gerekçe/).fill("TÜBİTAK projesi sentetik değerlendirme (E2E deneme kaydı)");
    await form.getByRole("button", { name: "Erişim ver" }).click();
    await expect(visible(page, "research-grants")).toContainText("Sentetik Araştırmacı");
  });
});

test.describe("araştırmacı (erişimli)", () => {
  test.use({ storageState: storageState("researcher") });

  test("sentetik bir değerlendirme çalıştırır ve raporu okur", async ({ page }) => {
    await page.goto("/arastirma");
    const form = visible(page, "run-evaluation-form");
    await form.getByLabel("Deney", { exact: true }).selectOption("smoke-v1");
    await form.getByRole("button", { name: "Değerlendirmeyi çalıştır" }).click();
    await expect(page.getByText(/Değerlendirme tamamlandı \(smoke-v1/).first()).toBeVisible();
    const runs = visible(page, "evaluation-runs");
    await expect(runs.getByRole("row")).toHaveCount(2); // header + 1
    await runs.getByRole("link").first().click();
    await expect(page).toHaveURL(/\/arastirma\/[0-9a-f-]{36}$/);
    reportUrl = page.url();

    await expect(visible(page, "report-disclaimer")).toContainText("Sentetik sonuçlar öğrencilerin daha iyi öğrendiğini kanıtlayamaz.");
    const checks = visible(page, "zero-checks").getByRole("listitem");
    await expect(checks).toHaveCount(5);
    for (const item of await checks.all()) await expect(item).toContainText("hedefte");
    const chart = visible(page, "comparison-chart");
    await expect(chart.getByRole("figure")).toHaveCount(6);
    await expect(chart).toContainText("A. Sabit persona");
    await expect(chart).toContainText("B. Uyarlanabilir ajan");
    await expect(visible(page, "scenario-table").getByRole("row")).toHaveCount(17); // header + 16 scenarios
    await expect(visible(page, "qualitative-card")).toContainText("Durum: yapılmadı.");

    const href = await visible(page, "download-md").getAttribute("href");
    const response = await page.request.get(href!);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("## Nitel pedagojik değerlendirme (ölçümlerden ayrı)");
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("değerlendirme panosuna ve raporlara erişemez", async ({ page }) => {
    await page.goto("/arastirma");
    await expect(page).not.toHaveURL(/\/arastirma/);
    const id = reportUrl.split("/").pop();
    const response = await page.request.get(`/api/arastirma/degerlendirmeler/${id}/rapor?format=json`);
    expect(response.status()).toBe(403);
  });
});

test.describe("yönetici (temizlik)", () => {
  test.use({ storageState: storageState("admin") });

  test("erişimi kaldırır", async ({ page }) => {
    await page.goto("/admin/arastirma");
    const grants = visible(page, "research-grants");
    await grants.getByRole("button", { name: "Kaldır" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Erişimi kaldır" }).click();
    await expect(page.getByText("Kimseye erişim verilmedi.").first()).toBeVisible();
  });
});
