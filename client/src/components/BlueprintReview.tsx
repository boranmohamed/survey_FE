import { Fragment, useEffect, useRef, useState } from "react";
import { ResearchFindings, ResearchImpact, ResearchPlanningTools, researchPlacement, usePlanResearch } from "./ResearchImpact";
import { PreparationProductivity } from "./PreparationProductivity";
import { InterviewLengthReview } from "./InterviewLengthReview";
import { IndicatorReview, groupIndicatorFindings, type IndicatorGroup } from "./IndicatorReview";
import { GenerateSurveyResponse, SurveyPlanResponse, type PlanPage, type PreparationActivity } from "@shared/routes";
import type { CoverageRevisionRequest, SurveyPlanStructureRevision } from "@/lib/plannerBackend";
import { usePreparationActivity } from "@/lib/preparationActivity";
import { Button } from "./ui/button";
import { RotateCcw, X, Loader2, ArrowRight, AlertTriangle, Sparkles, ChevronDown, Building2, House, Users, UserRound, Layers3, ArrowLeft } from "lucide-react";
import { getText, getTextArray, getUserLanguagePreference } from "@/lib/bilingual";
import { motion } from "framer-motion";
import { Badge } from "./ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "./ui/dialog";
import { Textarea } from "./ui/textarea";
import { Label } from "./ui/label";

interface BlueprintReviewProps {
  plan: GenerateSurveyResponse | SurveyPlanResponse;
  onApprove: (confirmBilingual?: boolean, preparationActivity?: PreparationActivity) => void;
  onRetry: () => void;
  onReject?: (feedback: string, revision?: CoverageRevisionRequest) => void;
  reviewLanguage?: "ar" | "en";
  onReviewLanguageChange?: (language: "ar" | "en") => void;
  threadId?: string;
  isRejecting?: boolean;
  isApproving?: boolean;
  attachedFile?: File | null; // File that was uploaded by the user
  prompt?: string;
  onReviseStructure?: (revision: SurveyPlanStructureRevision) => Promise<void>;
}

/**
 * Type guard to check if plan is from planner API
 */
function isPlannerResponse(plan: GenerateSurveyResponse | SurveyPlanResponse): plan is SurveyPlanResponse {
  return 'plan' in plan && 'approval_status' in plan && 'thread_id' in plan;
}

type LanguageConflictResolution = "keep_settings" | "use_bilingual" | null;

function milestoneText(item: any, language: "en" | "ar") {
  return sectionText(item, language) || [
    sectionText(item?.title ?? item?.name, language),
    sectionText(item?.timing, language),
    sectionText(item?.description ?? item?.text, language),
  ].filter(Boolean).join(" · ");
}

function coverageStatusLabel(status: string | undefined, language: "en" | "ar" = "en"): string {
  if (language === "ar") {
    switch (status) {
      case "planned_question": return "سؤال مخطط";
      case "covered": return "مغطّى";
      case "planned_rule": return "قاعدة مخططة";
      case "runtime_limitation": return "قيد في التنفيذ";
      case "unresolved_decision":
      case "needs_decision": return "يتطلب قرارًا";
      case "needs_clarification": return "تحتاج إلى توضيح";
      case "descriptive_only": return "وارد في الوصف فقط";
      case "insufficient": return "تغطية غير كافية";
      case "missing": return "مفقود";
      default: return status || "غير معروف";
    }
  }
  switch (status) {
    case "covered":
      return "Covered";
    case "planned_question":
      return "Planned question";
    case "planned_rule":
      return "Planned rule (not implemented/tested)";
    case "runtime_limitation":
      return "Runtime limitation";
    case "unresolved_decision":
    case "needs_decision":
      return "Needs decision";
    case "needs_clarification":
      return "Needs clarification";
    case "descriptive_only":
      return "Descriptive only";
    case "insufficient":
      return "Insufficient link";
    case "missing":
      return "Missing";
    default:
      return status || "Unknown";
  }
}

function languageDisplayName(language: string | undefined, uiLanguage: "en" | "ar" = "en"): string {
  if (uiLanguage === "ar") {
    switch (language) {
      case "ar": return "العربية";
      case "en": return "الإنجليزية";
      case "both": return "العربية والإنجليزية";
      default: return language || "اللغة المختارة";
    }
  }
  switch (language) {
    case "ar": return "Arabic";
    case "en": return "English";
    case "both": return "Arabic and English";
    default: return language || "the selected language";
  }
}

const entityNames: Record<string, { en: string; ar: string }> = {
  building: { en: "Building", ar: "المبنى" },
  dwelling: { en: "Dwelling", ar: "المسكن" },
  household: { en: "Household", ar: "الأسرة" },
  person: { en: "Person", ar: "الفرد" },
};
const entityIcons = { building: Building2, dwelling: House, household: Users, person: UserRound };
const meaningfulSectionText = new RegExp("[\\p{L}\\p{N}]", "u");

function sectionText(value: Parameters<typeof getText>[0], language: "ar" | "en") {
  const text = getText(value, language);
  if (meaningfulSectionText.test(text)) return text;
  const fallback = getText(value, language === "ar" ? "en" : "ar");
  return meaningfulSectionText.test(fallback) ? fallback : "";
}

function reviewSectionTitle(page: PlanPage, index: number, language: "ar" | "en") {
  const other = language === "ar" ? "en" : "ar";
  const titles = [sectionText(page.title, language), sectionText(page.title, other), sectionText(page.name, language)].filter(Boolean);
  return titles.find(title => !/^(?:section|القسم)\s*[\d٠-٩]+$/i.test(title)) ?? titles[0]
    ?? (language === "ar" ? `القسم ${index + 1}` : `Section ${index + 1}`);
}

function PlanStructureEditor({
  planData,
  language,
  fieldTarget,
  threadId,
  prompt,
  onSave,
  onDirtyChange,
  onCountChange,
  disabled,
}: {
  planData: NonNullable<SurveyPlanResponse["plan"]> & {
    indicator_coverage?: IndicatorGroup[];
    structure_template?: { constraints?: { max_questions_per_section?: number } };
    census_baseline?: {
      baseline_id?: string;
      source?: { workbook?: string };
      prompt_requirements?: { id: string; field_ids?: string[] }[];
    };
  };
  language: "en" | "ar";
  fieldTarget?: { id: string };
  threadId?: string;
  prompt?: string;
  onSave?: (revision: SurveyPlanStructureRevision) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onCountChange?: (count?: number) => void;
  disabled: boolean;
}) {
  const pages = Array.isArray(planData?.pages) ? planData.pages : [];
  const tr = (en: string, ar: string) => language === "ar" ? ar : en;
  const planVersion = planData?.version ?? 1;
  const maxQuestions = Number(planData?.structure_template?.constraints?.max_questions_per_section) || 50;
  const sectionName = (page: PlanPage, index: number) => reviewSectionTitle(page, index, language);
  const plannedCount = (page: PlanPage) => page.section_brief?.question_count ?? page.question_specs?.length ?? 0;
  const [expanded, setExpanded] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const [confirmReduction, setConfirmReduction] = useState(false);
  const leaveTopic = /parental leave|maternity leave|paternity leave|إجاز(?:ة|ات)\s*(?:الوالدية|الأمومة|الأبوة)/i;
  const hasBranch = (candidatePages: any[]) => {
    const pageMatch = candidatePages.some((page) =>
      leaveTopic.test(sectionName(page, 0))
    );
    const opportunities = planData?.rule_planning?.rule_opportunities || [];
    const ruleMatch = opportunities.some((item: any) =>
      /parental leave|maternity leave|workplace_leave_taken|return_leave_/i.test(
        `${item?.trigger_question || ""} ${JSON.stringify(item?.target_questions || [])}`,
      )
    );
    return pageMatch || ruleMatch;
  };
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [branchChoice, setBranchChoice] = useState<"pending" | "accepted" | "dismissed">("pending");
  const [saving, setSaving] = useState(false);
  const [savedBranchChoice, setSavedBranchChoice] = useState<"pending" | "accepted" | "dismissed">("pending");
  const [error, setError] = useState("");
  const hasAcceptedBranch = hasBranch(pages);

  useEffect(() => {
    const nextCounts = Object.fromEntries(pages.map((page: any) => [
      String(page.id),
      String(page?.section_brief?.question_count ?? page?.question_specs?.length ?? 1),
    ]));
    setCounts(nextCounts);
    const dismissed = threadId
      ? sessionStorage.getItem(`survey-plan-dismissed:${threadId}:taken_parental_leave`) === "true"
      : false;
    const choice = hasAcceptedBranch ? "accepted" : dismissed ? "dismissed" : "pending";
    setBranchChoice(choice);
    setSavedBranchChoice(choice);
    setError("");
  }, [threadId, planVersion]);

  useEffect(() => {
    const target = fieldTarget?.id;
    if (!target) return;
    const index = pages.findIndex(page => page.id === target || page.question_specs?.some(spec => spec.spec_id === target));
    if (index < 0) return;
    if (index >= 6) setShowAll(true);
    setExpanded(pages[index].id ?? String(index));
  }, [fieldTarget]);

  useEffect(() => {
    const target = fieldTarget?.id;
    if (!target) return;
    const item = document.getElementById(`structure-field-${target}`) ?? document.getElementById(`structure-section-${target}`);
    if (!item || item.closest("[hidden]")) return;
    const frame = requestAnimationFrame(() => {
      item.scrollIntoView({ block: "center" });
      item.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [fieldTarget, expanded, showAll]);

  const countFor = (page: PlanPage) => counts[String(page.id)] ?? String(plannedCount(page));
  const changedCounts = pages.some(page => countFor(page) !== String(plannedCount(page)));
  const reductions = pages.filter(page => countFor(page) !== "" && Number(countFor(page)) < plannedCount(page));
  const removed = reductions.flatMap(page => page.question_specs?.slice(Number(countFor(page))) ?? []);
  const removedIds = new Set(removed.map(spec => spec.spec_id));
  const protectedIds = new Set(planData.protected_question_ids);
  for (const requirement of planData.requirement_coverage ?? []) {
    for (const ref of requirement.plan_refs ?? []) {
      if (ref.kind === "question_spec" && typeof ref.spec_id === "string") protectedIds.add(ref.spec_id);
    }
  }
  for (const requirement of planData.census_baseline?.prompt_requirements ?? []) {
    for (const id of requirement.field_ids ?? []) protectedIds.add(id);
  }
  const planning = planData.rule_planning as { rule_opportunities?: { trigger_question?: string; target_questions?: string[] }[] } | null | undefined;
  for (const rule of planning?.rule_opportunities ?? []) {
    if (rule.trigger_question) protectedIds.add(rule.trigger_question);
    for (const target of rule.target_questions ?? []) protectedIds.add(target);
  }
  const protectedRemoval = removed.filter(spec => spec.required || spec.source_question || protectedIds.has(spec.spec_id));
  const affectedIndicators = (planData.indicator_coverage ?? []).flatMap(group => group.items ?? [])
    .filter(indicator => indicator.fields?.some(field => removedIds.has(field.id)));
  const hierarchyIds = planData.census_baseline?.prompt_requirements?.find(item => item.id === "hierarchy")?.field_ids ?? [];
  const levelsByField = new Map(pages.flatMap(page => (page.question_specs ?? []).map(spec =>
    [spec.spec_id, spec.entity_level ?? page.entity_level] as const)));
  const workbookStructure = planData.census_baseline?.baseline_id && planData.census_baseline.source?.workbook;
  const entitySequence = hierarchyIds.length
    ? hierarchyIds.map(id => levelsByField.get(id))
    : workbookStructure ? pages.map(page => page.entity_level) : [];
  const hierarchy = Array.from(new Set(entitySequence.filter((level): level is string => Boolean(level))));
  const suggestsLeaveBranch = leaveTopic.test(prompt || "") || pages.some(page =>
    page.question_specs?.some(spec => leaveTopic.test(getText(spec.intent, language))));
  const pendingBranchChange = suggestsLeaveBranch && !hasAcceptedBranch && branchChoice !== savedBranchChoice;
  const validCount = (value: string) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= maxQuestions;
  const countsValid = pages.every((page: any) => validCount(countFor(page)));
  const draftTotal = pages.reduce((sum: number, page: any) => sum + Number(countFor(page)), 0);
  const dirty = changedCounts || pendingBranchChange;

  useEffect(() => {
    onDirtyChange?.(dirty);
    onCountChange?.(changedCounts ? (countsValid ? draftTotal : NaN) : undefined);
  }, [dirty, changedCounts, countsValid, draftTotal, onDirtyChange, onCountChange]);

  if (!pages.length) return null;

  const save = async () => {
    if (!onSave || !threadId || !dirty || !countsValid || protectedRemoval.length > 0 || (reductions.length > 0 && !confirmReduction) || saving || disabled) return;
    setSaving(true);
    setError("");
    try {
      const triggerPage = pages.find((page: any) =>
        /career|workplace|advancement|flexibility/i.test(sectionName(page, 0))
      ) || pages[0];
      await onSave({
        question_counts: Object.fromEntries(pages.map((page: any) => [String(page.id), Number(countFor(page))])),
        ...(branchChoice === "accepted" && !hasAcceptedBranch && triggerPage
          ? { accepted_branch: {
              kind: "taken_parental_leave",
              trigger_page_id: String(triggerPage.id),
              target_page_id: "parental_leave_followup",
            } }
          : {}),
        ...(branchChoice === "dismissed" && !hasAcceptedBranch
          ? { dismissed_suggestion_ids: ["taken_parental_leave"] }
          : {}),
      });
      setSavedBranchChoice(branchChoice);
      if (threadId && branchChoice === "dismissed") {
        sessionStorage.setItem(`survey-plan-dismissed:${threadId}:taken_parental_leave`, "true");
      } else if (threadId && branchChoice === "accepted") {
        sessionStorage.removeItem(`survey-plan-dismissed:${threadId}:taken_parental_leave`);
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save plan changes. Retry without losing your edits.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="plan-structure-review-title" className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="plan-structure-review-title" className="flex items-center gap-2 text-base font-semibold">
            <Layers3 aria-hidden="true" className="size-4 text-primary" />
            {tr("Planned sections", "الأقسام المخططة")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {tr(`${pages.length} sections · ${pages.reduce((sum, page) => sum + plannedCount(page), 0)} planned questions`,
              `${pages.length} قسم · ${pages.reduce((sum, page) => sum + plannedCount(page), 0)} سؤال مخطط`)}
          </p>
        </div>
        {pages.length > 6 && <Button type="button" variant="outline" size="sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? tr("Show first six", "اعرض أول ستة أقسام") : tr("Show all sections", "اعرض جميع الأقسام")}
        </Button>}
      </header>
      <table className="w-full table-fixed text-sm">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="w-9 py-2 text-start font-medium">{tr("Order", "الترتيب")}</th>
            <th scope="col" className="px-1 py-2 text-start font-medium">{tr("Section", "القسم")}</th>
            <th scope="col" className="w-1/4 px-1 py-2 text-start font-medium">{tr("Entity or audience", "المستوى أو الفئة")}</th>
            <th scope="col" className="w-16 px-1 py-2 text-start font-medium">{tr("Questions", "الأسئلة")}</th>
            <th scope="col" className="w-10 py-2 text-end"><span className="sr-only">{tr("Details", "التفاصيل")}</span></th>
          </tr>
        </thead>
        <tbody>
          {(showAll ? pages : pages.slice(0, 6)).map((page, index) => {
            const key = page.id ?? String(index);
            const title = sectionName(page, index);
            const brief = page.section_brief;
            const summary = sectionText(brief?.summary, language);
            const audience = sectionText(brief?.audience, language);
            const level = page.entity_level;
            const Icon = level ? entityIcons[level as keyof typeof entityIcons] ?? Layers3 : Layers3;
            const entity = level ? getText(entityNames[level] ?? level, language) : "";
            const specs = page.legacy_specs_inferred ? [] : page.question_specs ?? [];
            const fieldLabels = new Set(specs.map(spec => sectionText(spec.intent, language)));
            const details = Array.from(new Set([summary, ...(brief?.topics ?? []).map(item => sectionText(item, language)),
              ...(brief?.guidance ?? []).map(item => sectionText(item, language))])).filter(text =>
              text && text !== title && !fieldLabels.has(text) &&
              !/^(?:يغطي هذا القسم موضوع|أنشئ \d+ أسئلة تركز على|Generate \d+ questions focused on)/i.test(text));
            const hasDetails = details.length > 0 || specs.length > 0 || Boolean(entity && audience);
            return <Fragment key={key}>
              <tr id={`structure-section-${key}`} tabIndex={-1}
                className={`border-b scroll-mt-44 hover:bg-muted/35 ${expanded === key ? "bg-primary/5" : ""}`}>
                <td className="py-1.5 tabular-nums text-muted-foreground">{index + 1}</td>
                <th scope="row" className="px-1 py-1.5 text-start font-medium">
                  <span className="flex items-center gap-2">
                    <Icon aria-hidden="true" className="hidden size-4 shrink-0 text-primary sm:block" />
                    <bdi className="break-words">{title}</bdi>
                  </span>
                </th>
                <td className="break-words px-1 py-1.5 text-xs text-muted-foreground"><bdi>{entity || audience}</bdi></td>
                <td className="px-1 py-1.5">
                  <input type="number" min={1} max={maxQuestions}
                    aria-label={tr(`Planned question count for ${title}`, `عدد الأسئلة المخططة لقسم ${title}`)}
                    data-testid={`planned-question-count-${page.id}`}
                    value={countFor(page)} aria-invalid={!validCount(countFor(page))}
                    onChange={event => {
                      const value = event.target.value;
                      setCounts(current => ({ ...current, [String(page.id)]: value }));
                      setConfirmReduction(false);
                    }}
                    disabled={disabled || saving || !onSave || !page.id || !brief}
                    className="h-8 w-full rounded-md border border-input bg-background px-1.5 text-center text-sm tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary aria-[invalid=true]:border-destructive"
                  />
                </td>
                <td className="py-1.5 text-end">
                  {hasDetails && <Button type="button" variant="ghost" size="icon" className="size-8" aria-expanded={expanded === key}
                    aria-controls={expanded === key ? `section-detail-${key}` : undefined}
                    aria-label={tr(`Details for ${title}`, `تفاصيل ${title}`)}
                    onClick={() => setExpanded(expanded === key ? undefined : key)}>
                    <ChevronDown aria-hidden="true" className={`size-4 text-primary ${expanded === key ? "rotate-180" : ""}`} />
                  </Button>}
                </td>
              </tr>
              {expanded === key && hasDetails && <tr id={`section-detail-${key}`} className="border-b bg-muted/25">
                <td colSpan={5} className="space-y-2 px-3 py-3 text-sm">
                  {entity && audience && <p dir="auto" className="text-muted-foreground">{audience}</p>}
                  {details.map(line => <p key={line} dir="auto">{line}</p>)}
                  {specs.length > 0 && <ul className="divide-y">
                    {specs.map((spec, position) => <li key={spec.spec_id} id={`structure-field-${spec.spec_id}`} tabIndex={-1}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm px-1 py-1.5 focus:bg-primary/10 focus:outline-none">
                      <span className="text-xs tabular-nums text-muted-foreground">{position + 1}</span>
                      <bdi>{sectionText(spec.intent, language) || tr("Planned question", "سؤال مخطط")}</bdi>
                      {(spec.required || spec.source_question || protectedIds.has(spec.spec_id)) &&
                        <span className="text-xs text-muted-foreground">{tr("Protected", "محمي")}</span>}
                    </li>)}
                  </ul>}
                </td>
              </tr>}
            </Fragment>;
          })}
        </tbody>
      </table>
      {pages.length > 6 && !showAll && <p className="text-xs text-muted-foreground">
        {tr(`Showing 6 of ${pages.length} sections`, `عرض 6 من ${pages.length} قسماً`)}
      </p>}
      {hierarchy.length > 1 && <details className="rounded-lg border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">{tr("How are the survey records linked?", "كيف ترتبط بيانات الاستمارة؟")}</summary>
        <ol aria-label={tr("Planned entity hierarchy", "تسلسل الكيانات المخطط")} className="mt-2 flex flex-wrap items-center gap-2">
          {hierarchy.map((level, index) => <li key={level} className="flex items-center gap-2">
            {index > 0 && (language === "ar" ? <ArrowLeft aria-hidden="true" className="size-4 text-primary" /> : <ArrowRight aria-hidden="true" className="size-4 text-primary" />)}
            <bdi className="rounded-md border border-primary/20 bg-primary/5 px-3 py-1.5 font-medium">{getText(entityNames[level] ?? level, language)}</bdi>
          </li>)}
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">{tr("Planned collection sequence. Repeated collection groups require runtime support.", "تسلسل الجمع المخطط. تتطلب مجموعات السجلات المتكررة دعماً في التشغيل.")}</p>
      </details>}

      {reductions.length > 0 && countsValid && <div role="status" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <p className="font-medium">{protectedRemoval.length
          ? tr("This reduction would remove protected fields.", "سيؤدي هذا التخفيض إلى حذف حقول محمية.")
          : tr("Review the impact of this reduction.", "راجع أثر تخفيض عدد الأسئلة.")}</p>
        {removed.length > 0 && <p>{removed.map(spec => sectionText(spec.intent, language)).filter(Boolean).join(language === "ar" ? "، " : ", ")}</p>}
        {affectedIndicators.length > 0 && <p>{tr("Affected indicators", "المؤشرات المتأثرة")} · {affectedIndicators.map(item =>
          getText(item.localized_label ?? item.label, language)).join(language === "ar" ? "، " : ", ")}</p>}
        {!protectedRemoval.length && <label className="flex items-center gap-2">
          <input type="checkbox" checked={confirmReduction} onChange={event => setConfirmReduction(event.target.checked)} />
          {tr("Apply this reduction and recalculate coverage.", "طبّق هذا التخفيض وأعد حساب التغطية.")}
        </label>}
      </div>}

      {suggestsLeaveBranch && !hasAcceptedBranch && onSave && (
        <div role="group" aria-label={tr("AI planning suggestion", "اقتراح التخطيط الذكي")} className="mt-5 rounded-lg border border-blue-200 bg-blue-50/60 p-4">
          <p className="text-sm font-semibold text-blue-950">{tr("Ask about returning from parental leave", "اسأل عن العودة من إجازة الوالدية")}</p>
          <p className="mt-1 text-sm text-blue-900">{tr("Add a follow-up section for respondents who have taken parental leave.",
          "أضف قسم متابعة للمستجيبين الذين أخذوا إجازة الوالدية.")}</p>
          {branchChoice === "pending" ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={disabled || saving} onClick={() => setBranchChoice("accepted")}>{tr("Accept suggestion", "قبول الاقتراح")}</Button>
              <Button type="button" size="sm" variant="outline" disabled={disabled || saving} onClick={() => setBranchChoice("dismissed")}>{tr("Dismiss suggestion", "استبعاد الاقتراح")}</Button>
            </div>
          ) : (
            <p role="status" className="mt-3 text-sm font-medium text-blue-950">
              {branchChoice === "accepted"
                ? tr("Save the plan to add this branch.", "احفظ الخطة لإضافة المسار.")
                : dirty ? tr("Save to dismiss this suggestion.", "احفظ لاستبعاد الاقتراح.")
                  : tr("Suggestion dismissed.", "تم استبعاد الاقتراح.")}
            </p>
          )}
        </div>
      )}

      {dirty && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={save} disabled={disabled || saving || !onSave || !countsValid || protectedRemoval.length > 0 || (reductions.length > 0 && !confirmReduction)}>
            {saving ? tr("Saving plan changes…", "جارٍ حفظ التغييرات…") : tr("Save plan changes", "حفظ تغييرات الخطة")}
          </Button>
          <span className="text-sm text-muted-foreground">{tr("Review updated coverage after saving.", "راجع التغطية المحدّثة بعد الحفظ.")}</span>
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </section>
  );
}

export function BlueprintReview({ plan, onApprove, onRetry, onReject, onReviseStructure: saveStructure, reviewLanguage, onReviewLanguageChange, prompt, threadId, isRejecting = false, isApproving = false, attachedFile = null }: BlueprintReviewProps) {
  // State for reject feedback dialog
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [languageDecision, setLanguageDecision] = useState<{ version?: number; resolution: LanguageConflictResolution }>();
  const [structureDirty, setStructureDirty] = useState(false);
  const [draftQuestionCount, setDraftQuestionCount] = useState<number>();
  const [view, setView] = useState<string>();
  const [coverageFocus, setCoverageFocus] = useState<{ targetId: string }>();
  const [fieldTarget, setFieldTarget] = useState<{ id: string }>();
  const [reviewApproval, setReviewApproval] = useState(false);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  const approvalTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    workspaceHeading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [threadId]);
  useEffect(() => {
    if (!coverageFocus) return;
    const target = document.getElementById(coverageFocus.targetId) ?? document.getElementById("review-coverage");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [coverageFocus]);
  const [sectorDecisionSaving, setSectorDecisionSaving] = useState(false);
  const [sectorDecisionError, setSectorDecisionError] = useState(false);

  const [coverageRevision, setCoverageRevision] = useState<CoverageRevisionRequest>();
  const openRejectWithFeedback = (feedback: string, revision?: CoverageRevisionRequest) => {
    if (onReject && threadId) {
      setRejectFeedback(feedback);
      setCoverageRevision(revision);
      setShowRejectDialog(true);
    }
  };

  // Handle reject button click - open dialog
  const handleRejectClick = () => {
    if (onReject && threadId) {
      setCoverageRevision(undefined);
      setShowRejectDialog(true);
    } else {
      // Fallback to onRetry if onReject is not provided (legacy mode)
      onRetry();
    }
  };

  // Handle reject dialog submit
  const handleRejectSubmit = () => {
    if (rejectFeedback.trim() && onReject) {
      onReject(rejectFeedback.trim(), coverageRevision);
      setShowRejectDialog(false);
      setRejectFeedback("");
    }
  };

  const savedResponse = isPlannerResponse(plan) ? plan : undefined;
  const researchThread = threadId ?? savedResponse?.thread_id;
  const research = usePlanResearch(savedResponse?.plan, researchThread, savedResponse?.version, prompt, structureDirty);
  const activity = usePreparationActivity(researchThread, savedResponse?.version ?? savedResponse?.plan?.version,
    !savedResponse || isApproving || isRejecting || savedResponse.approval_status === "approved" ? undefined :
      reviewApproval ? "approval_ms" : structureDirty ? "editing_ms" : "review_ms");
  const onReviseStructure = saveStructure && ((revision: SurveyPlanStructureRevision) => {
    const preparation_activity = activity.snapshot();
    activity.stop();
    return saveStructure({ ...revision, preparation_activity });
  });

  // Handle planner API response format
  if (isPlannerResponse(plan)) {
    const plannerPlan = plan;
    // Handle both normalized (plan.plan) and wrapped (plan.data.plan) response structures
    const planData = plannerPlan.plan || (plannerPlan as any).data?.plan;
    // Determine user language preference for bilingual text extraction
    const indicatorData = (planData as any)?.indicator_coverage;
    const indicators: IndicatorGroup[] = Array.isArray(indicatorData) ? indicatorData : [];
    const languageConflict = (planData as any)?.conflict_resolution?.language_conflict;
    const arabicBrief = /[\u0621-\u064a]/.test(prompt || "");
    const userLang = reviewLanguage ?? getUserLanguagePreference(planData?.language || "en",
      planData?.language === "both" &&
      (languageConflict?.settings_language === "ar" || arabicBrief || document.documentElement.lang === "ar") ? "ar" : undefined);
    const promotionCoverage = (planData as any)?.promotion_coverage;
    const interviewTiming = (planData as any)?.interview_timing;
    const arabicIndicatorReview = userLang === "ar";
    const normalizedPrompt = prompt?.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660));
    const suppliedTarget = normalizedPrompt?.match(/(?:هدف|اختصر|مدة|target|shorten).{0,28}?(\d{1,3})\s*(?:دقيق|min)/i);
    const isStagedReview = planData?.review_stages === true;
    const approveLabel = arabicIndicatorReview ? (isStagedReview ? "اعتماد الهيكل" : "اعتماد الخطة وتوليد الأسئلة")
      : isStagedReview ? "Approve structure" : "Approve & Build Survey";
    const approvingLabel = arabicIndicatorReview ? "جارٍ الاعتماد…" : isStagedReview ? "Approving structure..." : "Approving...";

    const hasLanguageConflict = Boolean(languageConflict?.detected && !languageConflict?.resolution);
    const planVersion = plannerPlan.version ?? planData?.version;
    const languageResolution = languageDecision?.version === planVersion ? languageDecision?.resolution : null;
    const bilingualConfirmed = languageConflict?.confirmation_required &&
      (languageConflict.resolution === "use_bilingual" || languageResolution === "use_bilingual");
    const showLanguageConflict = hasLanguageConflict && !bilingualConfirmed;
    const openDecisions = Array.isArray((planData as any)?.open_decisions)
      ? ((planData as any).open_decisions as any[])
      : [];
    const requirementCoverage = Array.isArray((planData as any)?.requirement_coverage)
      ? ((planData as any).requirement_coverage as any[])
      : [];
    const baselineRequirements = ((planData as any)?.census_baseline?.prompt_requirements ?? [])
      .filter((item: any) => ["unresolved_decision", "runtime_limitation"].includes(item.status));
    const classifiedRequirements = requirementCoverage.filter(row =>
      row.requires_client_confirmation || row.requires_external_integration || row.status === "needs_clarification");
    const researcherRequirements = classifiedRequirements.length ? classifiedRequirements : baselineRequirements;
    const briefUnassessed = (planData as any)?.census_baseline?.brief_assessment?.status === "unavailable";
    const workbookBaseline = (planData as any)?.census_baseline;
    const sourceWorkbook = Boolean(workbookBaseline?.workbook_fields);
    const compatibility = workbookBaseline?.compatibility_proposal;
    const workbookQuestions = ((planData?.pages ?? []) as PlanPage[]).flatMap(page => page.question_specs ?? []);
    const choiceLabels = (id: string) => {
      const field = workbookQuestions.find(question => question.spec_id === id) as any;
      const source = field?.source_question;
      return Object.fromEntries((source?.options ?? []).map((option: any, i: number) => [
        source.option_ids_by_label?.[option.ar] ?? String(i + 1), getText(option, userLang),
      ])) as Record<string, string>;
    };
    const buildingLabels = compatibility ? choiceLabels("census-14") : {};
    const unitLabels = compatibility ? choiceLabels("census-27") : {};
    const workbookRevision = workbookBaseline?.coverage_revision;
    const coverageGaps = requirementCoverage.filter((row) =>
      row?.kind !== "language" && (!sourceWorkbook || row.builder_can_resolve === true)
      && ["missing", "insufficient", "descriptive_only", "needs_clarification"].includes(String(row?.status || ""))
    );
    const gapIds = new Set(coverageGaps.map(row => row.id));
    const reviewedRequirements = requirementCoverage.filter(row => row?.kind === "question" && row.id && !gapIds.has(row.id));
    const languageBlocksApprove = hasLanguageConflict && !languageResolution;
    const coverageBlocksApprove = !isStagedReview && coverageGaps.length > 0;

    const reviseCoverage = (gaps: any[]) => {
      const heading = userLang === "ar" ? "طبّق التصحيحات التالية على الخطة:" : "Apply these plan corrections:";
      const lines = gaps.map(gap => [getText(gap.label, userLang), getText(gap.recommended_resolution, userLang)]
        .filter(Boolean).join(" — "));
      openRejectWithFeedback([heading, ...lines.map(line => `- ${line}`)].join("\n"),
        sourceWorkbook ? { expected_version: plannerPlan.version ?? 1, requirement_ids: gaps.map(gap => gap.id) } : undefined);
    };

    // Safety check: ensure plan has pages
    if (!planData || !planData.pages || !Array.isArray(planData.pages) || planData.pages.length === 0) {
      console.error("BlueprintReview: Invalid planner plan structure", plan);
      return (
        <div className="space-y-6 animate-in fade-in duration-500">
          <div className="bg-red-50 border border-red-200 rounded-xl p-6">
            <h2 className="text-2xl font-display font-bold text-red-600 mb-2">
              Invalid Plan Structure
            </h2>
            <p className="text-muted-foreground mb-4">
              The generated plan does not have the expected structure. Please try regenerating.
            </p>
            <p className="text-xs text-muted-foreground font-mono bg-white p-2 rounded">
              {JSON.stringify(plan, null, 2).substring(0, 500)}
            </p>
            <Button variant="outline" onClick={onRetry} className="gap-2 mt-4">
              <RotateCcw className="w-4 h-4" /> Re-Generate
            </Button>
          </div>
        </div>
      );
    }

    const unresolvedDecisions = openDecisions.filter((decision) => (decision?.status || "unresolved") === "unresolved");
    const tr = (en: string, ar: string) => userLang === "ar" ? ar : en;
    const reviewTitle = getText(planData.title, userLang);
    const titleParts = reviewTitle.split(/\s*\/\s*/);
    const localizedTitle = titleParts.length === 2
      && titleParts.some(part => /[\u0621-\u064a]/.test(part))
      && titleParts.some(part => /^[\u0000-\u007f]+$/.test(part))
      ? titleParts.find(part => /[\u0621-\u064a]/.test(part) === arabicIndicatorReview)
      : reviewTitle;
    const questionLabels = new Map<string, string>();
    const questionSections = new Map<string, string>();
    for (const page of planData.pages) {
      for (const spec of page.question_specs ?? []) {
        if (spec.spec_id) {
          questionLabels.set(spec.spec_id, getText(spec.intent, userLang));
          if (page.id) questionSections.set(spec.spec_id, page.id);
        }
      }
    }
    const milestones = isStagedReview && Array.isArray(planData.milestones)
      ? planData.milestones.map((item: any) => milestoneText(item, userLang)).filter(Boolean) : [];
    const rules = Array.isArray(planData.rule_planning?.rule_opportunities) ? planData.rule_planning.rule_opportunities : [];
    const indicatorFindings = structureDirty ? [] : groupIndicatorFindings(indicators, userLang);
    const knownFindingLabels = new Set(indicatorFindings.flatMap(item => [item.title, item.label])
      .map(label => label.normalize("NFKC").trim().toLocaleLowerCase()));
    const findings = !structureDirty && research?.status === "ready" ? research.opportunities.filter(item =>
      !knownFindingLabels.has(getText(item.title, userLang).normalize("NFKC").trim().toLocaleLowerCase())) : [];
    const researchRisks = findings.filter(item => researchPlacement(item) === "risk");
    const researchLimitations = findings.filter(item => researchPlacement(item) === "limitation");
    const researchOptimizations = findings.filter(item => researchPlacement(item) === "optimization");
    const hasCoverage = Boolean(indicators?.length || promotionCoverage || requirementCoverage.length ||
      unresolvedDecisions.length || showLanguageConflict || bilingualConfirmed || planData.census_baseline?.prompt_requirements?.length ||
      researchRisks.length || researchLimitations.length);
    const views = [
      ...(hasCoverage ? [{ id: "coverage", label: tr("Research coverage", "التغطية البحثية") }] : []),
      { id: "structure", label: tr("Survey structure", "هيكل الاستمارة") },
      ...(rules.length ? [{ id: "rules", label: tr("Rules and logic", "قواعد الظهور والتحقق") }] : []),
      ...(rules.length && planData.pages.some((page: any) => page.section_brief?.audience)
        ? [{ id: "journey", label: tr("Respondent journey", "مسار المستجيب") }] : []),
    ];
    const activeView = views.some(item => item.id === view) ? view : views[0].id;
    const indicatorDecisionCount = indicatorFindings.filter(item => item.kind === "decision").length;
    const languageOnlyFinding = languageBlocksApprove && !coverageGaps.length && !unresolvedDecisions.length;
    const attentionCount = unresolvedDecisions.length + coverageGaps.length + indicatorDecisionCount
      + (languageBlocksApprove ? 1 : 0);
    const approvalAlreadyComplete = plannerPlan.approval_status === "approved" && !isStagedReview;
    const structureAlreadyApproved = isStagedReview && ["structure_approved", "detail", "detail_approved"].includes(String(planData?.generation_stage || ""));

    const openCoverage = (targetId = "needs-attention-title") => {
      setView("coverage");
      setCoverageFocus({ targetId });
    };
    const focusElement = (elementId: string) => {
      requestAnimationFrame(() => {
        const target = document.getElementById(elementId);
        if (target instanceof HTMLElement) {
          if (target instanceof HTMLDetailsElement) target.open = true;
          let ancestor = target.parentElement;
          while (ancestor) {
            if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
            ancestor = ancestor.parentElement;
          }
        }
        target?.scrollIntoView({ block: "center" });
        if (target instanceof HTMLElement) target.focus({ preventScroll: true });
      });
    };
    const navigateImpact = (action: Omit<import("@/lib/researchImpact").ImpactAction, "label">) => {
      if (action.kind === "review_requirement") {
        setView("coverage");
        const requirementTarget = action.requirementId ? `research-req-${action.requirementId}` : "researcher-requirements";
        if (document.getElementById(requirementTarget)) {
          focusElement(requirementTarget);
        } else {
          const target = action.fieldIds?.find(id => questionSections.has(id)) ?? action.sectionId;
          if (target) {
            setView("structure");
            setFieldTarget({ id: target });
          } else openCoverage();
        }
        return;
      }
      if (action.kind === "review_decision") {
        setView("coverage");
        const decisionTarget = action.decisionId ? `research-decision-${action.decisionId}` : "";
        const requirementFallback = action.decisionId ? `research-req-${action.decisionId}` : "";
        const target = [decisionTarget, requirementFallback, "needs-attention-title", "researcher-requirements"]
          .find(candidate => candidate && document.getElementById(candidate))
          ?? (action.sectionId ? `structure-section-${action.sectionId}` : "review-coverage");
        if (target.startsWith("structure-section-") || target === "review-structure") setView("structure");
        focusElement(target);
        return;
      }
      if (action.kind === "review_fields" || action.kind === "review_structure") {
        setView("structure");
        const target = action.fieldIds?.find(id => questionSections.has(id)) ?? action.sectionId;
        if (target) setFieldTarget({ id: target });
        else focusElement("review-structure");
        return;
      }
      openCoverage();
    };
    const reviseResearchInput = onReviseStructure && plannerPlan.version != null &&
      !approvalAlreadyComplete && !structureDirty && !isApproving
      ? (field_id: string, followup = false) => onReviseStructure({
        ...(followup ? { research_followup_field_id: field_id } : { indicator_restore: { field_id, version: plannerPlan.version! } }),
        question_counts: Object.fromEntries(planData.pages.map((page: PlanPage) => [
          page.id, page.section_brief?.question_count ?? page.question_specs?.length,
        ])),
      })
      : undefined;
    const timingLabel = getText(planData.estimated_completion_time, userLang);
    const complexityFlags = new Set(research?.fieldwork?.complexity_field_ids.filter(id => questionSections.has(id))).size;
    const nextPreparationAction = approvalAlreadyComplete || structureAlreadyApproved ? undefined :
      structureDirty ? {
        label: tr("Open pending edits", "افتح التعديلات المعلّقة"),
        run: () => navigateImpact({ kind: "review_structure" }),
      } : languageBlocksApprove ? {
        label: tr("Open language decision", "افتح قرار اللغة"),
        run: () => openCoverage("review-language-decision"),
      } : attentionCount || researcherRequirements.length || indicatorFindings.length ? {
        label: tr("Open research findings", "افتح الملاحظات البحثية"),
        run: () => openCoverage(document.getElementById("needs-attention-title") ? undefined : "researcher-requirements"),
      } : {
        label: tr("Review planned sections", "راجع الأقسام المخططة"),
        run: () => navigateImpact({ kind: "review_structure" }),
      };

    return (
      <div data-preparation-activity dir={arabicIndicatorReview ? "rtl" : "ltr"} lang={userLang} className="mx-auto max-w-6xl space-y-3 text-start">
        <header className="space-y-1 rounded-xl border bg-card p-3 sm:px-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-primary">{tr("Survey planning workspace", "مراجعة خطة الاستمارة")}</p>
              {planData.language === "both" && onReviewLanguageChange && <Button type="button" size="sm" variant="ghost" className="h-7"
                lang={userLang === "ar" ? "en" : "ar"}
                onClick={() => onReviewLanguageChange(userLang === "ar" ? "en" : "ar")}>
                {tr("العربية", "English")}
              </Button>}
            </div>
            <h2 ref={workspaceHeading} tabIndex={-1} className="mt-1 break-words text-2xl font-semibold outline-none"><bdi>{localizedTitle}</bdi></h2>
            <p className="text-sm text-muted-foreground">
              {plannerPlan.version != null && <span>{tr("Version", "الإصدار")} {plannerPlan.version}</span>}
              <span>{plannerPlan.version != null && " · "}{approvalAlreadyComplete || structureAlreadyApproved
                ? tr("Approved", "معتمدة") : tr("Awaiting review", "بانتظار المراجعة")}</span>
            </p>
          </div>
          {getText(planData.primary_objective, userLang) && <details className="text-sm">
            <summary className="cursor-pointer font-medium">{tr("Objective and audience", "الهدف والفئة المستهدفة")}</summary>
            <p dir="auto" className="mt-1">{getText(planData.primary_objective, userLang)}</p>
            {getText(planData.target_audience, userLang) && <p dir="auto" className="mt-1 text-muted-foreground">{getText(planData.target_audience, userLang)}</p>}
          </details>}
          {prompt && <details className="text-sm"><summary className="cursor-pointer font-medium">{tr("Original survey prompt", "موجز الاستمارة الأصلي")}</summary>
            <p dir="auto" className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words bg-muted/40 p-3">{prompt}</p>
          </details>}
        </header>
        <dl className={`grid gap-2 ${timingLabel ? "grid-cols-3" : "grid-cols-2"}`}>
          {[
            [tr("Sections", "الأقسام"), planData.pages.length],
            [tr("Planned questions", "الأسئلة المخططة"), Number.isNaN(draftQuestionCount) ? tr("Check counts", "راجع الأعداد") : draftQuestionCount ?? planData.estimated_question_count ??
              planData.pages.reduce((total: number, page: any) => total + (page.section_brief?.question_count ?? page.question_specs?.length ?? 0), 0)],
            ...(timingLabel ? [[interviewTiming ? tr("Full-path estimate", "تقدير المسار الكامل") : tr("Plan time estimate", "الوقت التقديري للخطة"),
              structureDirty ? tr("Pending save", "بانتظار الحفظ") : timingLabel]] : []),
          ].map(([name, value]) => <div key={name} className="min-w-0 rounded-lg border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{name}</dt><dd className="mt-1 break-words text-lg font-semibold">{value}</dd>
          </div>)}
        </dl>
        {attentionCount > 0 && !indicatorFindings.length && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <span>{coverageBlocksApprove
            ? tr("Resolve required coverage gaps before approval.", "عالج فجوات التغطية المطلوبة قبل الاعتماد.")
            : languageOnlyFinding
              ? tr("Confirm the survey language before approval.", "أكّد لغة الاستمارة قبل الاعتماد.")
              : tr("Review decisions that affect calculations before approval.", "راجع القرار الذي يؤثر في الحساب قبل الاعتماد.")}</span>
          <Button type="button" size="sm" variant="outline" aria-controls="review-coverage"
            onClick={() => openCoverage(languageOnlyFinding ? "review-language-decision" : undefined)}>
            {tr("Review findings", "راجع الملاحظات")}
          </Button>
        </div>}
        {structureDirty && <p role="status" className="rounded-md bg-amber-50 p-2 text-sm text-amber-950">
          {tr("Unsaved changes. Save to refresh coverage and timing.", "تغييرات غير محفوظة. احفظ لتحديث التغطية والوقت.")}
        </p>}
        <PreparationProductivity plan={planData} language={userLang} dirty={structureDirty}
          nextAction={nextPreparationAction} complexityFlags={complexityFlags} />
        <ResearchImpact key={JSON.stringify([threadId ?? plannerPlan.thread_id, plannerPlan.version, structureDirty])} plan={planData} version={plannerPlan.version}
          prompt={prompt} threadId={researchThread} language={userLang} dirty={structureDirty} research={research}
          onCoverage={hasCoverage ? () => openCoverage() : undefined} onNavigate={navigateImpact} />
        {views.length > 1 && <nav aria-label={tr("Plan views", "طرق عرض الخطة")} className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
          {views.map(item => <Button key={item.id} type="button" size="sm" variant={activeView === item.id ? "default" : "ghost"}
            aria-pressed={activeView === item.id} aria-controls={`review-${item.id}`} onClick={() => setView(item.id)}>{item.label}</Button>)}
        </nav>}
        <div id="review-coverage" tabIndex={-1} hidden={activeView !== "coverage"} className="space-y-3">
        <ResearchFindings items={researchRisks} language={userLang} onNavigate={navigateImpact}
          heading={tr("Methodological checks", "فحوص منهجية")} />
        <ResearchFindings items={researchLimitations} language={userLang} onNavigate={navigateImpact}
          heading={tr("Runtime limitations", "وظائف غير متاحة حالياً")} />
        <div className={indicators.length > 0 && indicatorFindings.length > 0 ? "grid items-start gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "space-y-3"}>
        {!structureDirty && indicators.length > 0 && <IndicatorReview key={plannerPlan.version} groups={indicators} language={userLang}
          sectionForField={id => {
            const section = planData.pages.find((page: { id?: string }) => page.id === questionSections.get(id));
            return getText(section?.title ?? section?.name, userLang);
          }}
          onRestore={reviseResearchInput} />}
        {indicatorFindings.length > 0 && <section className="rounded-xl border bg-card p-3 sm:p-4" aria-labelledby="indicator-priorities">
          <h3 id="indicator-priorities" className="text-base font-semibold">{tr("Priority decisions", "قرارات تحتاج انتباهك")}</h3>
          {(["decision", "check", "unsupported"] as const).map(kind => {
            const findings = indicatorFindings.filter(item => item.kind === kind);
            if (!findings.length) return null;
            const heading = kind === "decision" ? tr("Researcher decisions", "قرارات الباحث") : kind === "check"
              ? tr("Checks to run", "فحوص مطلوبة") : tr("Unsupported functionality", "وظائف غير مدعومة");
            return <details key={kind} open={kind === "decision"} className="mt-2 rounded-lg border">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{heading} · {new Intl.NumberFormat(userLang).format(findings.length)}</summary>
              <ul className="divide-y border-t px-3">
                {findings.map(finding => <li key={finding.id} className="py-2 text-sm">
                  <details id={`research-decision-${finding.id}`} tabIndex={-1}>
                    <summary className="cursor-pointer font-medium"><bdi>{finding.title}</bdi></summary>
                    <div className="mt-1 space-y-2">
                      {finding.title !== finding.label && <p dir="auto">{finding.label}</p>}
                      {(finding.outputs.length > 1 || finding.outputs[0] !== finding.label) &&
                        <p className="text-xs text-muted-foreground">{tr("Affected outputs", "المخرجات المتأثرة")} · {finding.outputs.map(output => <bdi key={output} className="me-2 inline-block">{output}</bdi>)}</p>}
                      {kind === "decision" && onReject && threadId && !approvalAlreadyComplete && (plannerPlan.attempt ?? 1) <= 3 &&
                        <Button type="button" size="sm" variant="outline" onClick={() => openRejectWithFeedback(
                          [finding.label, finding.outputs.join(" / ")].join("\n")
                        )}>{tr("Review in plan revision", "راجع في تعديل الخطة")}</Button>}
                    </div>
                  </details>
                </li>)}
              </ul>
            </details>;
          })}
        </section>}
        </div>
        {!structureDirty && !requirementCoverage.length && indicators.length > 0 && <p className="text-xs text-muted-foreground">
          {tr("No requirement coverage records are available for this plan.", "لا تتوفر سجلات لتغطية المتطلبات في هذه الخطة.")}
        </p>}
        {(unresolvedDecisions.length > 0 || coverageGaps.length > 0 || workbookRevision || showLanguageConflict) && (
          <section aria-labelledby="needs-attention-title" className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <h3 id="needs-attention-title" tabIndex={-1} className="mb-2 flex scroll-mt-40 items-center gap-2 text-sm font-semibold text-amber-950">
              <AlertTriangle className="h-4 w-4" /> {userLang === "ar" ? "نقاط تحتاج إلى مراجعة" : "Needs attention"}
            </h3>
            <ul className="max-h-56 space-y-2 overflow-y-auto">
              {unresolvedDecisions.map((decision) => (
                <li id={decision?.id ? `research-decision-${decision.id}` : undefined}
                  key={decision?.id || JSON.stringify(decision)}
                  className="flex scroll-mt-40 items-start justify-between gap-3 text-sm text-amber-950" tabIndex={-1}>
                  <span><span className="font-medium">{userLang === "ar" ? "قرار غير محسوم:" : "Unresolved:"}</span> {getText(decision?.question as any, userLang) || decision?.topic || (userLang === "ar" ? "قرار العميل" : "Client decision")}</span>
                  {!sourceWorkbook && onReject && threadId && (
                    <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => openRejectWithFeedback(
                      `Regarding open decision ${decision?.id || ""} (${decision?.topic || ""}): ${getText(decision?.question as any, userLang) || ""}. Keep this as an unresolved client decision; do not invent an official answer. Proposal to preserve: ${getText(decision?.proposal as any, userLang) || ""}.`
                    )}>{userLang === "ar" ? "أضف إلى تعديل الخطة" : "Add to plan revision"}</Button>
                  )}
                </li>
              ))}
              {coverageGaps.map((gap) => {
                const label = getText(gap?.label as any, userLang) || gap?.id || "Requirement";
                return (
                  <li key={gap.id} className="flex items-start justify-between gap-3 text-sm text-amber-950">
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{coverageStatusLabel(gap.status, userLang)}:</span> {label}
                      <span className="mt-1 block text-xs">
                        {gap.status === "descriptive_only"
                          ? tr("The plan mentions this topic, but it does not yet collect an answer you can use in the analysis.", "تذكر الخطة هذا الموضوع، لكنها لا تجمع بعد إجابة قابلة للاستخدام في التحليل.")
                          : gap.status === "needs_clarification"
                            ? tr("Different interpretations could produce answers you cannot compare. Clarify what should be measured and who should answer.", "قد تؤدي التفسيرات المختلفة إلى إجابات لا يمكن مقارنتها. وضّح ما ينبغي قياسه ومن ينبغي أن يجيب.")
                          : gap.assessment_reason ? getText(gap.assessment_reason, userLang)
                          : userLang === "en" && gap.judge_notes
                            ? gap.judge_notes
                            : gap.source_excerpt || tr("Check the inputs and eligibility for this requirement.", "تحقّق من المدخلات والفئة المؤهلة لهذا المتطلب.")}
                        {" "}{isStagedReview
                          ? tr("Resolve it before final approval.", "عالجه قبل الاعتماد النهائي.")
                          : tr("Resolve it to approve the plan.", "عالجه لاعتماد الخطة.")}
                      </span>
                    </span>
                    {onReject && threadId && (
                      <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 text-xs"
                        onClick={() => reviseCoverage([gap])}>{userLang === "ar" ? "أضف إلى تعديل الخطة" : "Add to plan revision"}</Button>
                    )}
                  </li>
                );
              })}
            </ul>

            {showLanguageConflict && (
              <div className="mt-3 border-t border-amber-300/70 pt-3">
                <p id={!languageConflict.confirmation_required ? "review-language-decision" : undefined}
                  tabIndex={-1} className="text-sm text-amber-950">
                  {userLang === "ar" ? (
                    <><span className="font-semibold">تعارض اللغة:</span> يطلب الموجز {languageDisplayName(languageConflict?.brief_requests, userLang)}، بينما تستخدم الإعدادات الحالية <strong>{languageDisplayName(languageConflict?.settings_language || planData.language, userLang)}</strong>. {languageConflict.confirmation_required ? "أكّد استخدام اللغتين قبل الاعتماد." : "اختر أحد الخيارين قبل الاعتماد."}</>
                  ) : (
                    <><span className="font-semibold">Language conflict:</span> the brief requests {languageDisplayName(languageConflict?.brief_requests)}, while the current settings use <strong>{languageDisplayName(languageConflict?.settings_language || planData.language)}</strong>. {languageConflict.confirmation_required ? "Confirm both languages before approving." : "Choose one before approving."}</>
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {!languageConflict.confirmation_required && <Button
                    type="button"
                    size="sm"
                    variant={languageResolution === "keep_settings" ? "default" : "outline"}
                    onClick={() => setLanguageDecision({ version: planVersion, resolution: "keep_settings" })}
                  >{userLang === "ar" ? `الإبقاء على ${languageDisplayName(languageConflict?.settings_language, userLang)} فقط` : `Keep ${languageDisplayName(languageConflict?.settings_language)} only`}</Button>}
                  <Button
                    id={languageConflict.confirmation_required ? "review-language-decision" : undefined}
                    type="button"
                    size="sm"
                    variant={languageConflict.confirmation_required ? "default" : "outline"}
                    onClick={() => {
                      if (languageConflict.confirmation_required) {
                        setLanguageDecision({ version: planVersion, resolution: "use_bilingual" });
                        openCoverage("review-language-confirmed");
                      } else {
                        openRejectWithFeedback("The brief explicitly requests Arabic and English. Regenerate the plan with language=both (bilingual). Do not keep a monolingual plan.");
                      }
                    }}
                  >{languageConflict.confirmation_required
                    ? (userLang === "ar" ? "أكّد استخدام العربية والإنجليزية" : "Confirm Arabic and English")
                    : (userLang === "ar" ? "استخدام العربية والإنجليزية (رفض وإعادة التوليد)" : "Use Arabic + English (Reject & regenerate)")}</Button>
                </div>
              </div>
            )}

            {workbookRevision && (
              <p role="status" className="mt-3 text-sm text-amber-950">
                {tr("Coverage revision", "تعديل التغطية")} · {(workbookRevision.changed_field_ids ?? workbookRevision.restored_field_ids).length} {tr("fields updated", "حقول حُدّثت")} · {workbookRevision.resolved_requirement_ids?.length ?? 0} {tr("requirements resolved", "متطلبات عولجت")} · {workbookRevision.unresolved.length} {tr("coverage gaps remaining", "فجوات تغطية متبقية")} · {workbookRevision.client_decisions.length} {tr("client decisions", "قرارات للعميل")} · {workbookRevision.runtime_dependencies.length} {tr("runtime dependencies", "متطلبات مرتبطة ببيئة التشغيل")}
              </p>
            )}
            {coverageGaps.length > 1 && onReject && threadId && (
              <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => reviseCoverage(coverageGaps)}>
                {userLang === "ar" ? "أضف جميع الفجوات إلى تعديل الخطة" : "Add all gaps to plan revision"}
              </Button>
            )}
          </section>
        )}

        {bilingualConfirmed && (
          <p id="review-language-confirmed" role="status" tabIndex={-1}
            className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-950">
            {tr("Survey language confirmed: Arabic and English.", "تم تأكيد لغة الاستمارة: العربية والإنجليزية.")}
          </p>
        )}

        {reviewedRequirements.length > 0 && <details className="space-y-2 rounded-lg border bg-card p-3">
          <summary className="cursor-pointer font-medium">{tr("Research objective inputs", "مدخلات أهداف البحث")}</summary>
          {reviewedRequirements.map(row => <details key={row.id} id={"research-req-" + row.id} tabIndex={-1} className="rounded-md border p-2 text-sm">
            <summary className="cursor-pointer">
              <bdi>{getText(row.label, userLang) || row.source_excerpt || row.id}</bdi>
              {" · "}{coverageStatusLabel(row.status, userLang)}
            </summary>
            {row.source_excerpt && <p dir="auto" className="mt-2 text-muted-foreground">{row.source_excerpt}</p>}
            {row.judge_notes && <p dir="auto" className="mt-2">{row.judge_notes}</p>}
            {Array.isArray(row.plan_refs) && <ul className="mt-2 list-inside list-disc">
              {row.plan_refs.filter((ref: any) => ref?.kind === "question_spec" && questionLabels.has(ref.spec_id))
                .map((ref: any, index: number) => <li key={index}>
                  <bdi>{questionLabels.get(ref.spec_id)}</bdi>{" · "}
                  <bdi>{getText(planData.pages.find((page: PlanPage) => page.id === questionSections.get(ref.spec_id))?.title, userLang)}</bdi>
                </li>)}
            </ul>}
          </details>)}
        </details>}
        {promotionCoverage && (
          <section dir={userLang === "ar" ? "rtl" : "ltr"} aria-label={userLang === "ar" ? "تغطية الهدف البحثي" : "Research objective coverage"} className="rounded-xl border bg-card p-4 text-sm space-y-3">
            <h3 className="font-semibold">{userLang === "ar" ? "مقارنة تجارب الترقية حسب القطاع" : "Compare promotion experiences by sector"}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md bg-muted/40 p-3">
                <p className="font-medium">{userLang === "ar" ? "تجربة الترقية" : "Promotion experience"}</p>
                {promotionCoverage.promotion_fields.length
                  ? promotionCoverage.promotion_fields.map((field: any) => <p key={field.id}>{getText(field.label, userLang)}</p>)
                  : <p>{userLang === "ar" ? "يلزم سؤال عن تجربة الترقية." : "A promotion experience question is needed."}</p>}
              </div>
              <div className="rounded-md bg-muted/40 p-3">
                <p className="font-medium">{userLang === "ar" ? "قطاع العمل لجميع الموظفين" : "Employment sector for all employees"}</p>
                {promotionCoverage.sector_fields.map((field: any) => (
                  <p key={field.id}>{getText(field.label, userLang)} · {field.population === "managers"
                    ? (userLang === "ar" ? "المديرون فقط" : "Managers only")
                    : (userLang === "ar" ? "جميع الموظفين" : "All employees")}</p>
                ))}
                <p>{userLang === "ar"
                  ? { missing: "لا يوجد سؤال عن قطاع العمل.", managers_only: "يُسأل المديرون فقط، لذلك لا يمكن مقارنة تجارب بقية الموظفين حسب القطاع.", covered: "قطاع العمل متاح لجميع الموظفين." }[promotionCoverage.sector_status as string]
                  : { missing: "Employment sector is missing.", managers_only: "Only managers report sector, so other employees cannot be compared by sector.", covered: "Sector is collected for all employees." }[promotionCoverage.sector_status as string]}</p>
              </div>
            </div>
            {promotionCoverage.decision === "dismissed" && <p role="status">{userLang === "ar" ? "تم تجاهل الاقتراح" : "Suggestion dismissed"}</p>}
            {promotionCoverage.decision === "accepted" && <p role="status">{userLang === "ar" ? "تم قبول الاقتراح" : "Suggestion accepted"}</p>}
            {promotionCoverage.decision === "pending" && promotionCoverage.sector_status !== "covered" && onReviseStructure && (
              <div className="flex flex-wrap gap-2">
                {(["accepted", "dismissed"] as const).map(decision => (
                  <Button key={decision} type="button" variant={decision === "accepted" ? "default" : "outline"}
                    disabled={sectorDecisionSaving || structureDirty || isApproving}
                    onClick={async () => {
                      setSectorDecisionSaving(true);
                      setSectorDecisionError(false);
                      try {
                        await onReviseStructure({
                          question_counts: Object.fromEntries(planData.pages.map((section: any) => [
                            section.id, section.section_brief?.question_count ?? section.question_specs?.length,
                          ])),
                          promotion_sector_decision: decision,
                        });
                      } catch {
                        setSectorDecisionError(true);
                      } finally {
                        setSectorDecisionSaving(false);
                      }
                    }}>
                    {userLang === "ar" ? (decision === "accepted" ? "اسأل جميع الموظفين عن القطاع" : "تجاهل الاقتراح")
                      : (decision === "accepted" ? "Ask all employees about sector" : "Dismiss suggestion")}
                  </Button>
                ))}
              </div>
            )}
            {sectorDecisionError && <p role="alert">{userLang === "ar" ? "تعذر حفظ القرار. حاول مرة أخرى." : "Could not save the decision. Try again."}</p>}
          </section>
        )}
        {briefUnassessed && <p role="status" className="text-sm text-muted-foreground">
          {tr("The brief could not be assessed automatically. Review the workbook plan and its open requirements.",
              "تعذّر تقييم الموجز آلياً. راجع خطة المصنف والمتطلبات المفتوحة.")}
          {!approvalAlreadyComplete && <Button type="button" variant="ghost" onClick={onRetry}>
            {tr("Retry assessment with the original brief", "أعد تقييم الموجز الأصلي")}
          </Button>}
        </p>}
        {compatibility?.pairs?.length > 0 && <details className="rounded-lg border bg-card p-3">
          <summary className="cursor-pointer font-medium">
            {tr("Proposed building-to-unit compatibility", "مصفوفة مقترحة لتوافق أنواع المباني والوحدات")}
          </summary>
          <p className="my-2 text-sm text-muted-foreground">
            {tr("Source workbook mapping. Client approval is required before enforcing these pairs.",
              "الجدول من المصنف المرجعي. يلزم اعتماد العميل قبل تطبيقه.")}
          </p>
          <table className="w-full text-start text-sm">
            <thead><tr>
              <th className="p-2 text-start">{tr("Building type", "نوع المبنى")}</th>
              <th className="p-2 text-start">{tr("Compatible unit types", "أنواع الوحدات المتوافقة")}</th>
            </tr></thead>
            <tbody>{compatibility.pairs.map((row: { building_id: string; unit_ids: string[] }) => {
              return <tr key={row.building_id} className="border-t">
                <th scope="row" className="p-2 text-start font-medium">{buildingLabels[row.building_id]}</th>
                <td className="p-2">{row.unit_ids.map(id => unitLabels[id]).filter(Boolean).join(userLang === "ar" ? "، " : ", ")
                  || tr("No units listed", "لا توجد وحدات مدرجة")}</td>
              </tr>;
            })}</tbody>
          </table>
        </details>}
        {researcherRequirements.length > 0 && <details id="researcher-requirements" className="rounded-lg border bg-card p-3">
          <summary className="cursor-pointer font-medium">{tr("Researcher decisions and system limits", "أسئلة الباحث وحدود التنفيذ")}</summary>
          <ul className="mt-2 divide-y">{researcherRequirements.map((item: any) =>
            <li id={item.id ? `research-req-${item.id}` : undefined} key={item.id} tabIndex={-1}
              className="scroll-mt-40 py-2 text-sm">
              <strong>{["unresolved_decision", "needs_decision"].includes(item.status) ? tr("Researcher decision", "قرار للباحث")
                : item.status === "needs_clarification" ? tr("Assessment needs review", "التقييم يحتاج إلى مراجعة")
                : tr("Runtime limitation", "حدّ في التشغيل")}</strong>
              <span> · {getText(item.label, userLang)}</span>
              {(item.recommended_resolution || item.note) && <p className="text-muted-foreground">
                {getText(item.recommended_resolution || item.note, userLang)}</p>}
            </li>)}</ul>
        </details>}
        </div>
        {(approvalAlreadyComplete || structureAlreadyApproved) && (
          <p role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
            {structureAlreadyApproved ? tr("The structure has already been approved. Continue in the detail review.", "تم اعتماد الهيكل. تابع مراجعة التفاصيل.") : tr("This plan has already been approved.", "تم اعتماد هذه الخطة.")}
          </p>
        )}

        <div id="review-structure" tabIndex={-1} hidden={activeView !== "structure"} className="space-y-3">
          {[{ heading: tr("Output indicators", "مؤشرات المخرجات"), values: planData.output_indicators },
            { heading: tr("Inclusion checklist", "قائمة التحقق من الشمول"), values: planData.inclusion_checklist }].map(({ heading, values }) =>
            Array.isArray(values) && values.length > 0 && <details key={heading} className="rounded-lg border bg-card p-3">
              <summary className="cursor-pointer font-medium">{heading}</summary>
              <ul className="mt-2 list-disc ps-5 text-sm">{getTextArray(values, userLang).map((value, index) =>
                <li key={index}>{value}</li>)}</ul>
            </details>)}
          <PlanStructureEditor
              planData={planData}
              language={userLang}
              fieldTarget={fieldTarget}
              threadId={threadId}
              prompt={prompt}
              onSave={onReviseStructure}
              onDirtyChange={setStructureDirty}
              onCountChange={setDraftQuestionCount}
              disabled={Boolean(isApproving || plannerPlan.approval_status === "approved")}
          />
          {milestones.length > 0 && <details className="rounded-lg border bg-card px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium">{tr("Survey milestones", "مواعيد الاستمارة")}</summary>
            <ul className="mt-2 list-disc space-y-1 ps-5">{milestones.map((item: string, index: number) =>
              <li key={index} dir="auto">{item}</li>)}</ul>
          </details>}
        </div>
        {rules.length > 0 && <section id="review-rules" hidden={activeView !== "rules"} className="rounded-lg border bg-card p-4">
          <h3 className="font-semibold">{tr("Planned rules", "القواعد المخططة")}</h3>
          <p className="text-sm text-muted-foreground">{tr("Verify rule behaviour after generating questions.", "تحقّق من سلوك القواعد بعد توليد الأسئلة.")}</p>
          <ol className="mt-2 divide-y">
            {rules.map((rule: any, index: number) => {
              const ruleTitle = sectionText({ en: rule.display_en, ar: rule.display_ar }, userLang) ||
                sectionText(rule.rationale, userLang) || tr("Planned condition", "شرط مخطط");
              const trigger = questionLabels.get(rule.trigger_question);
              const targets = Array.isArray(rule.target_questions) ? rule.target_questions
                .map((id: string) => questionLabels.get(id)).filter(Boolean) : [];
              return <li key={index} className="py-2 text-sm">
                {trigger || targets.length > 0 ? <details>
                  <summary className="cursor-pointer font-medium"><bdi>{ruleTitle}</bdi></summary>
                  {trigger && <p className="mt-1 text-muted-foreground">{tr("Trigger", "المحفّز")} · <bdi>{trigger}</bdi></p>}
                  {targets.length > 0 && <p className="mt-1 text-muted-foreground">
                    {tr("Affects", "يؤثر على")} · {targets.map((target: string, position: number) =>
                      <bdi key={position} className="me-2 inline-block">{target}</bdi>)}
                  </p>}
                </details> : <p dir="auto" className="font-medium">{ruleTitle}</p>}
              </li>;
            })}
          </ol>
        </section>}
        {views.some(item => item.id === "journey") && <section id="review-journey" hidden={activeView !== "journey"} className="rounded-lg border bg-card p-4">
          <h3 className="font-semibold">{tr("Planned section sequence", "التسلسل المخطط للأقسام")}</h3>
          <p className="text-sm text-muted-foreground">{tr("Use the generated survey preview to verify conditional paths.", "استخدم معاينة الاستمارة المولّدة للتحقق من المسارات الشرطية.")}</p>
          <ol className="mt-2 list-decimal divide-y ps-6">
            {planData.pages.map((page: any) => <li key={page.id} className="py-2 text-sm">
              <strong>{sectionText(page.title, userLang) || sectionText(page.name, userLang)}</strong>
              <p className="text-muted-foreground">
                {[getText(page.section_brief?.audience, userLang), page.section_brief?.question_count != null
                  ? tr(`${page.section_brief.question_count} planned questions`, `${page.section_brief.question_count} سؤال مخطط`)
                  : ""].filter(Boolean).join(" · ")}
              </p>
              {rules.filter((rule: any) => Array.isArray(rule.target_questions) && rule.target_questions.some(
                (id: string) => id === page.id || questionSections.get(id) === page.id
              )).map((rule: any, index: number) => <p className="mt-1 text-muted-foreground" key={index}>
                {getText({ en: rule.display_en, ar: rule.display_ar }, userLang) ||
                  getText(rule.rationale, userLang) || tr("Planned condition", "شرط مخطط")}
              </p>)}
            </li>)}
          </ol>
        </section>}

        <ResearchPlanningTools dirty={structureDirty} plan={planData} language={userLang} prompt={prompt} threadId={researchThread} version={plannerPlan.version} research={research}
          onStructure={() => { setView("structure"); requestAnimationFrame(() => document.getElementById("review-structure")?.focus()); }}>
          <ResearchFindings items={researchOptimizations} language={userLang} onNavigate={navigateImpact}
            heading={tr("Collection and preparation improvements", "تحسينات الجمع والإعداد")} />
          {reviseResearchInput && <ResearchImpact key={JSON.stringify([researchThread, plannerPlan.version])}
            plan={planData} prompt={prompt} threadId={researchThread} version={plannerPlan.version} language={userLang}
            dirty={structureDirty} mode="improvements" onRestore={reviseResearchInput} />}
          {interviewTiming && onReviseStructure && plannerPlan.version != null && !isStagedReview && !approvalAlreadyComplete && !structureDirty && !isApproving && (
          <InterviewLengthReview timing={interviewTiming} language={userLang} version={plannerPlan.version}
            sectionCount={planData.pages.length} questionCount={planData.estimated_question_count ?? 0}
            requestedMinutes={suppliedTarget ? Number(suppliedTarget[1]) : undefined}
            onApply={cuts => onReviseStructure({
              interview_cuts: cuts,
              question_counts: Object.fromEntries(planData.pages.map((section: any) => [
                section.id, section.section_brief?.question_count ?? section.question_specs?.length,
              ])),
            })} />
        )}
        </ResearchPlanningTools>
        <div className="sticky bottom-0 z-30 rounded-lg border bg-card/95 shadow-sm backdrop-blur">
          <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2">
            <Button type="button" variant="ghost" className="me-auto" onClick={onRetry}
              disabled={structureDirty || isApproving || isRejecting}>
              {tr("Back to AI Builder", "العودة إلى منشئ الاستمارة")}
            </Button>
            {structureDirty && activeView !== "structure" && <Button type="button" variant="outline" onClick={() => setView("structure")}>
              {tr("Review unsaved edits", "راجع التعديلات غير المحفوظة")}
            </Button>}
            {onReject && threadId ? (
              <Button
                variant="outline"
                onClick={handleRejectClick}
                className="gap-2 text-muted-foreground hover:text-foreground border-border"
                disabled={isRejecting || plannerPlan.approval_status === "approved" || (plannerPlan.attempt ?? 1) > 3}
              >
                <X className="w-4 h-4" /> {arabicIndicatorReview ? "تعديل الخطة" : "Reject Plan"}
              </Button>
            ) : (
              <Button variant="outline" onClick={onRetry} className="gap-2 text-muted-foreground hover:text-foreground border-border">
                <RotateCcw className="w-4 h-4" /> {arabicIndicatorReview ? "إعادة إنشاء الخطة" : "Regenerate plan"}
              </Button>
            )}
            <Button
              ref={approvalTrigger}
              onClick={() => setReviewApproval(true)}
              className="bg-primary hover:brightness-105 text-primary-foreground gap-2 shadow-sm hover:shadow-md transition-all"
              disabled={
                languageBlocksApprove ||
                coverageBlocksApprove ||
                structureDirty ||
                sectorDecisionSaving ||
                isRejecting ||
                (plannerPlan.approval_status === "approved" && !isStagedReview) ||
                (isStagedReview &&
                  (planData?.generation_stage === "structure_approved" ||
                    planData?.generation_stage === "detail" ||
                    planData?.generation_stage === "detail_approved")) ||
                isApproving
              }
              title={languageBlocksApprove ? tr("Resolve the language conflict before approving", "عالج تعارض اللغة قبل الاعتماد") : undefined}
            >
              {isApproving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> {approvingLabel}
                </>
              ) : (
                <>
                  {approveLabel} <ArrowRight className="w-4 h-4" />
                </>
              )}
            </Button>
          </div>
        </div>

        <Dialog open={reviewApproval} onOpenChange={setReviewApproval}>
          <DialogContent data-preparation-activity dir={userLang === "ar" ? "rtl" : "ltr"} onCloseAutoFocus={event => {
            if (!approvalTrigger.current?.disabled) {
              event.preventDefault();
              approvalTrigger.current?.focus();
            }
          }}>
            <DialogHeader>
              <DialogTitle>{tr("Approve this plan version?", "هل تعتمد هذا الإصدار من الخطة؟")}</DialogTitle>
              <DialogDescription>
                {isStagedReview ? tr("Continue to detailed module review.", "تابع إلى مراجعة الوحدات بالتفصيل.")
                  : tr("This version will be used to generate and save the survey questions.", "سيُستخدم هذا الإصدار لتوليد أسئلة الاستمارة وحفظها.")}
              </DialogDescription>
            </DialogHeader>
            {attentionCount > 0 && <p className="text-sm">{tr("Review outstanding decisions and coverage before continuing.", "راجع القرارات العالقة والتغطية قبل المتابعة.")}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReviewApproval(false)}>{tr("Continue reviewing", "متابعة المراجعة")}</Button>
              <Button type="button" disabled={isApproving || structureDirty || languageBlocksApprove || coverageBlocksApprove} onClick={() => {
                setReviewApproval(false);
                onApprove(languageResolution === "use_bilingual", activity.snapshot());
              }}>{approveLabel}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Reject Feedback Dialog */}
        {onReject && threadId && (
          <Dialog open={showRejectDialog} onOpenChange={setShowRejectDialog}>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{arabicIndicatorReview ? "تعديل الخطة" : "Reject Plan"}</DialogTitle>
                <DialogDescription>
                  {arabicIndicatorReview ? "صف الحقل أو القسم الذي تريد تعديله." :
                    "Describe what you want changed in this plan."}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="reject-feedback">{arabicIndicatorReview ? "التعديل المطلوب" : "Feedback (required)"}</Label>
                  <Textarea
                    id="reject-feedback"
                    placeholder={arabicIndicatorReview ? "مثال: احذف سؤال الإيجار الشهري فقط." : "Example: remove the monthly rent question."}
                    className="min-h-[120px]"
                    value={rejectFeedback}
                    onChange={(e) => setRejectFeedback(e.target.value)}
                    disabled={isRejecting}
                  />
                  <p className="text-xs text-muted-foreground">
                    {arabicIndicatorReview ? "ستراجع الخطة المعدّلة قبل الاعتماد." : "You can review the revised plan before approving it."}
                  </p>
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowRejectDialog(false);
                    setRejectFeedback("");
                  }}
                  disabled={isRejecting}
                >
                  {arabicIndicatorReview ? "إلغاء" : "Cancel"}
                </Button>
                <Button
                  onClick={handleRejectSubmit}
                  disabled={!rejectFeedback.trim() || isRejecting}
                  className="btn-primary"
                >
                  {arabicIndicatorReview ? (isRejecting ? "جارٍ الحفظ…" : "حفظ التعديل") : (isRejecting ? "Rejecting..." : "Reject & Regenerate")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
    );
  }

  // Handle legacy format (GenerateSurveyResponse)
  const legacyPlan = plan as GenerateSurveyResponse;
  
  // Safety check: ensure plan has sections
  if (!legacyPlan || !legacyPlan.sections || !Array.isArray(legacyPlan.sections) || legacyPlan.sections.length === 0) {
    console.error("BlueprintReview: Invalid plan structure", plan);
    return (
      <div className="space-y-6 animate-in fade-in duration-500">
        <div className="bg-red-50 border border-red-200 rounded-xl p-6">
          <h2 className="text-2xl font-display font-bold text-red-600 mb-2">
            Invalid Plan Structure
          </h2>
          <p className="text-muted-foreground mb-4">
            The generated plan does not have the expected structure. Please try regenerating.
          </p>
          <p className="text-xs text-muted-foreground font-mono bg-white p-2 rounded">
            {JSON.stringify(plan, null, 2).substring(0, 500)}
          </p>
          <Button variant="outline" onClick={onRetry} className="gap-2 mt-4">
            <RotateCcw className="w-4 h-4" /> Re-Generate
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500 pb-24">
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="bg-gradient-to-r from-brand-mint/50 to-brand-blue/10 rounded-xl p-8 mb-8 border border-border shadow-sm">
        <div className="flex items-start gap-4"><div className="w-12 h-12 rounded-full bg-gradient-to-br from-brand-mint/70 to-brand-blue/20 flex items-center justify-center"><Sparkles className="w-6 h-6 text-primary" /></div><div><h2 className="text-2xl font-semibold tracking-tight text-foreground mb-2">AI Plan Ready</h2><p className="text-muted-foreground">We've generated a structure based on your prompt. Review and approve to build the full survey.</p></div></div>
      </motion.div>
      <div className="space-y-6">
        {legacyPlan.sections.map((section: GenerateSurveyResponse["sections"][number], index: number) => (
          <motion.div key={index} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.1 }} className="bg-white rounded-xl shadow-sm border border-border overflow-hidden">
            <div className="bg-muted px-6 py-4 border-b border-border flex justify-between items-center"><h3 className="font-semibold text-lg tracking-tight text-foreground">Section {index + 1}: {getText(section.title, "en")}</h3><span className="text-xs font-medium uppercase tracking-wider text-muted-foreground bg-white px-3 py-1 rounded-full border border-border">{section.questions.length} Questions</span></div>
            <div className="p-6 space-y-4">{section.questions.map((question: GenerateSurveyResponse["sections"][number]["questions"][number], questionIndex: number) => <div key={questionIndex} className="flex gap-4 items-start"><div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 font-bold text-sm">{questionIndex + 1}</div><div className="flex-1"><p className="font-medium text-foreground mb-1">{getText(question.text, "en")}</p><div className="flex gap-2 items-center"><span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground uppercase tracking-wide">{question.type}</span>{question.options && <span className="text-xs text-muted-foreground">• {question.options.length} options</span>}</div></div></div>)}</div>
          </motion.div>
        ))}
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-card/95 backdrop-blur-md border-t border-border shadow-lg z-40">
        <div className="max-w-5xl mx-auto px-6 py-4 flex flex-col sm:flex-row gap-3 justify-end">
          <Button variant="outline" onClick={onRetry} className="gap-2 text-muted-foreground hover:text-foreground border-border">
            <RotateCcw className="w-4 h-4" /> Re-Generate
          </Button>
          <Button
            onClick={() => onApprove()}
            className="bg-primary hover:brightness-105 text-primary-foreground gap-2 shadow-sm hover:shadow-md transition-all"
            disabled={isApproving}
          >
            {isApproving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Approving...
              </>
            ) : (
              <>
                Approve & Build Survey <ArrowRight className="w-4 h-4" />
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
