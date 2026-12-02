import { test, expect } from "@playwright/test";
import { APP_BASE } from "./helpers/env";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
} from "./helpers/survey-flow";

test.describe("Scenario H + regression smoke", () => {
  test("visits core routes, hard refresh, and guards duplicate submit", async ({ page, context }) => {
    const collectors = attachCollectors(page);

    await page.goto(`${APP_BASE}/`);
    await expect(page.getByRole("heading", { name: /Al-Khwarizmi Survey Platform/i })).toBeVisible();

    await page.goto(`${APP_BASE}/config`);
    await expect(page.getByRole("heading", { name: /Let's start with the basics/i })).toBeVisible();

    const ctx = await createQaSurveyPlan(page, { name: `Regression Smoke QA ${Date.now()}` });
    const { surveyId } = await approvePlanAndOpenBuilder(page);

    // Hard refresh persistence
    await page.reload();
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();

    // Browser back/forward
    await page.goBack();
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/builder/${surveyId}`));

    // Direct route access
    await page.goto(`${APP_BASE}/builder/${surveyId}`);
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();

    // New tab
    const page2 = await context.newPage();
    const collectors2 = attachCollectors(page2);
    await page2.goto(`${APP_BASE}/builder/${surveyId}`);
    await expect(page2.getByPlaceholder(/update instructions/i)).toBeVisible();
    collectors2.dispose();
    await page2.close();

    // Rules route smoke
    await page.goto(`${APP_BASE}/rules/${surveyId}`);
    await page.waitForLoadState("domcontentloaded");
    await page.goto(`${APP_BASE}/survey/${surveyId}/rules`);
    await page.waitForLoadState("domcontentloaded");

    // Double-click Submit Edit while empty should remain disabled / no crash
    await page.goto(`${APP_BASE}/builder/${surveyId}`);
    const submit = page.getByRole("button", { name: /Submit Edit/i });
    await expect(submit).toBeDisabled();

    // Rapid double click when enabled: fill then double-click once
    await page.getByPlaceholder(/update instructions/i).fill("Rewrite question 2 to be slightly clearer.");
    await expect(submit).toBeEnabled();
    await submit.dblclick();
    // Should show Updating or complete without uncaught errors
    await page.waitForTimeout(500); // brief settle only — documented: dblclick race observation
    await expect(page.locator("body")).toBeVisible();

    expect(ctx.threadId).toBeTruthy();

    collectors.assertClean({
      allowStatus: [400, 404, 409, 422],
      allowConsole: [/Failed to store rules_validation/i, /Update blocked/i, /404/i],
    });
    collectors.dispose();
  });
});
