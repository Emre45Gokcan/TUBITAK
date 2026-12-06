import { type Page, expect, test } from "@playwright/test";
import { fixture, storageState } from "./support";

// Phones and tablets: no page is wider than the screen, the header folds its links into one menu
// button, and the student data tables become one card per row.
const PHONE = { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true };
const TABLET = { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true };

async function expectFitsScreen(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h1").first()).toBeVisible();
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${path} sayfası ekrandan geniş`).toBeLessThanOrEqual(clientWidth);
}

test.describe("telefonda öğrenci", () => {
  test.use({ ...PHONE, storageState: storageState("studentA") });

  test("sayfalar ekrana sığar ve verilerim tabloları kart olarak görünür", async ({ page }) => {
    const { math } = fixture().classrooms;
    for (const path of ["/ogrenci", "/ogrenci/verilerim", `/ogrenci/siniflar/${math}`, "/hesap"]) {
      await expectFitsScreen(page, path);
    }
    const table = page.getByTestId("my-data").filter({ visible: true });
    if (await table.count()) {
      // Cards: the header row is hidden and each value carries its column name.
      await expect(table.locator("thead")).toBeHidden();
      await expect(table.locator("td[data-label='Mesaj']").first()).toBeVisible();
    }
  });

  test("menü düğmesiyle sayfalar arasında gezinir", async ({ page }) => {
    await page.goto("/ogrenci");
    // The inline links are hidden; one menu button replaces them.
    await expect(page.getByRole("navigation", { name: "Ana menü" })).toBeHidden();
    await page.getByRole("button", { name: "Menü" }).tap();
    await expect(page.getByRole("menuitem", { name: "Sınıflarım" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("menuitem", { name: "Verilerim" }).tap();
    await expect(page).toHaveURL(/\/ogrenci\/verilerim$/);
    await expect(page.getByRole("menu")).toBeHidden();
    await page.getByRole("button", { name: "Menü" }).tap();
    await page.getByRole("menuitem", { name: "Hesabım" }).tap();
    await expect(page).toHaveURL(/\/hesap$/);
  });
});

test.describe("telefonda öğretmen", () => {
  test.use({ ...PHONE, storageState: storageState("teacher") });

  test("sınıf, kontrol merkezi ve robot önizlemesi ekrana sığar", async ({ page }) => {
    const { math } = fixture().classrooms;
    for (const path of [
      "/ogretmen",
      `/ogretmen/siniflar/${math}`,
      `/ogretmen/siniflar/${math}/kontrol`,
      // The persona picker used to be as wide as its longest option.
      `/ogretmen/siniflar/${math}/robot`,
      "/ogretmen/personalar/onizle",
    ]) {
      await expectFitsScreen(page, path);
    }
  });
});

test.describe("telefonda yönetici", () => {
  test.use({ ...PHONE, storageState: storageState("admin") });

  test("yönetim sayfaları ekrana sığar", async ({ page }) => {
    for (const path of ["/admin", "/admin/kullanicilar", "/admin/siniflar", "/admin/robotlar", "/admin/gizlilik"]) {
      await expectFitsScreen(page, path);
    }
  });
});

test.describe("tablette öğrenci", () => {
  test.use({ ...TABLET, storageState: storageState("studentA") });

  test("kısa menü başlıkta açık kalır", async ({ page }) => {
    await page.goto("/ogrenci");
    await expect(page.getByRole("navigation", { name: "Ana menü" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Menü" })).toBeHidden();
  });
});

test.describe("tablette yönetici", () => {
  test.use({ ...TABLET, storageState: storageState("admin") });

  test("uzun menü düğmeye katlanır", async ({ page }) => {
    await page.goto("/admin");
    await expect(page.getByRole("navigation", { name: "Ana menü" })).toBeHidden();
    await page.getByRole("button", { name: "Menü" }).tap();
    await page.getByRole("menuitem", { name: "Kullanıcılar" }).tap();
    await expect(page).toHaveURL(/\/admin\/kullanicilar$/);
  });
});
