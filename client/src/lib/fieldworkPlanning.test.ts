import assert from "node:assert/strict";
import test from "node:test";

import { fieldworkEffort, requiredFieldworkTeam } from "./fieldworkPlanning";

const household = {
  id: "household",
  label: "Household",
  unit: "interview" as const,
  skipped: [],
  unresolved: [],
  seconds: {
    interview: { low: 60, high: 60 },
    building: { low: 300, high: 300 },
    dwelling: { low: 180, high: 180 },
    household: { low: 240, high: 240 },
    person: { low: 120, high: 150 },
  },
};

test("charges six households as three dwellings and two buildings", () => {
  assert.deepEqual(fieldworkEffort(household, 6, 4, 2, 2), { low: 5820, high: 6540 });
  assert.equal(fieldworkEffort(household, 6, 5, 2, 2).high, 6540 + 6 * 150);
});

test("vacant visits charge dwellings but no household or person records", () => {
  assert.deepEqual(fieldworkEffort({ ...household, unit: "dwelling" }, 6, 4, 2, 2), { low: 2340, high: 2340 });
});

test("required staffing rounds up for a positive whole working-day target", () => {
  assert.equal(requiredFieldworkTeam(50, 6, 3), 3);
  assert.equal(requiredFieldworkTeam(48, 6, 4), 2);
  assert.equal(requiredFieldworkTeam(0, 6, 4), 0);
  assert.equal(requiredFieldworkTeam(48, 6, 0), undefined);
  assert.equal(requiredFieldworkTeam(48, 6, 1.5), undefined);
  assert.equal(requiredFieldworkTeam(48, 25, 3), undefined);
});
