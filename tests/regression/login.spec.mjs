import { test, expect } from "../roles.fixture.mjs";
import { DEFAULT_BASE_URL } from "../../Pages/dashboardPage.js";

const createdProjectNames = new Set();

test.describe("Regression — Login Cases", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(DEFAULT_BASE_URL, { waitUntil: "domcontentloaded" });
  });


  test("@regression User login - authenticated session lands on the dashboard", async ({ page }) => {
      await expect(page, "Authenticated user must not be redirected to /login").not.toHaveURL(/\/login/);
    await expect(page.getByRole("button", { name: /create project/i })).toBeVisible();
      await expect(page.getByRole("button", { name: "User profile menu" })).toBeVisible();
      await expect(page.getByPlaceholder(/search projects/i).first()).toBeVisible();
   });
  
    test("@regression Login rejects an invalid password", async ({ browser }) => {
      test.skip(!process.env.BREEZE_USERNAME || !process.env.BREEZE_PASSWORD, "BREEZE_USERNAME / BREEZE_PASSWORD are required.");
      // browser.newContext() inherits storageState from the config, so clear it explicitly.
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const page = await context.newPage();
      try {
        await page.goto(DEFAULT_BASE_URL, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(3000); // let the SPA hydrate before clicking, as global-setup.js does
        // Landing page -> "Sign in"; some builds then show an extra "Sign in with Breeze AI" step (same as global-setup.js).
        const landingSignIn = page.getByRole("button", { name: /^Sign in( to Breeze)?$/i }).first();
        if (await landingSignIn.isVisible({ timeout: 10000 }).catch(() => false)) {
          await landingSignIn.click();
        }
        const withBreeze = page.locator('button:has-text("Sign in with Breeze AI"), a:has-text("Sign in with Breeze AI")').first();
        if (await withBreeze.isVisible({ timeout: 5000 }).catch(() => false)) {
          await withBreeze.click();
        }
        await page.waitForURL(/login-new\.accionbreeze\.com/, { timeout: 30000 });
        // Keycloak login form (same selectors as global-setup.js)
        await page.locator("#username, input[name='username']").fill(process.env.BREEZE_USERNAME);
        await page.locator("#password, input[name='password']").fill(`${process.env.BREEZE_PASSWORD}-wrong`);
        await page.locator("#kc-login, button[name='login'], button[type='submit']").click();
        await expect(page.getByText("Invalid username or password"), "Wrong password must be rejected").toBeVisible({ timeout: 30000 });
        await expect(page.getByRole("button", { name: /create project/i }), "Must not reach the dashboard").toBeHidden();
      } finally {
        await context.close();
      }
    });
  
    test("@regression Role-based access (Admin, End User, Viewer)", async ({ ownerPage, adminPage, viewerPage }) => {
      const settingsTabs = async (p) => {
        await p.goto(`${DEFAULT_BASE_URL}settings?tab=project`, { waitUntil: "domcontentloaded" });
        await expect(p.getByRole("tab", { name: "Themes" })).toBeVisible();
        return p.getByRole("tab").allInnerTexts();
      };
      const adminOnly = ["User Management", "Jira Board Management", "Topology Reports"];
  
      // End User (default account): can create projects, no "All" tab, no admin settings tabs
      await ownerPage.goto(DEFAULT_BASE_URL, { waitUntil: "domcontentloaded" });
      await expect(ownerPage.getByRole("button", { name: /create project/i })).toBeVisible();
      await expect(ownerPage.getByRole("tab", { name: "All", exact: true })).toBeHidden();
      await expect(ownerPage.getByRole("tab", { name: "Archived" })).toBeVisible();
      const userTabs = await settingsTabs(ownerPage);
      for (const tab of adminOnly) expect(userTabs, `End User must not see "${tab}"`).not.toContain(tab);
  
      // Admin: "All" tab and admin settings tabs
      await adminPage.goto(DEFAULT_BASE_URL, { waitUntil: "domcontentloaded" });
      await expect(adminPage.getByRole("tab", { name: "All", exact: true })).toBeVisible();
      const adminTabs = await settingsTabs(adminPage);
      for (const tab of adminOnly) expect(adminTabs, `Admin should see "${tab}"`).toContain(tab);
  
      // Viewer: read-only - no Create project, no Archived/All tabs, no admin settings tabs
      await viewerPage.goto(DEFAULT_BASE_URL, { waitUntil: "domcontentloaded" });
      await expect(viewerPage.getByRole("tab", { name: "My projects" })).toBeVisible();
      await expect(viewerPage.getByRole("button", { name: /create project/i }), "Viewer must not create projects").toBeHidden();
      await expect(viewerPage.getByRole("tab", { name: "Archived" })).toBeHidden();
      await expect(viewerPage.getByRole("tab", { name: "All", exact: true })).toBeHidden();
      const viewerTabs = await settingsTabs(viewerPage);
      for (const tab of adminOnly) expect(viewerTabs, `Viewer must not see "${tab}"`).not.toContain(tab);
    });  
});
