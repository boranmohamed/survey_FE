import { test, expect } from "@playwright/test";
import { EXPECTED_CANONICAL_TYPES, MIXED_TYPE_PROMPT } from "./helpers/env";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  extractGeneratedTypeMap,
  extractSpecTypeMap,
} from "./helpers/survey-flow";

test.describe("Scenarios B+C — Mixed plan types and question type propagation", () => {
  test("plan has mixed canonical types; approve propagates types into UI", async ({ page }) => {
    const collectors = attachCollectors(page);

    const ctx = await createQaSurveyPlan(page, {
      name: `Type Propagation QA ${Date.now()}`,
      language: "English",
      prompt: MIXED_TYPE_PROMPT,
    });

    expect(ctx.pageCount).toBeGreaterThan(0);
    expect(ctx.questionSpecCount).toBeGreaterThan(0);
    expect(ctx.attempt).toBe(1);

    const planned = extractSpecTypeMap(ctx.planJson);
    const plannedTypes = Object.values(planned);
    expect(plannedTypes.length).toBeGreaterThan(0);
    expect(plannedTypes.every((t) => t === "radio")).toBeFalsy();
    for (const [specId, qType] of Object.entries(planned)) {
      expect(EXPECTED_CANONICAL_TYPES.has(qType), `${specId}=${qType}`).toBeTruthy();
    }
    const uniquePlanned = new Set(plannedTypes);
    expect(
      ["radio", "text_field", "checkbox_list", "scale", "dropdown_list", "text_area"].filter((t) =>
        uniquePlanned.has(t),
      ).length,
    ).toBeGreaterThanOrEqual(4);

    const { approveJson } = await approvePlanAndOpenBuilder(page);
    const generated = extractGeneratedTypeMap(approveJson);
    const generatedTypes = Object.values(generated);
    expect(
      generatedTypes.length,
      `response-mapping failure: no controls/questions in approve payload keys=${Object.keys(approveJson || {}).join(",")}`,
    ).toBeGreaterThan(0);

    const mismatches: string[] = [];
    for (const [specId, plannedType] of Object.entries(planned)) {
      const got = generated[specId];
      if (!got) {
        mismatches.push(`${specId}: missing in generated`);
        continue;
      }
      if (got !== plannedType) {
        mismatches.push(`${specId}: planned=${plannedType} generated=${got}`);
      }
    }
    expect(mismatches, `backend type failure: ${mismatches.join("; ")}`).toEqual([]);
    expect(
      generatedTypes.every((t) => t === "radio"),
      "backend type failure: all generated types are radio",
    ).toBeFalsy();

    await expect(page.getByText(/Generated Survey Questions|Local question/i).first()).toBeVisible({
      timeout: 30_000,
    });

    // Frontend rendering checks — scroll into view; Builder may paginate sections.
    if (generatedTypes.includes("text_area")) {
      const area = page.locator("textarea").filter({ hasNot: page.getByPlaceholder(/update instructions/i) });
      // Prefer question card textareas; fall back to any non-edit textarea
      const questionArea = page.locator('.min-h-\\[100px\\], textarea[placeholder="Type your answer here..."]');
      await questionArea.first().scrollIntoViewIfNeeded().catch(() => undefined);
      const count = Math.max(await questionArea.count(), await area.count());
      expect(
        count,
        "frontend-rendering failure: text_area missing in UI",
      ).toBeGreaterThan(0);
    }
    if (generatedTypes.includes("checkbox_list")) {
      expect(
        await page.locator('input[type="checkbox"], [role="checkbox"]').count(),
        "frontend-rendering failure: checkbox_list missing in UI",
      ).toBeGreaterThan(0);
    }
    if (generatedTypes.includes("radio")) {
      expect(await page.locator('input[type="radio"], [role="radiogroup"]').count()).toBeGreaterThan(0);
    }

    await page.reload();
    await expect(page.getByText(/Generated Survey Questions|Local question/i).first()).toBeVisible({
      timeout: 30_000,
    });

    collectors.assertClean({ allowConsole: [/Failed to store rules_validation/i] });
    collectors.dispose();
  });
});
