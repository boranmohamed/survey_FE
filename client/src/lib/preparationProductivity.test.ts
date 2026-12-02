import assert from "node:assert/strict";
import { test } from "node:test";
import { createPreparationActivityClock } from "./preparationActivity";
import { preparationSavings, surveyComplexity } from "./preparationProductivity";

const workload = {
  sections: 2, planned_fields: 8, requirements: 3, indicators: 0, review_findings: 0,
  entity_levels: 1, cross_entity_links: 0, planned_rules: 0, option_fields: 2, option_entries: 6,
  ai_drafts: 8, workbook_fields: 0, document_fields: 0, template_fields: 0, placeholders: 0,
  unattributed_fields: 0, attachment_used: false, workbook_translation: false,
};

test("classifies saved workload and preserves uncertainty in time differences", () => {
  assert.equal(surveyComplexity(workload), "low");
  assert.equal(surveyComplexity({ ...workload, review_findings: 1 }), "moderate");
  assert.equal(surveyComplexity({ ...workload, indicators: 8 }), "high");
  assert.equal(preparationSavings(undefined, { low: 20, high: 30 }), undefined);
  assert.deepEqual(preparationSavings({ low: 45, high: 65 }, { low: 20, high: 30 }), { low: 15, high: 45 });
  assert.deepEqual(preparationSavings({ low: 45, high: 65 }, { low: 40, high: 50 }), { low: -5, high: 25 });
});

test("attributes recent activity to one phase and excludes idle, hidden and paused intervals", () => {
  const clock = createPreparationActivityClock();
  clock.setStage(100, "review_ms");
  clock.interact(200);
  clock.setStage(800, "editing_ms");
  clock.interact(1000);
  clock.stop(25_000);
  clock.setStage(27_000, "approval_ms");
  clock.interact(27_500);
  clock.setStage(28_000, undefined);
  assert.deepEqual(clock.read(40_000), { review_ms: 600, editing_ms: 15_200, approval_ms: 500 });
});
