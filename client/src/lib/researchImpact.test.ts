import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeResearchImpact, fieldworkImpact } from "./researchImpact";

type Plan = Parameters<typeof analyzeResearchImpact>[0];
const service = { spec_id: "quality", question_type: "radio", intent: "Service quality", options_hint: ["Low", "High"] };
const satisfaction = { spec_id: "satisfaction", question_type: "scale", intent: "Overall satisfaction", options_hint: [] };
const req = { id: "quality-required", kind: "question", status: "planned_question", source_excerpt: "Ask about service quality",
  label: "Service quality", plan_refs: [{ kind: "question_spec", page_id: "feedback", spec_id: "quality" }] };
const plan = {
  pages: [{ id: "feedback", title: "Service", question_specs: [service, satisfaction] }],
  requirement_coverage: [req, { ...req, id: "duplicate" }],
} as unknown as Plan;

test("uses resolvable planned inputs, deduplicates objectives and excludes requested comparisons", () => {
  const result = analyzeResearchImpact(plan, 1);
  assert.deepEqual(result.objectives, ["available"]);
  assert.equal(result.insights[0].status, "available");
  assert.deepEqual(result.insights[0].fields.map(field => field.id), ["quality", "satisfaction"]);
  assert.equal(analyzeResearchImpact(plan, 1, "Compare overall satisfaction by service quality.").insights.length, 0);
  const changed = { ...plan, pages: [{ ...plan.pages[0], question_specs: [satisfaction] }] };
  const revised = analyzeResearchImpact(changed, 2);
  assert.equal(revised.analyzedPlanVersion, 2);
  assert.deepEqual(revised.objectives, ["review"]);
  assert.equal(revised.insights.length, 0);
});

test("offers Ajman census research cards only when their planned questions can support them", () => {
  const question = (spec_id: string, intent: string, entity_level: string) =>
    ({ spec_id, intent, entity_level, question_type: "radio", options_hint: ["Yes", "No"] });
  const planWithCensusFields = {
    census_baseline: { baseline_id: "ajman-census-2027" },
    pages: [
      { id: "housing", question_specs: [question("census-27", "Dwelling type", "dwelling"),
        question("census-38", "Tenure", "dwelling"), question("census-36", "Occupancy", "dwelling")] },
      { id: "feedback", question_specs: [
        { ...question("satisfaction-29", "Household comments", "household"), question_type: "text_area" },
      ] },
      { id: "health", question_specs: [
        question("census-111", "Disability", "person"), question("census-114", "Disability card", "person"),
      ] },
    ],
  } as unknown as Plan;
  const available = analyzeResearchImpact(planWithCensusFields).censusOpportunities;
  assert.deepEqual(available.map(item => item.status), ["review", "review", "review"]);
  assert.deepEqual(available.map(item => item.action?.fieldIds), [
    ["census-27", "census-38", "census-36"], ["satisfaction-29"], ["census-111", "census-114"],
  ]);
  const withoutHealth = { ...planWithCensusFields, pages: planWithCensusFields.pages.slice(0, 2) };
  assert.equal(analyzeResearchImpact(withoutHealth).censusOpportunities.length, 2);
  assert.equal(analyzeResearchImpact(plan).censusOpportunities.length, 0);
});

test("rejects incompatible levels and downgrades conditional or inferred fields", () => {
  const differentLevels = { ...plan, pages: [{ ...plan.pages[0], question_specs: [
    { ...service, entity_level: "household" }, { ...satisfaction, entity_level: "person" },
  ] }] };
  assert.equal(analyzeResearchImpact(differentLevels).insights.length, 0);
  const differentAudience = { ...plan, pages: [
    { ...plan.pages[0], section_brief: { audience: "All employees" }, question_specs: [service] },
    { id: "supervisors", section_brief: { audience: "Supervisors" }, question_specs: [satisfaction] },
  ] };
  assert.equal(analyzeResearchImpact(differentAudience).insights[0].status, "review");
  const routed = { ...plan, rule_planning: { rule_opportunities: [{ target_questions: ["satisfaction"] }] } };
  assert.equal(analyzeResearchImpact(routed).insights[0].status, "review");
  const scope = {
    suggested_rule_type: "show_question", trigger_question: "recent",
    condition: { operator: "equal_to", value: "Yes" },
  };
  const sharedRoute = { ...plan, pages: [{ ...plan.pages[0], question_specs: [
    { spec_id: "recent", question_type: "radio", intent: "Used the service recently" }, service, satisfaction,
  ] }], rule_planning: { rule_opportunities: [{ ...scope, target_questions: ["quality", "satisfaction"] }] } };
  assert.equal(analyzeResearchImpact(sharedRoute).insights[0].status, "available");
  const inferred = { ...plan, pages: [{ ...plan.pages[0], legacy_specs_inferred: true }] };
  assert.equal(analyzeResearchImpact(inferred).reports.length, 0);
});

test("validates indicator references and deduplicates restoration actions", () => {
  const indicator = { label: "Quality and satisfaction", status: "inputs_present", ids: ["unknown", "quality"],
    restore_id: "unknown", restore_preview: { label: "Additional question", section_id: "feedback" } };
  const model = analyzeResearchImpact({ ...plan, indicator_coverage: [{ items: [indicator, indicator] }] } as Plan);
  assert.equal(model.reports.filter(report => report.kind === "indicator").length, 0);
  assert.ok(model.objectives.includes("missing"));
  assert.equal(model.improvements.length, 1);
  assert.equal(model.improvements[0].restoration?.section_id, "feedback");
});

test("fieldwork compares operational effort with optional signed staff value", () => {
  const result = fieldworkImpact(10000, 60, 50, 6, 55, 40)!;
  const close = (actual: number | undefined, expected: number) => assert.ok(Math.abs(actual! - expected) < 0.01);
  assert.equal(result.hours, 10000);
  close(result.alternativeHours, 9166.67);
  close(result.savedHours, 833.33);
  close(result.savedDays, 2.78);
  close(result.reduction, 8.33);
  close(result.staffValue, 33333.33);
  assert.equal(fieldworkImpact(10, 5, 1, 1, 6)?.staffValue, undefined);
  assert.ok(fieldworkImpact(10, 5, 1, 1, 6, 40)!.staffValue! < 0);
  assert.equal(fieldworkImpact(0, 5.5, 1, 0.5, 0, 0)?.hours, 0);
  assert.equal(fieldworkImpact(-1, 5, 1, 1), undefined);
  assert.equal(fieldworkImpact(1, 0, 1, 1), undefined);
  assert.equal(fieldworkImpact(1, 5, 0, 1), undefined);
  assert.equal(fieldworkImpact(1, 5, 1, 0), undefined);
  assert.equal(fieldworkImpact(1, 5, 1, 25), undefined);
  assert.equal(fieldworkImpact(1, 5, 1, 1, -1), undefined);
  assert.equal(fieldworkImpact(1, 5, 1, 1, 0, -1), undefined);
  assert.ok(fieldworkImpact(1000000000, 100, 1, 1));
  assert.equal(fieldworkImpact(1e300, 100, 1, 1), undefined);
});

test("modeled workload avoids an extra working day from rounding per-interview duration", () => {
  const modeledSeconds = 3600;
  const minutesPerInterview = modeledSeconds / 7 / 60;
  const result = fieldworkImpact(7, minutesPerInterview, 1, 1, undefined, undefined, modeledSeconds)!;
  assert.equal(result.hours, 1);
  assert.equal(Math.ceil(result.days), 1);
});

test("suggests one optional rating explanation only when the original plan permits it", () => {
  const fixture = { ...plan, estimated_question_count: 2, pages: [{
    ...plan.pages[0], section_brief: { question_count: 2 },
  }] };
  assert.equal(analyzeResearchImpact(fixture).improvements[0].followupFieldId, "satisfaction");
  assert.deepEqual(analyzeResearchImpact({ ...fixture, user_requested_number_of_questions: 2 }).improvements, []);
  assert.deepEqual(analyzeResearchImpact(fixture, 1, "Create a two-question survey.").improvements, []);
  const existing = { spec_id: "comment", question_type: "text_area", intent: "Explain the rating", options_hint: [] };
  const commented = { ...fixture, pages: [{
    ...fixture.pages[0], section_brief: { question_count: 3 }, question_specs: [service, satisfaction, existing],
  }] };
  assert.deepEqual(analyzeResearchImpact(commented).improvements, []);
});

test("flags identical planned questions for review while leaving separate units alone", () => {
  const duplicate = { ...service, spec_id: "quality-second" };
  const repeated = { ...plan, pages: [{ ...plan.pages[0], question_specs: [service, duplicate] }] };
  assert.equal(analyzeResearchImpact(repeated).possibleDuplicates.length, 1);
  const entity = { ...repeated, pages: [{ ...repeated.pages[0], entity_level: "person" }] };
  assert.deepEqual(analyzeResearchImpact(entity).possibleDuplicates, []);
});

test("omits generic outputs and blocks previews when input identity or eligibility is uncertain", () => {
  const generic = { ...plan, pages: [{ ...plan.pages[0], question_specs: [service] }] };
  assert.deepEqual(analyzeResearchImpact(generic).reports, []);
  const routed = { ...plan, rule_planning: { rule_opportunities: [{ target_questions: ["satisfaction"] }] } };
  assert.match(String(analyzeResearchImpact(routed).insights[0].prerequisite?.en), /receives both questions/);
  assert.deepEqual(analyzeResearchImpact(routed).reports, []);
  const ambiguous = { ...plan, pages: [plan.pages[0], {
    ...plan.pages[0], id: "legacy", legacy_specs_inferred: true, question_specs: [service],
  }] };
  assert.deepEqual(analyzeResearchImpact(ambiguous).insights, []);
});

test("excludes indicator previews without a defined calculation and caps eligible previews", () => {
  const entries = Array.from({ length: 5 }, (_, index) => ({
    label: `Quality outcome ${index}`, status: "inputs_present", ids: ["quality"], calculation: `Share selecting quality level ${index}`,
  }));
  const incomplete = { ...entries[0], label: "Undefined indicator", calculation: undefined };
  const duplicate = { ...entries[0], label: "Duplicate calculation" };
  const result = analyzeResearchImpact({ ...plan, indicator_coverage: [{ items: [incomplete, entries[0], duplicate, ...entries.slice(1)] }] } as Plan);
  assert.equal(result.reports.length, 3);
  assert.ok(result.reports.every(item => item.label !== incomplete.label && item.label !== duplicate.label));
});

test("ranks census-like operational, digital and protection opportunities above rent comparisons", () => {
  const census = {
    title: { ar: "التعداد العام", en: "General census" },
    language: "ar",
    pages: [
      { id: "building", entity_level: "building", question_specs: [
        { spec_id: "gis", question_type: "text_field", intent: { ar: "كود المبنى من GIS", en: "Building Code from GIS" } },
        { spec_id: "building-type", question_type: "radio", intent: { ar: "نوع المبنى", en: "Building Type" } },
      ] },
      { id: "dwelling", entity_level: "dwelling", question_specs: [
        { spec_id: "unit-type", question_type: "radio", intent: { ar: "نوع الوحدة السكنية", en: "Type of housing unit" } },
        { spec_id: "rent", question_type: "number", intent: { ar: "الإيجار الشهري", en: "Monthly rent" } },
        { spec_id: "rooms", question_type: "radio", intent: { ar: "مكونات الوحدة السكنية", en: "Components of the housing unit" } },
      ] },
      { id: "digital", entity_level: "household", question_specs: [
        { spec_id: "internet", question_type: "radio", intent: { ar: "هل يتوفر اشتراك انترنت في المنزل؟", en: "Is there an internet subscription at home?" } },
        { spec_id: "ai-use", question_type: "radio", intent: { ar: "هل تستخدم تطبيقات تعتمد على الذكاء الاصطناعي", en: "Do you use artificial intelligence applications" } },
        { spec_id: "ai-reasons", question_type: "checkbox_list", intent: { ar: "ما هي الأسباب لعدم استخدام تطبيقات الذكاء الاصطناعي", en: "What are the reasons for not using artificial intelligence applications?" } },
        { spec_id: "ai-training", question_type: "checkbox_list", intent: { ar: "هل تلقيت تدريباً على استخدام الذكاء الاصطناعي", en: "Have you received training on using artificial intelligence?" } },
      ] },
    ],
    census_baseline: { prompt_requirements: [
      { id: "gis-prefill", status: "runtime_limitation", label_ar: { ar: "التعبئة من بيانات الحصر وخرائط GIS" },
        label_en: { en: "Listing and GIS prefill" }, note: "التعبئة التلقائية غير متاحة حالياً.",
        fields: ["gis", "building-type"] },
      { id: "dwelling-details", status: "planned_field", note: "غرف الأسرة وغرف العمالة", fields: ["rooms"] },
    ] },
  } as unknown as Plan;
  const prompt = "تعداد مع تعبئة تلقائية من الحصر وGIS ومتوسط عدد الغرف وغرف العمالة والإنترنت والذكاء الاصطناعي";
  const result = analyzeResearchImpact(census, 1, prompt);
  assert.equal(result.opportunities[0].id, "opportunity:operational-prefill");
  assert.equal(result.opportunities[0].action?.kind, "review_requirement");
  assert.ok(result.opportunities[0].evidence?.fields?.length);
  assert.ok(result.pillars.knowledge.some(item => item.id === "opportunity:knowledge-digital-barriers"));
  const digital = result.pillars.knowledge.find(item => item.id === "opportunity:knowledge-digital-barriers")!;
  assert.equal(digital.status, "available");
  assert.equal(digital.action?.kind, "review_fields");
  assert.ok(result.pillars.strategic.some(item => item.id === "opportunity:protection-room-definition"));
  assert.ok(result.opportunities.every(item => !/rent|إيجار/i.test(String(item.label?.en ?? item.label))));
  assert.ok(result.opportunities.every(item => item.benefit && item.action));
  assert.ok(result.opportunities.length <= 3);
});

test("separates educational attainment from current school attendance", () => {
  const employment = { spec_id: "employment", question_type: "radio", intent: "Employment status", entity_level: "person" };
  const attainment = { spec_id: "attainment", question_type: "radio", intent: "Highest level of education completed", entity_level: "person" };
  const enrollment = { spec_id: "enrollment", question_type: "radio", intent: "Currently attending school / enrolment status", entity_level: "person" };
  const withAttainment = {
    pages: [{ id: "people", entity_level: "person", question_specs: [attainment, employment] }],
  } as unknown as Plan;
  const withEnrollment = {
    pages: [{ id: "people", entity_level: "person", question_specs: [enrollment, employment] }],
  } as unknown as Plan;
  const attainmentHit = analyzeResearchImpact(withAttainment).insights[0];
  const enrollmentHit = analyzeResearchImpact(withEnrollment).insights[0];
  assert.match(String(attainmentHit.label?.en ?? attainmentHit.label), /completed-education|completed education/i);
  assert.match(String(attainmentHit.benefit?.en ?? attainmentHit.benefit), /completed education/i);
  assert.doesNotMatch(String(attainmentHit.label?.en ?? attainmentHit.label), /attendance|enrol/i);
  assert.match(String(enrollmentHit.label?.en ?? enrollmentHit.label), /attendance|school/i);
  assert.equal(attainmentHit.action?.kind, "review_fields");
  assert.equal(attainmentHit.status, "available");
});

test("marks compatible comparisons available and incompatible units unsupported", () => {
  const age = { spec_id: "age", question_type: "radio", intent: "Age group", entity_level: "person" };
  const internet = { spec_id: "internet", question_type: "radio", intent: "Internet use", entity_level: "person" };
  const householdInternet = { ...internet, entity_level: "household" };
  const compatible = {
    pages: [{ id: "digital", section_brief: { audience: "All persons" }, question_specs: [age, internet] }],
  } as unknown as Plan;
  const incompatible = {
    pages: [{ id: "mixed", section_brief: { audience: "All" }, question_specs: [age, householdInternet] }],
  } as unknown as Plan;
  assert.equal(analyzeResearchImpact(compatible).insights[0].status, "available");
  assert.equal(analyzeResearchImpact(compatible).insights[0].prerequisite, undefined);
  assert.equal(analyzeResearchImpact(incompatible).insights.length, 0);
});
