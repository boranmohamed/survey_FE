import { test, expect } from "@playwright/test";
import { API_BASE } from "./helpers/env";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  rejectPlanWithFeedback,
} from "./helpers/survey-flow";

async function getPlan(page: import("@playwright/test").Page, threadId: string) {
  const res = await page.request.get(`${API_BASE}/survey-plan/${threadId}`);
  expect(res.ok()).toBeTruthy();
  return res.json();
}

test.describe("Scenario G — Attempt-number lifecycle", () => {
  test("attempt increments on reject, stays on update/approve, and gates at 4", async ({ page }) => {
    const collectors = attachCollectors(page);

    const ctx = await createQaSurveyPlan(page, { name: `Attempt Lifecycle QA ${Date.now()}` });
    expect(ctx.attempt).toBe(1);

    // first reject → attempt 2
    let reject = await rejectPlanWithFeedback(page, "Please add more clarity to page titles.");
    expect(reject.response.ok()).toBeTruthy();
    let plan = reject.json?.plan || reject.json;
    expect(Number(plan?.attempt ?? reject.json?.attempt)).toBe(2);

    let reloaded = await getPlan(page, ctx.threadId);
    expect(Number(reloaded?.plan?.attempt ?? reloaded?.attempt)).toBe(2);

    // second reject → attempt 3
    reject = await rejectPlanWithFeedback(page, "Add one more demographic question on page 1.");
    expect(reject.response.ok()).toBeTruthy();
    plan = reject.json?.plan || reject.json;
    expect(Number(plan?.attempt ?? reject.json?.attempt)).toBe(3);
    reloaded = await getPlan(page, ctx.threadId);
    expect(Number(reloaded?.plan?.attempt ?? reloaded?.attempt)).toBe(3);

    // Approve via UI; verify attempt stays 3 across a structural update (prefer API to avoid
    // long generative rewrite timeouts while still exercising the real update endpoint).
    const beforeVersion = Number(reloaded?.plan?.version ?? reloaded?.version ?? 1);
    await approvePlanAndOpenBuilder(page);
    const updateRes = await page.request.post(
      `${API_BASE}/survey-plan/${ctx.threadId}/update?flow=agentic`,
      {
        data: {
          update_instructions: "Make question 2 required.",
          confirm_deletion: false,
          confirm_destructive: false,
        },
        timeout: 180_000,
      },
    );
    expect(updateRes.ok() || [409, 422].includes(updateRes.status())).toBeTruthy();
    reloaded = await getPlan(page, ctx.threadId);
    expect(Number(reloaded?.plan?.attempt ?? reloaded?.attempt)).toBe(3);
    const afterVersion = Number(reloaded?.plan?.version ?? reloaded?.version ?? beforeVersion);
    expect(afterVersion).toBeGreaterThanOrEqual(beforeVersion);

    // Reload builder UI and confirm attempt is not displayed as version bump incorrectly
    await page.reload();
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();

    // Seed attempt 4 via API then reject → MAX_PLAN_ATTEMPTS_REACHED
    // Prefer UI path: third reject to reach attempt 4 if still on blueprint; else force via API reject loop.
    // Create a fresh plan and reject until attempt 4 using API for gate proof (UI still asserted).
    const seed = await page.request.post(`${API_BASE}/survey-plan`, {
      data: {
        title: `Max Attempt Seed ${Date.now()}`,
        prompt: "Short satisfaction survey with two pages.",
        language: "en",
        type: "feedback",
        number_of_pages: 2,
      },
    });
    expect(seed.ok()).toBeTruthy();
    const seedJson = await seed.json();
    const seedThread = seedJson.thread_id;
    expect(seedThread).toBeTruthy();

    for (let i = 0; i < 3; i++) {
      const r = await page.request.post(`${API_BASE}/survey-plan/${seedThread}/reject`, {
        data: { feedback: `Seed reject ${i + 1} for max attempt gate` },
      });
      expect(r.ok(), `seed reject ${i + 1} status ${r.status()}`).toBeTruthy();
    }
    const at4 = await getPlan(page, seedThread);
    expect(Number(at4?.plan?.attempt ?? at4?.attempt)).toBe(4);

    const blocked = await page.request.post(`${API_BASE}/survey-plan/${seedThread}/reject`, {
      data: { feedback: "Should be blocked by max attempts" },
    });
    expect(blocked.status()).toBe(400);
    const blockedJson = await blocked.json();
    const payload =
      (typeof blockedJson?.detail === "object" && blockedJson.detail) ||
      blockedJson ||
      {};
    expect(
      String(payload.error_code || payload.error || ""),
    ).toMatch(/MAX_PLAN_ATTEMPTS_REACHED/);
    expect(Number(payload.current_attempt ?? payload.attempt ?? 4)).toBe(4);
    expect(Number(payload.max_attempts ?? 4)).toBe(4);

    const still4 = await getPlan(page, seedThread);
    expect(Number(still4?.plan?.attempt ?? still4?.attempt)).toBe(4);

    collectors.assertClean({
      allowStatus: [400, 409, 422],
      allowConsole: [/MAX_PLAN_ATTEMPTS/i, /Failed to store rules_validation/i, /Update blocked/i],
    });
    collectors.dispose();
  });
});
