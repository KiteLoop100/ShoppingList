import fs from "node:fs";
import { chromium, type FullConfig } from "@playwright/test";
import { AUTH_DIR, AUTH_FILE } from "./helpers/auth-file";
import { skipOnboarding, waitForListReady } from "./helpers/app";
import { getSessionUserId } from "./helpers/test-user";
import { createE2eUser, signInViaLoginForm } from "./helpers/e2e-user";

/**
 * Creates one confirmed throwaway user per run and stores the session for every test.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  const { baseURL, viewport, isMobile, hasTouch, locale, timezoneId, deviceScaleFactor, ignoreHTTPSErrors } =
    config.projects[0].use;

  const credentials = await createE2eUser("e2e-setup");

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      baseURL, viewport, isMobile, hasTouch, locale, timezoneId, deviceScaleFactor, ignoreHTTPSErrors,
    });
    const page = await context.newPage();
    await skipOnboarding(page);
    await signInViaLoginForm(page, credentials);
    await waitForListReady(page);

    const userId = await getSessionUserId(context);
    if (!userId) throw new Error("[e2e global-setup] no Supabase session cookie after login");
    if (userId !== credentials.userId) {
      throw new Error(
        `[e2e global-setup] session user ${userId} does not match created user ${credentials.userId}`,
      );
    }

    fs.mkdirSync(AUTH_DIR, { recursive: true });
    await context.storageState({ path: AUTH_FILE });
    console.log(`[e2e global-setup] registered test user ${userId} (${credentials.email}) → ${AUTH_FILE}`);
    await context.close();
  } finally {
    await browser.close();
  }
}
