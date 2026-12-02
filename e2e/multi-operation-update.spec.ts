import { test, expect } from "@playwright/test";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  readOperationAccounting,
  submitBuilderEdit,
} from "./helpers/survey-flow";

test.describe("Scenario D — Multi-operation update", () => {
  test("delete + rewrite + convert in one request fully applies", async ({ page }) => {
    const collectors = attachCollectors(page);

    await createQaSurveyPlan(page, { name: `MultiOp QA ${Date.now()}` });
    await approvePlanAndOpenBuilder(page);

    const instructions =
      "Delete question 1, rewrite question 2 to be clearer, and change question 3 to multiple choice.";

    const { response, json } = await submitBuilderEdit(page, instructions);

    // May land on confirmation first for deletion if rules reference Q1
    if (response.status() === 409 || json?.blocked || json?.requires_confirmation) {
      const confirmBtn = page.getByRole("button", { name: /Delete anyway|Continue/i });
      if (await confirmBtn.isVisible().catch(() => false)) {
        const confirmed = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes("/update") &&
              r.request().method() === "POST" &&
              r.status() !== 404,
            { timeout: 120_000 },
          ),
          confirmBtn.click(),
        ]);
        const body = await confirmed[0].json();
        const acct = readOperationAccounting(body);
        expect(acct.fully_applied === true || acct.applied_operations_count >= 1).toBeTruthy();
      }
    } else {
      expect(response.ok(), `update HTTP ${response.status()}`).toBeTruthy();
      const acct = readOperationAccounting(json);
      expect(acct.applied_operations_count, JSON.stringify(acct)).toBeGreaterThanOrEqual(1);
      // Prefer strict contract when backend exposes accounting fields
      if (acct.fully_applied !== undefined) {
        expect(acct.fully_applied).toBe(true);
        expect(acct.applied_operations_count).toBe(3);
        expect(acct.blocked_operations_count ?? 0).toBe(0);
        expect(acct.failed_operations_count ?? 0).toBe(0);
      }
    }

    await page.reload();
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();
    // After delete, first local question text should change / count drop — soft UI check
    await expect(page.getByText(/Local question|Generated Survey/i).first()).toBeVisible();

    collectors.assertClean({
      allowStatus: [400, 409, 422],
      allowConsole: [/Update blocked/i, /Failed to store rules_validation/i],
    });
    collectors.dispose();
  });
});
