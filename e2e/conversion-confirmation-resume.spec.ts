import { test, expect } from "@playwright/test";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  readOperationAccounting,
  submitBuilderEdit,
} from "./helpers/survey-flow";

/**
 * Product policy (2026-07): explicit question-type conversion applies immediately.
 * Confirmation is no longer required for published/approved surveys.
 */
test.describe("Scenario E — Direct conversion (no confirmation)", () => {
  test("convert applies in one request without confirmation modal", async ({ page }) => {
    test.setTimeout(300_000);
    const collectors = attachCollectors(page);

    await createQaSurveyPlan(page, { name: `Direct Convert QA ${Date.now()}` });
    await approvePlanAndOpenBuilder(page);

    // Single convert is enough to prove confirmation is gone for published surveys.
    const instructions = "Convert question 1 to a text area.";

    const { response, json } = await submitBuilderEdit(page, instructions);
    const acct = readOperationAccounting(json);

    expect(response.ok(), `update HTTP ${response.status()}`).toBeTruthy();
    expect(json?.requires_confirmation).not.toBe(true);
    expect(json?.blocked).not.toBe(true);
    expect(json?.confirmation_type).not.toBe("destructive_question_transformation");

    if (acct.applied_operations_count !== undefined) {
      expect(acct.applied_operations_count).toBeGreaterThanOrEqual(1);
      expect(acct.blocked_operations_count ?? 0).toBe(0);
    }

    const confirmTitle = page.getByRole("heading", { name: /Confirm question type change/i });
    await expect(confirmTitle).toHaveCount(0);

    await page.reload();
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();
    await expect(confirmTitle).toHaveCount(0);

    collectors.assertClean({
      allowConsole: [/Failed to store rules_validation/i],
    });
    collectors.dispose();
  });
});
