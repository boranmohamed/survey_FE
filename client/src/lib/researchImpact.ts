import type { PlanPage, SurveyPlanResponse } from "@shared/routes";
import { getText } from "./bilingual";

type Label = Parameters<typeof getText>[0];
type Language = "en" | "ar";
type Plan = NonNullable<SurveyPlanResponse["plan"]>;
type Field = {
  id: string;
  section: string;
  label: Label;
  level?: string;
  audience: Label;
  conditional: boolean;
  visibilityScope?: string;
  type: string;
  source?: { sheet?: string; rows?: number[] };
  options: string[];
};
type Indicator = {
  label: Label;
  localized_label?: Label;
  status?: string;
  fields?: { id: string }[];
  ids?: string[];
  restore_id?: string | null;
  restore_preview?: { section_id: string; label: Label };
  population?: string;
  routing_status?: string | null;
  cause_id?: string | null;
  calculation?: Label;
  note?: string;
};
type PromptRequirement = {
  id?: string;
  status?: string;
  label?: Label;
  label_ar?: Label;
  label_en?: Label;
  ar?: Label;
  en?: Label;
  note?: string;
  fields?: string[];
  field_ids?: string[];
};
export type ImpactDimension = "knowledge" | "operational" | "strategic" | "integration" | "protection";
export type ImpactPillar = "knowledge" | "operational" | "strategic";
export type ImpactVisual =
  | "pair" | "merge" | "map" | "synthesis" | "protection"
  | "comparison" | "matrix" | "indicator" | "profile" | "breakdown" | "pyramid";
export type ImpactAction = {
  kind: "review_fields" | "review_decision" | "review_requirement" | "review_structure" | "restore" | "add_followup";
  label: Label;
  fieldIds?: string[];
  sectionId?: string;
  requirementId?: string;
  decisionId?: string;
};

export type ImpactEvidence = {
  fields?: Field[];
  rationale?: Label;
  eligibility?: Label;
  validation?: Label;
};

export type ImpactItem = {
  id: string;
  label: Label;
  fields: Field[];
  groupingFields?: Field[];
  status: "available" | "review" | "missing" | "unsupported";
  kind: "indicator" | "themes" | "comparison" | "opportunity";
  benefit?: Label;
  preview?: ImpactVisual;
  visual?: ImpactVisual;
  dimension?: ImpactDimension;
  pillar?: ImpactPillar;
  nodes?: Label[];
  outcome?: Label;
  gains?: Label[];
  score?: number;
  effort?: Label;
  prerequisite?: Label;
  section?: string;
  followupFieldId?: string;
  restoration?: { section_id: string; label: Label };
  calculation?: Label;
  note?: string;
  population?: string;
  action?: ImpactAction;
  evidence?: ImpactEvidence;
  proposedAction?: Label;
  missingPrerequisites?: Label[];
  additionalQuestions?: "none" | "needed" | "unknown";
};

const both = (value: Label) => [getText(value, "en"), getText(value, "ar")].join(" ");
const normalized = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9\u0621-\u064a\u0660-\u0669]+/g, " ").trim();
const labelOf = (value: Label | undefined, fallback: Label = "") =>
  (value && (getText(value, "en") || getText(value, "ar"))) ? value : fallback;
const measureTypes = new Set(["radio", "dropdown", "checkbox", "checkbox_list", "scale", "number", "yes_no", "nps", "rating", "boolean", "numeric"]);
const numericTypes = new Set(["number", "numeric"]);
const textTypes = new Set(["text_field", "text_area", "textarea"]);
const privateField = /\b(?:identifier|address|e-?mail|passport|phone|name|national id)\b|اسم|هاتف|عنوان|هوية|جواز/i;
const feedback = /\b(?:suggestions?|feedback|challenges?|comments?|reasons?|explain|followup)\b|اقتراحات|تحديات|ملاحظات|أسباب/i;

const matchOne = (fields: Field[], pattern: RegExp) => {
  const hits = fields.filter(field => pattern.test(both(field.label)));
  return hits.length === 1 ? hits[0] : undefined;
};
const matchAll = (fields: Field[], pattern: RegExp) => fields.filter(field => pattern.test(both(field.label)));

const pillarFor = (dimension: ImpactDimension): ImpactPillar =>
  dimension === "operational" ? "operational"
    : dimension === "knowledge" ? "knowledge"
      : "strategic";

const scoreOpportunity = (item: ImpactItem, bonus = 0) => {
  const statusScore = { available: 24, review: 16, missing: 6, unsupported: 14 }[item.status];
  const dimensionScore = {
    operational: 30, protection: 26, integration: 22, strategic: 18, knowledge: 14,
  }[item.dimension ?? "knowledge"];
  const novelty = item.kind === "comparison" && /rent|إيجار/i.test(both(item.label)) ? -10 : 0;
  const nodes = item.nodes?.length ?? item.fields.length;
  const synthesis = nodes >= 3 ? 8 : nodes === 2 ? 3 : 0;
  return statusScore + dimensionScore + novelty + synthesis + bonus;
};

type Topic = readonly [
  RegExp, RegExp, string, string, string, string, ImpactVisual, boolean?, boolean?,
];
const topics: Topic[] = [
  [/\bservice quality\b|جودة الخدمة/i, /\boverall (?:service )?satisfaction\b|الرضا العام/i,
    "Where does overall satisfaction diverge from perceived service quality?", "أين يختلف الرضا العام عن تقييم جودة الخدمة؟",
    "Spot groups whose overall experience merits a closer look even when they rate service quality well.", "حدّد الفئات التي تستحق تجربتها العامة متابعة رغم تقييمها الجيد لجودة الخدمة.", "matrix"],
  [/\bresponse time\b|سرعة الاستجابة|وقت الاستجابة/i, /\boverall (?:service )?satisfaction\b|الرضا العام/i,
    "Does satisfaction vary with response time?", "هل يختلف الرضا باختلاف وقت الاستجابة؟",
    "Find out whether slow responses are a useful starting point for investigating low satisfaction.", "تحقّق مما إذا كان بطء الاستجابة نقطة بداية لفهم انخفاض الرضا.", "comparison"],
  [/\bwork.life balance\b|التوازن بين العمل والحياة/i, /\bjob satisfaction\b|الرضا الوظيفي/i,
    "Is low job satisfaction concentrated among employees reporting poor work–life balance?", "هل يتركّز انخفاض الرضا الوظيفي لدى من يواجهون صعوبة في التوازن بين العمل والحياة؟",
    "Decide whether to look more closely at scheduling and workload in follow-up research.", "حدّد ما إذا كانت جداول العمل وأعباؤه تستحق دراسة أعمق.", "comparison"],
  // Attainment (completed education) — not current attendance/enrollment.
  [/\b(?:educational attainment|highest (?:level of )?education|education level|completed education)\b|المستوى التعليمي|المؤهل العلمي|أعلى مؤهل/i,
    /\b(?:employment status|labou?r force status)\b|الحالة العملية|الحالة في قوة العمل/i,
    "Which completed-education groups have lower employment participation?", "في أي فئات المؤهل المكتمل تنخفض المشاركة في العمل؟",
    "Use completed education—not current school attendance—to compare labour-force participation.", "استخدم المؤهل المكتمل—وليس الالتحاق الحالي—لمقارنة المشاركة في قوة العمل.", "matrix"],
  // Current attendance/enrollment is a different construct from attainment.
  [/\b(?:school enrollment|enrolment status|currently attending|attendance status)\b|حالة الالتحاق بالتعليم|الالتحاق الحالي|ملتحق حالياً/i,
    /\b(?:employment status|labou?r force status)\b|الحالة العملية|الحالة في قوة العمل/i,
    "How does current school attendance relate to labour-force status?", "كيف يرتبط الالتحاق الحالي بالتعليم بالحالة في قوة العمل؟",
    "Separate people still in education from those already in the labour force.", "ميّز من لا يزالون في التعليم عمن دخلوا قوة العمل.", "matrix"],
  [/\bhousehold size\b|حجم الأسرة|عدد أفراد الأسرة/i, /\b(?:number of rooms|room count|family bedrooms|غرف الأسرة|عدد الغرف)\b/i,
    "Which households have the least space per person?", "أي الأسر لديها أقل عدد من الغرف للفرد؟",
    "Identify where to investigate crowding by comparing household size with room counts.", "حدّد أين يستحق الازدحام السكني الدراسة بمقارنة حجم الأسرة بعدد الغرف.", "indicator", true],
  [/\b(?:age group|age category|age in completed years|age in years)\b|الفئة العمرية|العمر بالسنوات/i,
    /\b(?:internet use|technology use|internet subscription)\b|استخدام الإنترنت|استخدام التقنية|اشتراك انترنت|اشتراك إنترنت/i,
    "Which age groups report lower use of digital technology?", "أي الفئات العمرية أقل استخداماً للتقنيات الرقمية؟",
    "Identify groups for which offline access or digital support may merit further study.", "حدّد الفئات التي قد تحتاج إلى بحث جدوى القنوات غير الرقمية أو الدعم التقني.", "comparison"],
  [/\b(?:type of housing unit|dwelling type|housing type)\b|نوع (?:الوحدة السكنية|المسكن)/i, /\bmonthly rent\b|الإيجار الشهري/i,
    "How does monthly rent vary by dwelling type?", "كيف يختلف الإيجار الشهري باختلاف نوع المسكن؟",
    "Identify dwelling types where rent variation among renters merits closer study.", "حدّد أنواع المساكن التي يستحق تفاوت الإيجار فيها بين المستأجرين دراسة أعمق.", "comparison", false, true],
];

/** Resolve link feasibility from plan structure when enough information exists. */
function linkFeasibility(a: Field, b: Field, reviewStages: boolean | undefined): {
  status: ImpactItem["status"];
  prerequisite?: Label;
  eligibility?: Label;
} {
  const sameLevel = !a.level || !b.level || a.level === b.level;
  const sameAudience = normalized(both(a.audience)) === normalized(both(b.audience));
  const sameSection = a.section === b.section;
  const gated = a.conditional || b.conditional;
  const shareConfiguredScope = Boolean(a.visibilityScope && a.visibilityScope === b.visibilityScope);
  if (!sameLevel) {
    return {
      status: "unsupported",
      prerequisite: {
        en: "These answers belong to different units of analysis and cannot be compared directly.",
        ar: "تنتمي هذه الإجابات إلى وحدات تحليل مختلفة ولا يمكن مقارنتها مباشرة.",
      },
      eligibility: {
        en: `Units differ (${a.level ?? "unspecified"} vs ${b.level ?? "unspecified"}).`,
        ar: `وحدات التحليل مختلفة (${a.level ?? "غير محددة"} مقابل ${b.level ?? "غير محددة"}).`,
      },
    };
  }
  if ((!gated || shareConfiguredScope) && sameAudience && sameSection && !reviewStages) {
    return {
      status: "available",
      eligibility: shareConfiguredScope ? {
        en: "The two inputs share the same condition in the plan.",
        ar: "يخضع المدخلان للشرط المخطط نفسه.",
      } : {
        en: "Same section, same eligible group, and no show/hide rules block the link.",
        ar: "القسم نفسه والفئة المؤهلة نفسها، ولا توجد قواعد ظهور تمنع الربط.",
      },
    };
  }
  if (gated) {
    return {
      status: "review",
      prerequisite: {
        en: "Confirm who receives both questions and whether their answers can be linked.",
        ar: "تحقّق ممن يتلقى السؤالين وإمكانية ربط إجاباتهما.",
      },
      eligibility: {
        en: "At least one question is gated by show/hide logic.",
        ar: "سؤال واحد على الأقل يخضع لمنطق إظهار أو إخفاء.",
      },
    };
  }
  return {
    status: "review",
    prerequisite: {
      en: "Confirm that both answers refer to the same people or units and can be linked.",
      ar: "تحقّق من أن الإجابتين تخصّان الأشخاص أو الوحدات نفسها ويمكن ربطهما.",
    },
    eligibility: sameAudience
      ? { en: "Eligible groups match; confirm the unit of analysis before linking.", ar: "الفئات المؤهلة متوافقة؛ أكّد وحدة التحليل قبل الربط." }
      : { en: "Eligible groups differ between the two answers.", ar: "تختلف الفئات المؤهلة بين الإجابتين." },
  };
}

function fieldAction(fields: Field[], kind: ImpactAction["kind"] = "review_fields"): ImpactAction {
  return {
    kind,
    label: {
      en: fields.length > 1 ? "Open related variables" : "Open related variable",
      ar: fields.length > 1 ? "افتح المتغيرات ذات الصلة" : "افتح المتغير ذا الصلة",
    },
    fieldIds: fields.map(field => field.id),
    sectionId: fields[0]?.section,
  };
}

function censusResearchOpportunities(fields: Map<string, Field>): ImpactItem[] {
  const proposals = [
    {
      id: "ajman-census:dwelling-tenure",
      fieldIds: ["census-27", "census-38", "census-36"],
      level: "dwelling", kind: "comparison", visual: "comparison",
      label: { en: "Compare dwelling type and tenure for occupied units", ar: "قارن نوع المسكن وحيازته بين الوحدات المشغولة" },
      benefit: { en: "See how ownership and rental arrangements vary by dwelling type in the census tables.",
        ar: "اعرض كيف تختلف أنماط التملك والإيجار حسب نوع المسكن في جداول التعداد." },
      prerequisite: { en: "Limit the table to units occupied by households with valid answers for both fields. Count each unit once.",
        ar: "اقتصر على الوحدات المشغولة بأسر ولها إجابة صالحة في الحقلين، واحتسب كل وحدة مرة واحدة." },
    },
    {
      id: "ajman-census:feedback-themes",
      fieldIds: ["satisfaction-29"],
      level: "household", kind: "themes",
      label: { en: "Group household feedback into recurring themes", ar: "صنّف ملاحظات الأسر لاستخراج الموضوعات المتكررة" },
      benefit: { en: "Turn open comments into a shortlist of recurring issues to discuss in the census debrief.",
        ar: "حوّل الملاحظات المفتوحة إلى قائمة موجزة بالمشكلات المتكررة لمناقشتها في جلسات الإحاطة بعد التعداد." },
      prerequisite: { en: "Use submitted satisfaction comments. Remove identifying details before quoting and report how many responses were coded.",
        ar: "استخدم الملاحظات الواردة في استبيان الرضا. احذف التفاصيل التي تكشف الهوية قبل الاقتباس واذكر عدد الإجابات المصنّفة." },
    },
    {
      id: "ajman-census:disability-card",
      fieldIds: ["census-111", "census-114"],
      level: "person", kind: "indicator", visual: "indicator",
      label: { en: "Check disability-card coverage among people reporting a disability",
        ar: "تحقّق من نسبة حاملي بطاقة الإعاقة بين من أفادوا بوجود إعاقة" },
      benefit: { en: "Use reported card coverage to inform service planning while tracking disability and card status separately.",
        ar: "استخدم نسبة حاملي البطاقة لدعم تخطيط الخدمات، مع إبقاء الإفادة بوجود إعاقة وحيازة البطاقة مؤشرين منفصلين." },
      prerequisite: { en: "Use people who reported a disability and answered the card question. Report missing card answers separately and protect small groups.",
        ar: "احسب النسبة بين من أفادوا بوجود إعاقة وأجابوا عن سؤال البطاقة. أظهر الإجابات الناقصة على حدة واحمِ خصوصية المجموعات الصغيرة." },
    },
  ] as const;

  return proposals.flatMap(({ fieldIds, level, ...proposal }): ImpactItem[] => {
    const inputs = fieldIds.flatMap(id => fields.get(id) ?? []);
    const matchesQuestion = (field: Field) => field.level === level && (proposal.kind === "themes"
      ? textTypes.has(field.type)
      : measureTypes.has(field.type) && field.options.length >= 2);
    if (inputs.length !== fieldIds.length || !inputs.every(matchesQuestion)) return [];
    return [{ ...proposal, status: "review", fields: inputs, action: fieldAction(inputs) }];
  });
}

function requirementLabel(requirement: PromptRequirement): Label {
  return labelOf(requirement.label_ar ?? requirement.ar ?? requirement.label,
    labelOf(requirement.label_en ?? requirement.en, requirement.id ?? "requirement"));
}

function collectOpportunities(plan: Plan, prompt: string, fieldList: Field[], eligible: Field[],
  fields: Map<string, Field>, indicatorSets: Set<string>, scope: string) {
  const opportunities: ImpactItem[] = [];
  const push = (item: Omit<ImpactItem, "kind"> & { kind?: ImpactItem["kind"] }) => {
    if (opportunities.some(existing => existing.id === item.id)) return;
    const bonus = item.score ?? 0;
    const prepared: ImpactItem = {
      ...item,
      kind: item.kind === "comparison" ? "comparison" : "opportunity",
      pillar: item.pillar ?? pillarFor(item.dimension ?? "knowledge"),
      visual: item.visual ?? item.preview,
    };
    opportunities.push({ ...prepared, score: scoreOpportunity(prepared, bonus) });
  };

  const metadata = plan as Plan & {
    census_baseline?: { prompt_requirements?: PromptRequirement[] };
    open_decisions?: { id?: string; label?: Label; question?: Label; note?: string }[];
    structure_template?: { capabilities?: Record<string, unknown>; limitations?: Record<string, unknown> };
  };
  const requirements = metadata.census_baseline?.prompt_requirements ?? [];
  const resolveIds = (ids: string[] = []) => ids.flatMap(id => fields.get(id) ?? []);

  // Operational: reuse listing/GIS instead of re-collecting.
  const gisPrefill = requirements.find(item => item.id === "gis-prefill")
    ?? requirements.find(item => /gis|prefill|تعبئة|الحصر/i.test(both(requirementLabel(item)) + (item.note ?? "")));
  const gisFields = resolveIds(gisPrefill?.fields ?? gisPrefill?.field_ids)
    .concat(matchAll(fieldList, /\bgis\b|كود المبنى من GIS|building code from gis/i));
  const promptWantsPrefill = /GIS|تعبئة تلقائية|بيانات الحصر|listing and GIS|pre-?fill/i.test(scope);
  if ((gisPrefill || (promptWantsPrefill && gisFields.length >= 2)) && gisFields.length) {
    const unique = Array.from(new Map(gisFields.map(field => [field.id, field])).values());
    const status = gisPrefill?.status === "runtime_limitation" ? "unsupported" : "review";
    push({
      id: "opportunity:operational-prefill",
      label: { en: "Reduce duplicate data entry", ar: "قلّل إعادة إدخال البيانات" },
      benefit: { en: "A records connection could prefill fields already collected during listing.", ar: "يمكن لربط السجلات تعبئة الحقول التي جُمعت أثناء الحصر." },
      outcome: { en: "Pre-filled questionnaire", ar: "استمارة معبأة مسبقاً" },
      nodes: [
        { en: "Previous listing data", ar: "بيانات الحصر السابقة" },
        { en: "GIS location data", ar: "نظام GIS" },
      ],
      gains: [
        { en: "Shorter interviews", ar: "مقابلات أقصر" },
        { en: "Less manual entry", ar: "إدخال يدوي أقل" },
        { en: "Fewer entry errors", ar: "تقليل أخطاء الإدخال" },
      ],
      effort: { en: "No new questions · needs data-source link", ar: "بلا أسئلة جديدة · يحتاج ربط مصدر البيانات" },
      fields: unique.slice(0, 6),
      status,
      dimension: "operational",
      visual: "merge",
      prerequisite: {
        en: "Confirm source access, matching keys and whether enumerators can correct imported values.",
        ar: "أكّد الوصول إلى المصدر ومفاتيح الربط وإمكانية تصحيح الباحث للقيم المستوردة.",
      },
      note: gisPrefill?.note,
      score: 36,
      action: {
        kind: "review_requirement",
        label: { en: "Review prefill requirement", ar: "راجع متطلب التعبئة التلقائية" },
        requirementId: gisPrefill?.id ?? "gis-prefill",
        fieldIds: unique.map(field => field.id),
        sectionId: unique[0]?.section,
      },
      evidence: {
        fields: unique.slice(0, 6),
        rationale: {
          en: "The brief requests listing/GIS reuse; these planned fields can carry the prefilled values.",
          ar: "يطلب الموجز إعادة استخدام الحصر وGIS؛ ويمكن لهذه الحقول المخططة حمل القيم المعبأة مسبقاً.",
        },
        eligibility: { en: "Runtime support still needs confirmation before field use.", ar: "ما زال دعم التشغيل يحتاج تأكيداً قبل الاستخدام الميداني." },
        validation: gisPrefill?.note
          ? { en: gisPrefill.note, ar: gisPrefill.note }
          : undefined,
      },
    });
  }

  // Knowledge: digital inclusion barriers from planned digital fields.
  const internet = matchOne(eligible, /\binternet subscription\b|اشتراك انترنت|اشتراك إنترنت|توفر الإنترنت|يتوفر اشتراك/i);
  const aiUse = eligible.find(field =>
    /(?:use|تستخدم).{0,80}(?:artificial intelligence|الذكاء الاصطناعي)|(?:artificial intelligence|الذكاء الاصطناعي).{0,40}(?:applications|تطبيقات)/i.test(both(field.label))
    && !/reason|أسباب|training|تدريب/i.test(both(field.label)));
  const aiReasons = matchOne(eligible, /reasons?.{0,40}(?:artificial intelligence|ai|الذكاء)|أسباب.{0,40}(?:الذكاء الاصطناعي|عدم استخدام)/i);
  const aiTraining = matchOne(eligible, /training.{0,40}(?:artificial intelligence|ai|الذكاء)|تدريبا?.{0,40}الذكاء الاصطناعي/i);
  const digitalInputs = [internet, aiUse, aiReasons, aiTraining].filter((field): field is Field => Boolean(field));
  if (aiUse && aiReasons && digitalInputs.length >= 3) {
    const sameHousehold = digitalInputs.every(field => field.level === "household");
    const compatible = digitalInputs.every(field =>
      linkFeasibility(digitalInputs[0], field, plan.review_stages).status === "available");
    const status = compatible ? "available" : "review";
    push({
      id: "opportunity:knowledge-digital-barriers",
      label: { en: "Understand why households skip AI", ar: "افهم أسباب عدم استخدام الذكاء الاصطناعي" },
      benefit: { en: "Use reported barriers to guide digital support.", ar: "وجّه الدعم الرقمي بحسب العوائق التي تذكرها الأسر." },
      outcome: { en: "Understanding digital adoption barriers", ar: "فهم عوائق التبني الرقمي" },
      nodes: [
        { en: "AI use", ar: "استخدام الذكاء الاصطناعي" },
        { en: "Non-use reasons", ar: "أسباب عدم الاستخدام" },
        internet ? { en: "Internet access", ar: "توفر الإنترنت" } : { en: "Training", ar: "التدريب" },
      ],
      gains: [{ en: "Support awareness and training design", ar: "دعم تصميم برامج التوعية والتدريب" }],
      fields: digitalInputs,
      status,
      dimension: "knowledge",
      visual: "synthesis",
      prerequisite: status === "review" ? {
        en: "Confirm the eligible households and whether answers can be linked for the same household.",
        ar: "يتطلب التأكد من توافق الفئات المستهدفة وقواعد ظهور الأسئلة وإمكانية ربط الإجابات لنفس الأسرة.",
      } : undefined,
      score: 14,
      action: fieldAction(digitalInputs),
      evidence: {
        fields: digitalInputs,
        rationale: {
          en: "Internet access, AI use, non-use reasons and training answers can be read together for the same household.",
          ar: "يمكن قراءة إجابات توفر الإنترنت واستخدام الذكاء الاصطناعي وأسباب عدم الاستخدام والتدريب معاً لنفس الأسرة.",
        },
        eligibility: sameHousehold
          ? { en: "Planned at one unit of analysis.", ar: "مخططة على وحدة تحليل واحدة." }
          : { en: "Unit of analysis differs across digital fields.", ar: "تختلف وحدة التحليل بين حقول المجتمع الرقمي." },
      },
    });
  }

  // Integration/strategic: geographic planning from GIS + school-age signals.
  const age = matchOne(eligible.filter(field => field.level === "person"),
    /\bage in (?:completed )?years\b|\bage group\b|العمر بالسنوات|الفئة العمرية/i)
    ?? matchOne(eligible, /\bage\b|العمر|الفئة العمرية/i);
  const enrollment = matchOne(eligible, /enrollment|enrolment|الالتحاق بالتعليم|حالة الالتحاق/i);
  const gisAnchor = matchOne(fieldList, /\bgis\b|كود المبنى من GIS|building code from gis|location description|وصف موقع/i)
    ?? gisFields[0];
  const planTitle = both((plan as Plan & { title?: Label }).title);
  if (gisAnchor && (age || enrollment) && /تعداد|census|جغرافي|GIS|مناطق|service/i.test(scope + planTitle)) {
    const inputs = [gisAnchor, age, enrollment].filter((field): field is Field => Boolean(field));
    const usesEnrollment = Boolean(enrollment);
    push({
      id: "opportunity:integration-geo-education",
      label: { en: "Plan services by area", ar: "خطّط للخدمات حسب المنطقة" },
      benefit: usesEnrollment
        ? { en: "Map where school-age and currently enrolled populations concentrate.", ar: "ارسم أين تتركّز فئات سن التعليم والملتحقون حالياً." }
        : { en: "Map where school-age populations concentrate using linked location and age.", ar: "ارسم أين تتركّز فئات سن التعليم بربط الموقع والعمر." },
      outcome: { en: "Geographic distribution of school-age groups", ar: "التوزيع الجغرافي للفئات في سن التعليم" },
      nodes: inputs.map(field => field.label),
      gains: [
        { en: "School-age geographic distribution", ar: "التوزيع الجغرافي للفئات في سن التعليم" },
        { en: "Housing density and conditions", ar: "توزيع الكثافة والظروف السكنية" },
      ],
      fields: inputs,
      status: "review",
      dimension: "integration",
      visual: "map",
      prerequisite: {
        en: "Illustrative geographic output only. Verify geographic linkage and disclosure protection before use.",
        ar: "تصور لمخرج جغرافي محتمل، وليس خريطة فعلية أو نتائج للتعداد. يلزم التحقق من الربط الجغرافي وحماية الإفصاح.",
      },
      score: 8,
      action: fieldAction(inputs),
      evidence: {
        fields: inputs,
        rationale: {
          en: usesEnrollment
            ? "Uses age and current enrollment—not completed attainment—to describe school-age geography."
            : "Uses age with location. Add enrollment if you need current school attendance, not attainment.",
          ar: usesEnrollment
            ? "يستخدم العمر والالتحاق الحالي—وليس المؤهل المكتمل—لوصف الجغرافيا المدرسية."
            : "يستخدم العمر مع الموقع. أضف الالتحاق إن احتجت الالتحاق الحالي لا المؤهل المكتمل.",
        },
        validation: {
          en: "Map is illustrative until GIS linkage and disclosure rules are confirmed.",
          ar: "الخريطة توضيحية إلى أن يُؤكد الربط الجغرافي وقواعد الإفصاح.",
        },
      },
    });
  }

  // Integration: commuting patterns from residence hierarchy + workplace.
  const sex = matchOne(eligible.filter(field => field.options.length >= 2), /^(?:(?:sex|gender|النوع|الجنس)\s*)+$/i);
  if (age && sex && age.level === "person" && sex.level === "person" && age.section === sex.section) {
    const inputs = [age, sex];
    push({
      id: "opportunity:age-sex-profile", kind: "opportunity", dimension: "strategic",
      status: inputs.some(field => field.conditional) ? "review" : "available", visual: "pyramid", score: 12,
      label: { en: "Population pyramid", ar: "الهرم السكاني" },
      benefit: { en: "See which age groups may need different service capacity.", ar: "ميّز الفئات العمرية التي قد تحتاج إلى سعات مختلفة من الخدمات." },
      fields: inputs,
      prerequisite: { en: "Confirm both inputs cover the same resident population on the reference date.",
        ar: "أكّد أن الحقلين يغطيان السكان المقيمين أنفسهم في تاريخ الإسناد." },
      action: fieldAction(inputs),
    });
  }

  const workplace = matchOne(eligible, /\bplace of work\b|مكان العمل/i);
  const residence = matchOne(fieldList, /building census number|رقم تعداد المبنى|unit .* number|رقم الوحدة|وصف موقع المبنى/i);
  if (workplace && (residence || gisAnchor) && /عمل|employment|labour|labor|سوق العمل|مكان العمل/i.test(scope)) {
    const inputs = [residence ?? gisAnchor!, workplace].filter(Boolean);
    push({
      id: "opportunity:integration-commuting",
      label: { en: "Commuting between home and work areas", ar: "التنقل بين مناطق السكن والعمل" },
      benefit: { en: "Show where people live versus where they work", ar: "أظهر أين يسكن السكان مقابل أين يعملون" },
      outcome: { en: "Home-to-work movement patterns", ar: "أنماط التنقل بين السكن والعمل" },
      nodes: inputs.map(field => field.label),
      gains: [{ en: "Transport and service planning signal", ar: "إشارة لتخطيط النقل والخدمات" }],
      fields: inputs,
      status: "review",
      dimension: "integration",
      visual: "matrix",
      prerequisite: {
        en: "Requires stable geographic codes for residence and workplace before publishing movement maps.",
        ar: "يتطلب رموزاً جغرافية مستقرة لمكان السكن ومكان العمل قبل نشر خرائط التنقل.",
      },
      score: 6,
      action: fieldAction(inputs),
      evidence: {
        fields: inputs,
        rationale: {
          en: "Residence location and place of work can describe commuting when both share a linkable geography.",
          ar: "يمكن لموقع السكن ومكان العمل وصف التنقل عندما يشتركان في جغرافيا قابلة للربط.",
        },
      },
    });
  }

  // Research protection: room definition affects density indicators.
  const roomComponents = matchOne(fieldList, /مكونات الوحدة السكنية|components of the housing unit|number of rooms|عدد الغرف|غرف الأسرة|servant bedrooms|غرف العمالة|غرف الخدم/i);
  const domesticWorkers = matchOne(fieldList, /domestic worker|عمالة منزلية|الخدم/i);
  const densityMention = /متوسط عدد الغرف|عدد الغرف|occupancy density|الكثافة السكنية|غرف العمالة|servant/i.test(scope)
    || requirements.some(item => /dwelling-details|rooms|غرف/i.test(`${item.id ?? ""} ${item.note ?? ""}`));
  if (roomComponents && densityMention) {
    const decisionFields = [roomComponents, domesticWorkers].filter((field): field is Field => Boolean(field));
    push({
      id: "opportunity:protection-room-definition",
      label: { en: "Small decision, large research impact", ar: "قرار صغير، أثر بحثي كبير" },
      benefit: { en: "Settle whether domestic-worker rooms count before density indicators diverge.", ar: "احسم احتساب غرف العمالة قبل أن تتباعد مؤشرات الكثافة." },
      outcome: { en: "Confirm the room definition before data collection", ar: "تأكيد تعريف الغرف قبل جمع البيانات" },
      nodes: [
        { en: "Affected indicators", ar: "المؤشرات المتأثرة" },
        { en: "Required action", ar: "الإجراء المطلوب" },
      ],
      gains: [
        { en: "Average rooms and housing density", ar: "متوسط عدد الغرف والكثافة السكنية" },
        { en: "Comparable occupancy measures", ar: "قابلية مقارنة مؤشرات الاشغال" },
      ],
      fields: decisionFields,
      status: "review",
      dimension: "protection",
      visual: "protection",
      prerequisite: {
        en: "Confirm the definition before collection so density indicators stay comparable across households.",
        ar: "اختيار التعريف الصحيح يؤثر في إمكانية مقارنة مؤشرات الكثافة السكنية بين الأسر.",
      },
      score: 16,
      action: {
        kind: "review_decision",
        label: { en: "Resolve room definition", ar: "احسم تعريف الغرف" },
        decisionId: requirements.find(item => /dwelling-details|rooms|غرف/i.test(`${item.id ?? ""}`))?.id
          ?? "room-definition",
        fieldIds: decisionFields.map(field => field.id),
        sectionId: roomComponents.section,
      },
      evidence: {
        fields: decisionFields,
        rationale: {
          en: "Average rooms and occupancy density change if domestic-worker rooms are included or excluded.",
          ar: "يتغيّر متوسط عدد الغرف والكثافة السكنية إذا أُدرجت غرف العمالة أو استُبعدت.",
        },
        eligibility: {
          en: "Applies to dwelling-level room counts.",
          ar: "ينطبق على عدّ الغرف على مستوى المسكن.",
        },
        validation: {
          en: "Confirm the definition before collection so density indicators stay comparable across households.",
          ar: "أكّد التعريف قبل الجمع حتى تبقى مؤشرات الكثافة قابلة للمقارنة بين الأسر.",
        },
      },
    });
  }

  // Knowledge pairs: only when not already covered by a richer opportunity.
  for (const [left, right, en, ar, benefitEn, benefitAr, preview, numericLeft, numericRight = numericLeft] of topics) {
    const leftMatches = eligible.filter(field => left.test(both(field.label)));
    const rightMatches = eligible.filter(field => right.test(both(field.label)));
    if (leftMatches.length !== 1 || rightMatches.length !== 1) continue;
    const [a] = leftMatches;
    const [b] = rightMatches;
    const id = JSON.stringify([a.id, b.id].sort());
    if ((numericLeft && !numericTypes.has(a.type)) || (numericRight && !numericTypes.has(b.type))) continue;
    if (a === b || indicatorSets.has(id)) continue;
    if (scope.split(/[.!?؟؛\n]/).some(line => /compar|by\b|relationship|correlat|association|ارتباط|علاقة|مقارنة|حسب/i.test(line) && left.test(line) && right.test(line))) continue;
    const link = linkFeasibility(a, b, plan.review_stages);
    if (link.status === "unsupported") continue;
    push({
      id, label: { en, ar }, benefit: { en: benefitEn, ar: benefitAr }, fields: [a, b], status: link.status,
      kind: "comparison", dimension: "knowledge", visual: preview, preview,
      nodes: [a.label, b.label], outcome: { en, ar },
      prerequisite: link.status === "review" ? link.prerequisite : undefined,
      score: /rent|إيجار/i.test(en) ? -4 : 0,
      action: fieldAction([a, b]),
      evidence: {
        fields: [a, b],
        rationale: { en: benefitEn, ar: benefitAr },
        eligibility: link.eligibility,
        validation: {
          en: "Comparison uses the planned response types and shared unit of analysis only.",
          ar: "تعتمد المقارنة على أنواع الإجابة المخططة ووحدة التحليل المشتركة فقط.",
        },
      },
    });
  }

  return opportunities.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)
    || Number(b.status === "available") - Number(a.status === "available"));
}

export function analyzeResearchImpact(plan: Plan, version?: number, prompt = "") {
  const metadata = plan as Plan & {
    indicator_coverage?: { items?: Indicator[] }[];
    rule_planning?: { rule_opportunities?: {
      target_questions?: string[]; target_pages?: string[]; suggested_rule_type?: string;
      trigger_question?: string; condition?: { operator?: string; value?: unknown; combine?: string };
    }[]; runtime_limitations?: unknown[]; user_rule_requirements?: string | unknown[] };
    census_baseline?: { baseline_id?: string; prompt_requirements?: PromptRequirement[] };
  };
  const requirements = (plan.requirement_coverage ?? []).filter(row =>
    row.kind === "question" && row.source_excerpt?.trim());
  const objectives = new Map<string, ImpactItem["status"]>();
  const rankings = { available: 0, review: 1, missing: 2, unsupported: 3 };
  const addObjective = (label: Label, status: ImpactItem["status"]) => {
    const key = normalized(getText(label, "en") || getText(label, "ar"));
    if (!key) return;
    const previous = objectives.get(key);
    if (!previous || rankings[status] > rankings[previous]) objectives.set(key, status);
  };

  const rules = metadata.rule_planning?.rule_opportunities ?? [];
  const targeted = new Set(rules.flatMap(rule => [...(rule.target_questions ?? []), ...(rule.target_pages ?? [])]));
  const plannedIds = plan.pages.flatMap(page => (page.question_specs ?? []).map(spec => spec.spec_id));
  const knownTargets = new Set([...plan.pages.map(page => page.id), ...plannedIds]);
  const unknownRouting = Boolean(metadata.rule_planning?.runtime_limitations?.length ||
    metadata.rule_planning?.user_rule_requirements?.length) || rules.some(rule => {
    const targets = [...(rule.target_questions ?? []), ...(rule.target_pages ?? [])];
    return !targets.length || targets.some(target => !knownTargets.has(target)) || /skip|end|terminate|goto/i.test(rule.suggested_rule_type ?? "");
  });
  const fields = new Map<string, Field>();
  const seen = new Set<string>();
  const ambiguous = new Set(plannedIds.filter(id => {
    if (seen.has(id)) return true;
    seen.add(id);
    return false;
  }));
  for (const page of plan.pages) {
    if (!page.id || page.legacy_specs_inferred || page.section_brief?.question_count === 0) continue;
    for (const spec of page.question_specs ?? []) {
      if (!spec.spec_id || !normalized(both(spec.intent))) continue;
      if (ambiguous.has(spec.spec_id)) continue;
      const fieldRules = rules.filter(rule => rule.target_questions?.includes(spec.spec_id) || rule.target_pages?.includes(page.id!));
      const knownVisibility = !unknownRouting && !spec.universe && fieldRules.length > 0 && fieldRules.every(rule =>
        ["show_question", "show_page"].includes(rule.suggested_rule_type ?? "") &&
        rule.trigger_question && knownTargets.has(rule.trigger_question) &&
        rule.condition?.operator && rule.condition.value != null);
      fields.set(spec.spec_id, {
        id: spec.spec_id, section: page.id, label: spec.intent, type: spec.question_type,
        source: spec.source_question ?? undefined, options: spec.options_hint ?? [],
        level: spec.entity_level ?? page.entity_level,
        audience: page.section_brief?.audience,
        conditional: unknownRouting || targeted.has(spec.spec_id) || targeted.has(page.id) || Boolean(spec.universe),
        visibilityScope: knownVisibility ? JSON.stringify(fieldRules.map(rule => [
          rule.trigger_question, rule.suggested_rule_type, rule.condition?.operator, rule.condition?.value,
          rule.condition?.combine,
        ]).map(signature => JSON.stringify(signature)).sort()) : undefined,
      });
    }
  }
  const fieldList = Array.from(fields.values());
  const resolve = (ids: string[]) => ids.flatMap(id => fields.get(id) ?? []);
  const reports: ImpactItem[] = [];
  const improvements = new Map<string, ImpactItem>();
  const indicatorSets = new Set<string>();
  const reportKeys = new Set<string>();
  const reportTitles = new Set<string>();
  const reportCalculations = new Set<string>();
  const shared = new Map<string, number>();
  const fieldKey = (ids: string[]) => JSON.stringify(Array.from(new Set(ids)).sort());

  for (const row of requirements) {
    const refs = (row.plan_refs ?? []).filter(ref => ref?.kind === "question_spec" && typeof ref.spec_id === "string");
    const hasInputs = refs.length > 0 && refs.every(ref => fields.get(ref.spec_id)?.section === ref.page_id);
    const status = row.status === "planned_question" && hasInputs ? "available"
      : ["missing", "insufficient"].includes(row.status ?? "") ? "missing"
      : row.status === "unsupported" ? "unsupported" : "review";
    addObjective(row.label ?? row.source_excerpt, status);
    if (refs.length > 1) indicatorSets.add(fieldKey(refs.map(ref => ref.spec_id)));
  }
  for (const group of metadata.indicator_coverage ?? []) {
    for (const indicator of group.items ?? []) {
      const ids = Array.from(new Set(indicator.ids ?? indicator.fields?.map(field => field.id) ?? []));
      const inputs = resolve(ids);
      const key = fieldKey(ids);
      const indicatorLabel = indicator.localized_label ?? indicator.label;
      const labelKey = normalized(getText(indicatorLabel, "en") || getText(indicatorLabel, "ar"));
      if (!labelKey || reportKeys.has(JSON.stringify([labelKey, key]))) continue;
      reportKeys.add(JSON.stringify([labelKey, key]));
      indicatorSets.add(key);
      const status = ids.length > inputs.length || indicator.status === "missing" ? "missing"
        : indicator.status === "inputs_present" && ids.length && !indicator.routing_status && !inputs.some(field => field.conditional)
          ? "available" : "review";
      const item: ImpactItem = { id: JSON.stringify([labelKey, key]), fields: inputs, label: indicatorLabel, status,
        population: indicator.population, calculation: indicator.calculation, note: indicator.note, kind: "indicator",
        dimension: "strategic", pillar: "strategic" };
      const calculation = normalized(both(indicator.calculation));
      const calculationKey = JSON.stringify([key, calculation]);
      if (status === "available" && !reportTitles.has(labelKey) && calculation && !reportCalculations.has(calculationKey) &&
          inputs.every(field => field.level === inputs[0].level) && inputs.every(field => measureTypes.has(field.type) && !privateField.test(both(field.label)))) {
        const preview = /age group|by age|حسب العمر|الفئة العمرية|فئات العمر/i.test(both(indicator.label)) ? "profile"
          : /\b(?:share|distribution|breakdown|percentage)\b|نسبة|توزيع|حسب النوع/i.test(both(indicator.label)) ? "breakdown" : "indicator";
        reports.push({ ...item, preview, visual: preview });
        reportTitles.add(labelKey);
        reportCalculations.add(calculationKey);
      }
      addObjective(indicator.label, status);
      if (status === "available") {
        for (const field of inputs) shared.set(field.id, (shared.get(field.id) ?? 0) + 1);
      }
      if (status === "missing" && indicator.restore_id && indicator.restore_preview &&
          ids.filter(id => !fields.has(id)).length === 1 && ids.includes(indicator.restore_id) &&
          plan.pages.some(page => page.id === indicator.restore_preview?.section_id) &&
          normalized(both(indicator.restore_preview.label)) && !knownTargets.has(indicator.restore_id)) {
        improvements.set(indicator.restore_id, {
          ...item,
          id: indicator.restore_id,
          restoration: indicator.restore_preview,
          dimension: "knowledge",
          pillar: "knowledge",
          benefit: {
            en: "Restore the missing input so this indicator can be calculated.",
            ar: "استعد المدخل المفقود حتى يمكن حساب هذا المؤشر.",
          },
          action: {
            kind: "restore",
            label: { en: "Review restoration", ar: "راجع الاستعادة" },
            fieldIds: [indicator.restore_id],
            sectionId: indicator.restore_preview.section_id,
          },
          evidence: {
            fields: inputs,
            rationale: indicator.calculation ?? {
              en: "This indicator is missing one planned input.",
              ar: "ينقص هذا المؤشر مدخل مخطط واحد.",
            },
            validation: indicator.note ? { en: indicator.note, ar: indicator.note } : undefined,
          },
        });
      }
    }
  }

  const eligible = fieldList.filter(field => measureTypes.has(field.type) && !privateField.test(both(field.label)));
  const scope = [prompt, both(plan.primary_objective), both((plan as Plan & { title?: Label }).title),
    ...requirements.map(row => row.source_excerpt),
    ...(metadata.census_baseline?.prompt_requirements ?? []).flatMap(item => [both(requirementLabel(item)), item.note ?? ""])].join(" ");
  const opportunities = collectOpportunities(plan, prompt, fieldList, eligible, fields, indicatorSets, scope);

  const ratings = fieldList.filter(field => ["scale", "radio"].includes(field.type) && !field.conditional &&
    !field.level && /satisf|رضا/i.test(both(field.label)));
  const rating = ratings.find(field => ratings.filter(other => other.section === field.section).length === 1);
  const ratingSection = rating && plan.pages.find(page => page.id === rating.section);
  const maximum = Number(((plan as Plan & { structure_template?: unknown }).structure_template as { constraints?: { max_questions_per_section?: number } } | undefined)
    ?.constraints?.max_questions_per_section ?? 50);
  const requestedCount = plan.user_requested_number_of_questions;
  const withinRequestedCount = requestedCount == null ||
    (plan.estimated_question_count != null && plan.estimated_question_count < requestedCount);
  const restrictedBrief = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ]question\b|\b(?:exactly|only|at most|no more than)\s+(?:\d+|\w+)\s+questions?\b|\b(?:only scale questions|scale for (?:each|every|all) question)|(?:جميع|كل) الأسئلة.{0,30}مقياس/i.test(scope);
  if (rating && ratingSection?.section_brief && !restrictedBrief && withinRequestedCount && !plan.review_stages && !rules.length &&
      !metadata.rule_planning?.user_rule_requirements?.length && Number(ratingSection.section_brief.question_count) < maximum &&
      ratingSection.section_brief.question_count === ratingSection.question_specs?.length &&
      !fieldList.some(field => textTypes.has(field.type) && feedback.test(both(field.label)))) {
    improvements.set(`rating-followup:${rating.id}`, {
      id: `rating-followup:${rating.id}`, label: { en: "Understand what drove a rating", ar: "افهم أسباب تقييم الرضا" },
      benefit: { en: "Turn a satisfaction score into a reason you can act on.", ar: "حوّل درجة الرضا إلى سبب يمكن التصرف بناءً عليه." },
      fields: [rating], kind: "themes", status: "review", followupFieldId: rating.id, dimension: "knowledge", pillar: "knowledge",
      restoration: { section_id: rating.section, label: {
        en: "What is the main reason for your satisfaction rating in this section?",
        ar: "ما السبب الرئيسي لتقييم رضاك في هذا القسم؟",
      } },
      action: {
        kind: "add_followup",
        label: { en: "Review optional follow-up", ar: "راجع السؤال الاختياري" },
        fieldIds: [rating.id],
        sectionId: rating.section,
      },
      evidence: {
        fields: [rating],
        rationale: {
          en: "An optional written reason after a single rating question can explain low scores without expanding the whole module.",
          ar: "سبب كتابي اختياري بعد سؤال رضا واحد يوضح الدرجات المنخفضة دون توسيع الوحدة كلها.",
        },
      },
    });
  }

  const duplicateChecks = new Map<string, Field[]>();
  for (const field of fieldList) {
    if (field.conditional || field.level || privateField.test(both(field.label))) continue;
    const label = normalized(both(field.label));
    const key = JSON.stringify([field.section, field.type, label]);
    const peers = duplicateChecks.get(key) ?? [];
    peers.push(field);
    duplicateChecks.set(key, peers);
  }
  const possibleDuplicates = Array.from(duplicateChecks.values()).filter(group => group.length > 1);

  const knowledge = opportunities.filter(item => item.pillar === "knowledge");
  const operational = opportunities.filter(item => item.pillar === "operational");
  const hasRoomDecision = metadata.indicator_coverage?.some(group =>
    group.items?.some(item => item.cause_id === "room-definition"));
  const strategic = opportunities.filter(item => item.pillar === "strategic" &&
    !(hasRoomDecision && item.id === "opportunity:protection-room-definition"));
  // Prefer one high-value item per pillar in the default shortlist.
  const output = strategic.find(item => item.visual === "map" && item.fields.length >= 3)
    ?? strategic.find(item => item.visual === "pyramid" || item.visual === "map" || item.visual === "matrix");
  const diversified = [operational[0], knowledge[0], output ?? strategic[0]]
    .filter((item): item is ImpactItem => Boolean(item));
  const top = [...diversified, ...opportunities.filter(item => !diversified.includes(item) &&
    (item.pillar !== "strategic" || strategic.includes(item)))]
    .filter(item => item.kind !== "comparison").slice(0, 3);
  const availableKnowledge = knowledge.filter(item => item.status === "available");

  return {
    fields, possibleDuplicates, schemaVersion: 3, analyzedPlanVersion: version, objectives: Array.from(objectives.values()),
    opportunities: top,
    censusOpportunities: metadata.census_baseline?.baseline_id === "ajman-census-2027" ? censusResearchOpportunities(fields) : [],
    pillars: { knowledge: knowledge.slice(0, 3), operational: operational.slice(0, 3), strategic: strategic.slice(0, 3) },
    reports: [...availableKnowledge, ...reports].slice(0, 3),
    insights: knowledge.slice(0, 3),
    improvements: Array.from(improvements.values()),
    reusable: resolve(Array.from(shared).filter(([, count]) => count > 1).map(([id]) => id)),
  };
}

export function impactLabel(item: ImpactItem, language: Language) {
  return getText(item.label, language) || getText(item.label, language === "ar" ? "en" : "ar");
}

export function fieldworkImpact(interviews: number, current: number, researchers: number, dailyHours: number, alternative?: number, hourlyCost?: number, modeledSeconds?: number) {
  if (!Number.isSafeInteger(interviews) || interviews < 0 || !Number.isSafeInteger(researchers) || researchers < 1 ||
      ![current, dailyHours].every(Number.isFinite) || current <= 0 || dailyHours <= 0 || dailyHours > 24 ||
      (alternative != null && (!Number.isFinite(alternative) || alternative < 0)) ||
      (hourlyCost != null && (!Number.isFinite(hourlyCost) || hourlyCost < 0))) return;
  const hours = modeledSeconds == null ? interviews * (current / 60) : modeledSeconds / 3600;
  const capacity = researchers * dailyHours;
  const days = hours / capacity;
  if (![hours, days].every(Number.isFinite)) return;
  if (alternative == null) return { hours, days };
  const alternativeHours = interviews * (alternative / 60);
  const alternativeDays = alternativeHours / capacity;
  const savedHours = hours - alternativeHours;
  const savedDays = savedHours / capacity;
  const reduction = ((current - alternative) / current) * 100;
  const staffValue = hourlyCost == null ? undefined : savedHours * hourlyCost;
  if (![alternativeHours, alternativeDays, savedHours, savedDays, reduction, staffValue ?? 0].every(Number.isFinite)) return;
  return { hours, days, alternativeHours, alternativeDays, savedHours, savedDays, reduction, staffValue };
}

export const sectionLabel = (pages: PlanPage[], id: string, language: Language) => {
  const page = pages.find(candidate => candidate.id === id);
  return getText(page?.title, language) || getText(page?.name, language);
};
