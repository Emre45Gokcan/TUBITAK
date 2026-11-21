import { type Page, expect, test } from "@playwright/test";
import { BASE_URL } from "../../playwright.config";
import { countRows, fixture, personaCountLike, personaIdByName, storageState, versionCountOf } from "./support";

// One teacher builds a persona step by step, so the tests in this file run in order.
// Role locators skip hidden elements: earlier pages stay mounted (hidden) after navigation.
test.describe.configure({ mode: "serial" });

const NAME = "E2E Cebir Dedektifi";

async function confirm(page: Page, button: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: button, exact: true }).click();
}

test.describe("öğretmen personaları", () => {
  test.use({ storageState: storageState("teacher") });

  test("hazır personadan oluşturur, düzenler, yayımlar; yayımlanan sürüm korunur", async ({ page }) => {
    await page.goto("/ogretmen");
    await page.getByRole("link", { name: "Personalar" }).click();
    await expect(page).toHaveURL("/ogretmen/personalar");
    await expect(page.getByRole("link", { name: "Personalar" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "Sınıflarım" })).not.toHaveAttribute("aria-current", "page");

    const templates = page.getByRole("region", { name: "Hazır personalar" }).getByRole("listitem");
    await expect(templates).toHaveCount(6);
    const detective = templates.filter({ hasText: "Hata Dedektifi" });
    await expect(detective).toContainText("Kaçınır: Öğrenciyi küçük düşürmek");
    await detective.getByRole("link", { name: "Kopyala ve düzenle" }).click();

    // Character and teaching strategy are separate sections; change something in each.
    await expect(page.getByRole("textbox", { name: "Persona adı" })).toHaveValue("Hata Dedektifi");
    await page.getByRole("textbox", { name: "Persona adı" }).fill(NAME);
    await page.getByText("Gece mavisi", { exact: true }).filter({ visible: true }).click();
    await page.getByRole("spinbutton", { name: /İpucu sınırı/ }).fill("4");
    await page.getByRole("button", { name: "Taslak olarak kaydet" }).click();

    await expect(page.getByRole("heading", { level: 1 })).toContainText(NAME);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Taslak");
    await expect(page.getByText("Henüz yayımlanmış sürüm yok.")).toBeVisible();

    await confirm(page, "Yayımla");
    await expect(page.getByText("Sürüm 1 yayımlandı.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Yayımlandı · sürüm 1");

    // Editing changes only the draft until it is published again.
    await page.getByRole("link", { name: "Düzenle" }).click();
    await page.getByRole("combobox", { name: "Cevap açıklama politikası" }).selectOption("hints_only");
    await page.getByRole("button", { name: "Taslağı kaydet" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Yayımlanmamış değişiklik");
    await expect(page.getByRole("row", { name: /Sürüm \d/ })).toHaveCount(1);

    await confirm(page, "Yayımla");
    await expect(page.getByText("Sürüm 2 yayımlandı.")).toBeVisible();
    await expect(page.getByRole("row", { name: /Sürüm \d/ })).toHaveCount(2);
    const log = page.getByTestId("persona-audit");
    await expect(log).toContainText("Hazır personadan oluşturuldu");
    await expect(log).toContainText("Sürüm 1 yayımlandı");
    await expect(log).toContainText("Taslak düzenlendi: Cevap açıklama politikası");
    await expect(log).toContainText("Sürüm 2 yayımlandı");
    expect(await versionCountOf(NAME)).toBe(2);
  });

  test("personayı deneme alanında önizler ve persona değiştirir", async ({ page }) => {
    const sessionsBefore = await countRows("learning_session");
    const id = await personaIdByName(NAME);
    await page.goto(`/ogretmen/personalar/${id}`);
    await page.getByRole("link", { name: "Taslağı önizle" }).click();
    await expect(page.getByRole("combobox", { name: "Önizlenen persona" })).toHaveValue(`persona:${id}`);
    await expect(page.getByRole("img", { name: /Robotun yüzü/ })).toHaveAttribute("data-look", "night");

    const sent = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk"));
    await page.getByRole("textbox", { name: "Yazarak konuş" }).fill("2x + 3 = 7 denkleminde x = 5 buldum, doğru mu?");
    await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
    const body = await (await sent).json();
    expect(body).toMatchObject({ preview: true, persona: NAME });
    await expect(page.getByTestId("companion-log")).toContainText(body.text);

    // Another persona starts a fresh preview conversation with its own look.
    await page.getByRole("combobox", { name: "Önizlenen persona" }).selectOption({ label: "Argüman Atölyesi" });
    await expect(page.getByTestId("companion-log")).not.toContainText(body.text);
    await expect(page.getByRole("img", { name: /Robotun yüzü/ })).toHaveAttribute("data-look", "plum");
    const next = page.waitForResponse((r) => r.url().endsWith("/api/companion/talk"));
    await page.getByRole("textbox", { name: "Yazarak konuş" }).fill("Bir iddiayı nasıl desteklerim?");
    await page.getByRole("textbox", { name: "Yazarak konuş" }).press("Enter");
    expect((await (await next).json()).persona).toBe("Argüman Atölyesi");
    expect(await countRows("learning_session")).toBe(sessionsBefore);
  });

  test("hazır personaları sırayla önizler; deneme alanı her seferinde doğru personayı seçer", async ({ page }) => {
    const picker = page.getByRole("combobox", { name: "Önizlenen persona" });
    for (const [name, key] of [
      ["Sınav Stratejisti", "sinav-stratejisti"],
      ["Bilimsel Araştırmacı", "bilimsel-arastirmaci"],
    ]) {
      await page.goto("/ogretmen/personalar");
      const card = page.getByRole("region", { name: "Hazır personalar" }).getByRole("listitem").filter({ hasText: name });
      await card.getByRole("link", { name: "Önizle" }).click();
      await expect(picker).toHaveValue(`template:${key}`);
    }
  });

  test("sınıf önizlemesinde persona seçilebilir; öğrenciler varsayılan robotta kalır", async ({ page }) => {
    await page.goto(`/ogretmen/siniflar/${fixture().classrooms.math}/robot`);
    const picker = page.getByRole("combobox", { name: "Önizlenen persona" });
    await expect(picker).toHaveValue("default");
    await expect(picker.locator("option", { hasText: `${NAME} (sürüm 2, yayımlanan)` })).toHaveCount(1);
    await expect(picker.locator("option", { hasText: `${NAME} (sürüm 1)` })).toHaveCount(1);
    await expect(page.getByText("Öğrenciler şu an varsayılan çalışma robotuyla")).toBeVisible();
  });

  test("kopyalar ve arşivler; arşivlenen persona düzenlenemez", async ({ page }) => {
    await page.goto(`/ogretmen/personalar/${await personaIdByName(NAME)}`);
    await page.getByRole("button", { name: "Kopyala", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`${NAME} (kopya)`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Taslak");

    await confirm(page, "Arşivle");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Arşivlendi");
    await expect(page.getByRole("link", { name: "Düzenle" })).toHaveCount(0);
    await page.goto(`/ogretmen/personalar/${await personaIdByName(`${NAME} (kopya)`)}/duzenle`);
    await expect(page.getByText("Arşivlenmiş bir persona düzenlenemez")).toBeVisible();
    expect(await personaCountLike(NAME)).toBe(2);
  });
});

test.describe("başka öğretmen", () => {
  test.use({ storageState: storageState("otherTeacher") });

  test("başka öğretmenin personasını göremez, düzenleyemez ve önizleyemez", async ({ page }) => {
    const id = await personaIdByName(NAME);
    for (const path of [`/ogretmen/personalar/${id}`, `/ogretmen/personalar/${id}/duzenle`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Sayfa bulunamadı" })).toBeVisible();
    }
    await page.goto("/ogretmen/personalar");
    await expect(page.getByText("Henüz personanız yok.")).toBeVisible();

    const response = await page.request.post("/api/companion/talk", {
      multipart: { text: "x", persona: `persona:${id}` },
      headers: { origin: BASE_URL },
    });
    expect(response.status()).toBe(404);
    // The picker falls back to the default robot for a persona that isn't theirs.
    await page.goto(`/ogretmen/personalar/onizle?persona=persona:${id}`);
    await expect(page.getByRole("combobox", { name: "Önizlenen persona" })).toHaveValue("default");
  });
});

test.describe("öğrenci", () => {
  test.use({ storageState: storageState("studentA") });

  test("persona sayfalarına giremez ve web robotunda persona seçemez", async ({ page }) => {
    await page.goto("/ogretmen/personalar");
    await expect(page).toHaveURL(/\/ogrenci$/);
    const response = await page.request.post("/api/companion/talk", {
      multipart: { classroomId: fixture().classrooms.math, text: "x", persona: "template:sinav-stratejisti" },
      headers: { origin: BASE_URL },
    });
    expect(response.status()).toBe(403);
  });
});
