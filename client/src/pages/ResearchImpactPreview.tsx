import { ResearchImpact } from "@/components/ResearchImpact";
import type { SurveyPlanResponse } from "@shared/routes";

type Plan = NonNullable<SurveyPlanResponse["plan"]>;

const simplePlan = {
  title: "Customer satisfaction",
  language: "en",
  version: 1,
  estimated_question_count: 5,
  pages: [{
    id: "feedback",
    title: "Service feedback",
    section_brief: { summary: "Measure service satisfaction", question_count: 5, audience: "All customers" },
    question_specs: [
      { spec_id: "service", question_type: "radio", intent: "Service quality", options_hint: ["Good", "Poor"] },
      { spec_id: "time", question_type: "scale", intent: "Response time" },
      { spec_id: "staff", question_type: "scale", intent: "Staff professionalism" },
      { spec_id: "overall", question_type: "scale", intent: "Overall satisfaction" },
      { spec_id: "suggestion", question_type: "text_area", intent: "Suggestions for improvement" },
    ],
  }],
} as unknown as Plan;

const complexPlan = {
  title: { ar: "التعداد العام", en: "General census" },
  language: "ar",
  version: 1,
  pages: [
    { id: "building", entity_level: "building", title: { ar: "المبنى" }, question_specs: [
      { spec_id: "gis", question_type: "text_field", intent: { ar: "كود المبنى من GIS", en: "Building Code from GIS" } },
      { spec_id: "building-type", question_type: "radio", intent: { ar: "نوع المبنى", en: "Building Type" } },
    ] },
    { id: "dwelling", entity_level: "dwelling", title: { ar: "المسكن" }, question_specs: [
      { spec_id: "unit-type", question_type: "radio", intent: { ar: "نوع الوحدة السكنية", en: "Type of housing unit" } },
      { spec_id: "rent", question_type: "number", intent: { ar: "الإيجار الشهري", en: "Monthly rent" } },
      { spec_id: "rooms", question_type: "radio", intent: { ar: "مكونات الوحدة السكنية", en: "Components of the housing unit" } },
      { spec_id: "workers", question_type: "number", intent: { ar: "عدد العمالة المنزلية", en: "Number of domestic workers" } },
    ] },
    { id: "people", entity_level: "person", title: { ar: "الأفراد" }, question_specs: [
      { spec_id: "age", question_type: "radio", intent: { ar: "الفئة العمرية", en: "Age group" } },
      { spec_id: "enrollment", question_type: "radio", intent: { ar: "حالة الالتحاق بالتعليم", en: "School enrollment status" } },
      { spec_id: "employment", question_type: "radio", intent: { ar: "الحالة العملية", en: "Employment status" } },
    ] },
    { id: "digital", entity_level: "household", title: { ar: "المجتمع الرقمي" }, question_specs: [
      { spec_id: "internet", question_type: "radio", intent: { ar: "هل يتوفر اشتراك انترنت في المنزل؟", en: "Is there an internet subscription at home?" } },
      { spec_id: "ai-use", question_type: "radio", intent: { ar: "هل تستخدم تطبيقات تعتمد على الذكاء الاصطناعي", en: "Do you use artificial intelligence applications" } },
      { spec_id: "ai-reasons", question_type: "checkbox_list", intent: { ar: "ما هي الأسباب لعدم استخدام تطبيقات الذكاء الاصطناعي", en: "What are the reasons for not using artificial intelligence applications?" } },
      { spec_id: "ai-training", question_type: "checkbox_list", intent: { ar: "هل تلقيت تدريباً على استخدام الذكاء الاصطناعي", en: "Have you received training on using artificial intelligence?" } },
    ] },
  ],
  census_baseline: { prompt_requirements: [
    { id: "gis-prefill", status: "planned_field", label_ar: { ar: "التعبئة من بيانات الحصر وخرائط GIS" },
      label_en: { en: "Listing and GIS prefill" }, fields: ["gis", "building-type"] },
    { id: "dwelling-details", status: "planned_field", note: "غرف الأسرة وغرف العمالة", fields: ["rooms"] },
  ] },
} as unknown as Plan;

export default function ResearchImpactPreview() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <section className="space-y-3">
        <h1 className="text-xl font-semibold">Simple survey</h1>
        <ResearchImpact plan={simplePlan} version={1} language="en" dirty={false}
          prompt="Customer feedback survey about overall satisfaction with the service."
          onNavigate={action => console.info("simple navigate", action)}
          onCoverage={() => console.info("simple coverage")} />
      </section>
      <section className="space-y-3" dir="rtl">
        <h1 className="text-xl font-semibold">Complex survey</h1>
        <ResearchImpact plan={complexPlan} version={1} language="ar" dirty={false}
          prompt="تعداد مع تعبئة تلقائية من الحصر وGIS ومتوسط عدد الغرف وغرف العمالة والإنترنت والذكاء الاصطناعي والتخطيط الجغرافي"
          onNavigate={action => console.info("complex navigate", action)}
          onCoverage={() => console.info("complex coverage")} />
      </section>
    </div>
  );
}
