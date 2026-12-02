import { test, expect } from "@playwright/test";
import { APP_BASE, BACKEND_ORIGIN, FRONTEND_ORIGIN } from "./helpers/env";
import { attachCollectors, assertBackendTarget } from "./helpers/network";

test.describe("Scenario A — Frontend/backend connectivity", () => {
  test("opens frontend and proves planner API hits expected backend origin", async ({ page }) => {
    const collectors = attachCollectors(page);
    const plannerHits: string[] = [];

    page.on("request", (req) => {
      const url = req.url();
      if (url.includes("/api/upsert-survey/")) {
        plannerHits.push(url);
        assertBackendTarget(url);
      }
    });

    await page.goto(`${APP_BASE}/`);
    await expect(page.getByRole("heading", { name: /Al-Khwarizmi Survey Platform/i })).toBeVisible();

    // Health from browser context (same machine, proves BE reachable)
    const health = await page.request.get(`${BACKEND_ORIGIN}/health`);
    expect(health.ok()).toBeTruthy();
    const healthJson = await health.json();
    expect(healthJson.status).toBe("ok");

    const ready = await page.request.get(`${BACKEND_ORIGIN}/health/ready`);
    expect(ready.ok()).toBeTruthy();
    const readyJson = await ready.json();
    expect(readyJson.persistence).toBe("local_file");

    // Drive a real FE→BE create call
    await page.getByRole("link", { name: /Create New Survey/i }).click();
    await page.getByLabel(/Survey Name/i).fill(`Connectivity QA ${Date.now()}`);
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.getByRole("combobox", { name: /Survey Type/i }).click();
    await page.getByRole("option", { name: /^General$/i }).click();
    await page.keyboard.press("Escape").catch(() => undefined);
    // AI Model sits below the fold on smaller viewports — scroll then select by index.
    const modelBox = page.getByRole("combobox").nth(2);
    await modelBox.scrollIntoViewIfNeeded();
    await modelBox.click();
    await page.getByRole("option", { name: /^gpt-5-mini$/i }).click();
    await page.getByRole("button", { name: /Next Step/i }).scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: /Next Step/i }).click();

    const prompt = page.locator("textarea").first();
    await prompt.fill(
      "Create a short connectivity smoke survey with overall satisfaction and one open comment.",
    );

    const [createRes] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/api/upsert-survey/survey-plan") &&
          r.request().method() === "POST" &&
          !r.url().includes("/fast"),
        { timeout: 120_000 },
      ),
      page.getByRole("button", { name: /^Generate$/i }).click(),
    ]);

    assertBackendTarget(createRes.url());
    expect(createRes.url().startsWith(BACKEND_ORIGIN)).toBeTruthy();
    expect(createRes.ok()).toBeTruthy();
    const body = await createRes.json();
    expect(body.thread_id || body.data?.thread_id).toBeTruthy();

    // Must not have used FE origin as API host for upsert-survey
    for (const url of plannerHits) {
      expect(url.startsWith(FRONTEND_ORIGIN)).toBeFalsy();
      expect(url).not.toContain(":8000/");
    }

    await expect(page.getByRole("button", { name: /Approve & Build Survey/i })).toBeVisible({
      timeout: 60_000,
    });

    collectors.assertClean();
    collectors.dispose();
  });
});
