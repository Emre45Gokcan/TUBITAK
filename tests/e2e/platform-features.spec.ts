import { type Page, expect, test } from "@playwright/test";
import { storageState } from "./support";

// Admin-only platform switches: every feature starts on; the admin turns one off and back on
// (confirming, since it sends written answers to the AI provider). Teachers can't open the page.
test.describe.configure({ mode: "serial" });

const row = (page: Page, key: string) => page.getByTestId(`feature-${key}`).filter({ visible: true });

test.describe("yönetici", () => {
  test.use({ storageState: storageState("admin") });

  test("özellikleri varsayılan açık görür, birini kapatıp onaylayarak yeniden açar", async ({ page }) => {
    await page.goto("/admin");
    await page.getByRole("link", { name: "Özellikler" }).click();
    await expect(page.getByRole("heading", { name: "Platform özellikleri", level: 1 })).toBeVisible();
    await expect(row(page, "webRobot")).toContainText("Açık");

    const ai = row(page, "miniAssessmentAi");
    await expect(ai).toContainText("Açık");
    await ai.getByRole("button", { name: "Kapat" }).click();
    await expect(ai).toContainText("Kapalı");

    await ai.getByRole("button", { name: "Aç" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Aç" }).click();
    await expect(ai).toContainText("Açık");
    await expect(ai.getByRole("button", { name: "Kapat" })).toBeVisible();
  });
});

test.describe("öğretmen", () => {
  test.use({ storageState: storageState("teacher") });

  test("platform özellikleri sayfasını açamaz", async ({ page }) => {
    await page.goto("/admin/ozellikler");
    await expect(page.getByRole("heading", { name: "Platform özellikleri" })).toHaveCount(0);
  });
});
