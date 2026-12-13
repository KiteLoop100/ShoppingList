import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { createAdminClient } from "./supabase-admin";

export const E2E_EMAIL_DOMAIN = "e2e.invalid";

export interface E2eCredentials {
  email: string;
  password: string;
  userId: string;
}

/** Creates a confirmed throwaway user for e2e. Caller must clean it up. */
export async function createE2eUser(prefix = "e2e"): Promise<E2eCredentials> {
  const admin = createAdminClient();
  if (!admin) {
    throw new Error("[e2e] SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL missing in .env.local");
  }
  const email = `${prefix}-${Date.now()}-${randomBytes(3).toString("hex")}@${E2E_EMAIL_DOMAIN}`;
  const password = `E2e!${randomBytes(12).toString("base64url")}`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`[e2e] createUser failed: ${error?.message ?? "no user"}`);
  }
  return { email, password, userId: data.user.id };
}

/** Fills the login form and waits until navigation leaves /login. */
export async function signInViaLoginForm(
  page: Page,
  credentials: Pick<E2eCredentials, "email" | "password">,
): Promise<void> {
  await page.goto("/de/login");
  await page.getByPlaceholder(/e-?mail/i).fill(credentials.email);
  await page.locator('input[type="password"]').fill(credentials.password);
  await page.getByRole("button", { name: /anmelden|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 30_000 });
}
