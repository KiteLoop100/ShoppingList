import { test, expect } from "@playwright/test";

/**
 * Unauthenticated visitors must land on the login page.
 * Uses a fresh context without the shared storageState from global-setup.
 */
test.describe("Accounts-only gate", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("unauthenticated visitor is redirected to /login", async ({ page }) => {
    await page.goto("/de");
    await expect(page).toHaveURL(/\/de\/login/);
    await expect(page.getByRole("heading", { name: /Digital Shopping List/i })).toBeVisible();
  });

  test("privacy page stays public", async ({ page }) => {
    const response = await page.goto("/de/privacy");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/de\/privacy/);
  });
});
