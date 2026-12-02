import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, BarChart3, ClipboardList, Database, GitFork, ListChecks, MapPin, MessageSquareText, Sparkles, Table2 } from "lucide-react";
import { Button } from "./ui/button";
import { FieldworkCapacity } from "./FieldworkCapacity";
import { getText } from "@/lib/bilingual";
import { getResearchPotential, type ResearchAnalysis } from "@/lib/plannerBackend";
import {
  analyzeResearchImpact, impactLabel, sectionLabel,
  type ImpactAction, type ImpactItem,
} from "@/lib/researchImpact";

type Plan = Parameters<typeof analyzeResearchImpact>[0];
type Language = "en" | "ar";
type Finding = ResearchAnalysis["opportunities"][number];

export function researchPlacement(item: Finding) {
  if (item.feasibility === "unsupported") return "limitation";
  if (item.analysis === "design_check" || item.category === "methodology" || item.feasibility === "missing") return "risk";
  return item.placement ?? (item.category === "collection_effort" ? "optimization" : "opportunity");
}

export function ResearchFindings({ items, heading, language, onNavigate }: {
  items: Finding[];
  heading: string;
  language: Language;
  onNavigate: (action: Omit<ImpactAction, "label">) => void;
}) {
  if (!items.length) return null;
  return <details className="space-y-2 rounded-lg border bg-card p-3 text-sm">
    <summary className="cursor-pointer font-medium">{heading}</summary>
    <ul className="divide-y">
      {items.map(item => <li key={item.id} className="space-y-1 py-2">
        <h4 className="font-semibold"><bdi>{getText(item.title, language)}</bdi></h4>
        {item.analysis === "distribution" && <p className="text-xs text-muted-foreground">
          {language === "ar" ? "توزيع وصفي للإجابات المسجلة" : "Descriptive distribution of recorded answers"}
        </p>}
        <p><bdi>{getText(item.proposed_action, language)}</bdi></p>
        {item.missing_prerequisites.map((input, index) => <p key={index}><bdi>{getText(input, language)}</bdi></p>)}
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">{language === "ar" ? "الأدلة والفئة المؤهلة" : "Evidence and eligible population"}</summary>
          <p><bdi>{getText(item.evidence, language)}</bdi></p>
          <p><bdi>{getText(item.population, language)}</bdi></p>
          <Button type="button" size="sm" variant="ghost"
            onClick={() => onNavigate({ kind: "review_fields", fieldIds: item.field_ids, sectionId: item.section_ids[0] })}>
            {language === "ar" ? "افتح الأسئلة ذات الصلة" : "Open affected questions"}
          </Button>
        </details>
      </li>)}
    </ul>
  </details>;
}

export function ResearchPlanningTools({ plan, language, prompt, research, threadId, version, onStructure, dirty, children }: {
  plan: Plan;
  language: Language;
  prompt?: string;
  research?: ResearchAnalysis;
  threadId?: string;
  version?: number;
  dirty: boolean;
  onStructure: () => void;
  children?: ReactNode;
}) {
  const t = (en: string, ar: string) => language === "ar" ? ar : en;
  const impact = useMemo(() => {
    if (dirty) return undefined;
    try { return analyzeResearchImpact(plan, undefined, prompt); } catch { return undefined; }
  }, [plan, prompt, dirty]);
  const futureResearch = !dirty && research?.status === "ready"
    ? research.opportunities.filter(item => item.category === "knowledge" &&
        researchPlacement(item) === "opportunity" && item.feasibility === "supported")
    : [];
  return <details dir={language === "ar" ? "rtl" : "ltr"} className="space-y-3 rounded-lg border bg-card p-3">
      <summary className="cursor-pointer font-medium">{t("Time and Fieldwork Impact", "الوقت وأثر العمل الميداني")}</summary>
      {children}
      {!!futureResearch.length && <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t("Future research value", "القيمة المستقبلية للبيانات")}</summary>
        <p className="mt-2">{t(
          "These outputs could provide a baseline for a later study. Compare periods only when definitions, eligible groups and collection methods are comparable. Check consent, access and retention before reusing answers.",
          "يمكن أن تكون هذه المخرجات خط أساس لدراسة لاحقة. قارن الفترات عندما تكون التعريفات والفئات المؤهلة وطرق الجمع قابلة للمقارنة. راجع الموافقة والوصول والاحتفاظ قبل إعادة استخدام الإجابات.",
        )}</p>
        <ul className="mt-2 list-inside list-disc">{futureResearch.map(item => <li key={item.id}>
          <bdi>{getText(item.title, language)}</bdi> · <bdi>{getText(item.evidence, language)}</bdi>
        </li>)}</ul>
      </details>}
      <FieldworkCapacity key={threadId} language={language} prompt={prompt} research={research} planVersion={version}
        researchPending={!!threadId && version != null && !dirty && !research}
        pending={dirty} timing={plan.fieldwork_timing?.plan_version === version ? plan.fieldwork_timing : undefined}
        duplicates={impact?.possibleDuplicates} reusable={impact?.reusable} onStructure={onStructure} planFields={impact?.fields} />
    </details>;
}


function OutputPreview({ item, language, compact }: { item: ImpactItem; language: Language; compact: boolean }) {
  const t = (en: string, ar: string) => language === "ar" ? ar : en;
  const Direction = language === "ar" ? ArrowLeft : ArrowRight;
  const visual = item.visual ?? item.preview;
  const frame = `relative flex h-24 items-center justify-center overflow-hidden rounded-lg bg-primary/5 text-primary ${compact ? "sm:row-span-3 sm:h-full sm:min-h-16" : ""}`;
  if (visual === "merge") {
    return <div className={frame} aria-hidden="true">
      <div className="flex items-center gap-4">
        <div className="flex min-w-20 flex-col items-center gap-1 rounded-lg border border-primary/20 bg-card px-2 py-2 text-xs">
          <Database className="size-6" />{t("Records", "السجلات")}
        </div>
        <Direction className="size-5" />
        <div className="flex min-w-20 flex-col items-center gap-1 rounded-lg border border-primary/20 bg-card px-2 py-2 text-xs">
          <ClipboardList className="size-6" />{t("Survey", "الاستمارة")}
        </div>
      </div>
    </div>;
  }
  if (visual === "synthesis" && item.nodes?.length) {
    return <div className={frame} aria-hidden="true">
      <div className="relative flex w-full flex-col items-center gap-1.5 px-2">
        <GitFork className="size-7 rotate-180" />
        <div className="flex max-w-full flex-wrap justify-center gap-1">
          {item.nodes.slice(0,3).map((node, index) => <span key={index}
            className="rounded border border-primary/20 bg-card px-1.5 py-0.5 text-[11px] font-medium"><bdi>{getText(node, language)}</bdi></span>)}
        </div>
      </div>
    </div>;
  }
  if (visual === "pyramid") {
    return <div className={frame} aria-hidden="true" dir="ltr">
      <div className="grid h-16 w-2/3 grid-cols-2 gap-1">
        {["w-1/2", "w-2/3", "w-4/5", "w-full", "w-3/4"].map(width => <div className="contents" key={width}>
          <span className={`${width} justify-self-end rounded-sm border border-dashed border-primary/70 bg-primary/5`} />
          <span className={`${width} rounded-sm border border-dashed border-slate-400`} />
        </div>)}
      </div>
    </div>;
  }
  if (visual === "map") {
    return <div className={frame} aria-hidden="true">
      <div className="absolute -inset-10 grid rotate-12 grid-cols-4 grid-rows-3 bg-primary/5">
        {Array.from({ length: 12 }, (_, index) => <span key={index} className="border border-primary/15" />)}
      </div>
      <MapPin className="absolute left-[24%] top-[30%] size-6 fill-card" />
      <MapPin className="absolute left-[51%] top-[19%] size-6 fill-card" />
      <MapPin className="absolute right-[18%] top-[55%] size-6 fill-card" />
    </div>;
  }
  const Icon = item.kind === "themes" ? MessageSquareText : visual === "comparison" ? Table2 :
    visual === "breakdown" || visual === "indicator" ? BarChart3 : ListChecks;
  return <div className={frame} aria-hidden="true">
    <Icon className="size-10 rounded-xl border border-primary/20 bg-card p-2" />
  </div>;
}

const activeResearch = new Map<string, Promise<ResearchAnalysis>>();

export function usePlanResearch(plan: Plan | undefined, threadId: string | undefined, version: number | undefined, prompt: string | undefined, dirty: boolean) {
  const [assessment, setAssessment] = useState<{ prompt?: string; threadId?: string; result: ResearchAnalysis }>();
  const hasPlan = Boolean(plan);
  const research = !dirty && assessment && assessment.prompt === prompt && assessment.threadId === threadId && assessment.result.analyzed_plan_version === version ? assessment.result : undefined;
  useEffect(() => {
    if (!hasPlan || !threadId || version == null || dirty) return;
    setAssessment(undefined);
    const key = JSON.stringify([threadId, version, prompt ?? ""]);
    let request = activeResearch.get(key);
    if (!request) {
      request = getResearchPotential(threadId, version, prompt ?? "", new AbortController().signal);
      activeResearch.set(key, request);
      const remove = () => activeResearch.delete(key);
      void request.then(remove, remove);
    }
    let subscribed = true;
    request
      .then(result => { if (subscribed) setAssessment({ prompt, threadId, result }); })
      .catch(() => {
        if (subscribed) setAssessment({ prompt, threadId, result: {
          status: "unavailable", analyzed_plan_version: version, opportunities: [],
        } });
      });
    return () => { subscribed = false; };
  }, [threadId, version, prompt, hasPlan, dirty]);
  return research;
}

export function ResearchImpact({ plan, version, prompt, threadId, language, dirty, research, onCoverage, onNavigate, onRestore, mode = "opportunities" }: {
  plan: Plan;
  version?: number;
  prompt?: string;
  threadId?: string;
  language: Language;
  dirty: boolean;
  research?: ResearchAnalysis;
  onCoverage?: () => void;
  onNavigate?: (action: ImpactAction) => void;
  onRestore?: (id: string, followup?: boolean) => Promise<void>;
  mode?: "opportunities" | "improvements";
}) {
  const id = useId();
  const t = (en: string, ar: string) => language === "ar" ? ar : en;
  const storageKey = threadId ? "research-impact-dismissed-v1:" + threadId : undefined;
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      const value: unknown = storageKey && JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
    } catch { return []; }
  });
  const [selected, setSelected] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const impact = useMemo(() => {
    if (dirty) return null;
    try { return analyzeResearchImpact(plan, version, prompt); }
    catch { return undefined; }
  }, [plan, version, prompt, dirty]);
  const analysisCards: ImpactItem[] = mode === "opportunities" && !dirty && impact && research?.status === "ready" ? research.opportunities.flatMap(item => {
    if (researchPlacement(item) !== "opportunity") return [];
    const fields = item.field_ids.flatMap(id => impact.fields.get(id) ?? []);
    if (fields.length !== item.field_ids.length || fields.some(field => !item.section_ids.includes(field.section))) return [];
    const groupingFields = fields.filter(field => item.grouping_field_ids?.includes(field.id));
    const status = { supported: "available", confirm: "review", missing: "missing", unsupported: "unsupported" } as const;
    return [{
      id: item.id, label: item.title, benefit: item.benefit, fields, groupingFields, status: status[item.feasibility],
      kind: item.analysis === "text_themes" ? "themes" : "opportunity",
      visual: item.analysis === "comparison" ? "comparison" : item.analysis === "distribution" ? "breakdown" :
        item.analysis === "derived_indicator" ? "indicator" : item.analysis === "reuse" ? "merge" : undefined,
      evidence: { rationale: item.evidence, eligibility: item.population },
      action: {
        kind: "review_fields", fieldIds: item.field_ids, sectionId: item.section_ids[0],
        label: { en: "Open supporting questions", ar: "افتح الأسئلة الداعمة" },
      },
      proposedAction: item.proposed_action, missingPrerequisites: item.missing_prerequisites,
      additionalQuestions: item.additional_questions,
    }];
  }) : [];
  const improvements = impact && onRestore ? impact.improvements.filter(item =>
    item.followupFieldId && !dismissed.includes(item.id)) : [];
  const eligibleDiscoveries = impact ? (mode === "improvements" ? improvements : analysisCards)
    .filter((item, index, items) => items.findIndex(candidate => candidate.id === item.id) === index) : [];
  const discoveries = showAll ? eligibleDiscoveries : eligibleDiscoveries.slice(0, 3);
  const active = discoveries.find(item => item.id === selected);
  const Direction = language === "ar" ? ArrowLeft : ArrowRight;
  const status = (item: ImpactItem) => item.status === "unsupported"
    ? t("Requires unavailable functionality", "يتطلب وظيفة غير متاحة")
    : item.status === "available" ? t("Supported by this plan", "تدعمه الخطة الحالية")
    : item.status === "missing" ? t("Needs more information", "يحتاج إلى معلومات إضافية")
    : t("Needs confirmation", "يتطلب التأكيد");
  if (dirty || (!discoveries.length && (mode !== "opportunities" || (!threadId && impact !== undefined)))) return null;
  const hasCoverageFindings = research?.status === "ready" &&
    research.opportunities.some(item => ["risk", "limitation"].includes(researchPlacement(item)));
  const assessmentMessage = !research && threadId && version != null
    ? t("Reviewing your saved plan…", "جارٍ تقييم خطتك المحفوظة…")
    : research?.status === "outdated"
      ? t("Reopen the latest saved plan to see its research opportunities.", "أعد فتح أحدث خطة محفوظة للاطّلاع على فرصها البحثية.")
      : research?.status === "ready" && impact
        ? hasCoverageFindings
          ? t("The diagnosis found checks or limitations to review.", "وجد التقييم فحوصاً أو حدوداً تحتاج إلى مراجعة.")
          : t("The diagnosis found no new research opportunities for this brief and plan.", "لم يجد التقييم فرصاً بحثية جديدة لهذا الطلب والخطة.")
      : t("Research opportunities could not be assessed.", "تعذّر تقييم الفرص البحثية.");
  return <><section aria-labelledby={`${id}-title`} dir={language === "ar" ? "rtl" : "ltr"} lang={language}
    className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
    <h3 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold">
      <Sparkles aria-hidden="true" className="size-4 text-primary" />
      {mode === "improvements" ? t("Optional plan refinements", "تحسينات اختيارية للخطة")
        : t("Discover Your Research Potential", "اكتشف إمكانيات بحثك")}
    </h3>
    {mode === "opportunities" && (research?.partial || !discoveries.length) &&
      <p role="status" className="text-sm text-muted-foreground">{research?.partial
        ? t("Research assessment is partial. Only validated findings are shown.", "التقييم البحثي جزئي. تُعرض النتائج التي تم التحقق منها فقط.")
        : assessmentMessage}</p>}
    {mode === "opportunities" && hasCoverageFindings && onCoverage && <Button type="button" size="sm" variant="ghost" onClick={onCoverage}>
      {t("See diagnosis findings in Research coverage", "راجع نتائج التقييم في التغطية البحثية")}
    </Button>}
    {!!discoveries.length && <>
      <div className={`grid gap-2 ${discoveries.length >= 3 ? "sm:grid-cols-3" : discoveries.length === 2 ? "sm:grid-cols-2" : ""}`}>
        {discoveries.map(item => <button key={item.id} type="button" aria-expanded={active === item}
          aria-controls={active === item ? `${id}-detail` : undefined} disabled={saving}
          onClick={() => { setSelected(active === item ? undefined : item.id); setConfirming(false); setError(false); }}
          className={`flex min-w-0 flex-col items-stretch gap-2 rounded-xl border p-3 text-start transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${discoveries.length === 1 ? "sm:grid sm:grid-cols-[minmax(10rem,1fr)_minmax(0,4fr)] sm:gap-x-3" : ""} ${active === item ? "border-primary bg-primary/5" : "bg-card hover:border-primary/50 hover:bg-primary/5"}`}>
          <OutputPreview item={item} language={language} compact={discoveries.length === 1} />
          <span className="text-sm font-semibold leading-snug"><bdi>{impactLabel(item, language)}</bdi></span>
          <span className="text-xs leading-relaxed text-muted-foreground"><bdi>{getText(item.benefit, language)}</bdi></span>
          <span className="mt-auto flex items-center justify-between gap-2 border-t pt-2 text-xs">
            <span className={item.status === "unsupported" ? "text-amber-800" : "text-muted-foreground"}>{status(item)}</span>
            <span className="flex shrink-0 items-center gap-1 font-semibold text-primary">
              {item.status === "review" && (item.prerequisite || item.proposedAction) ? t("Review conditions", "راجع الشروط") :
                item.proposedAction ? (
                item.kind === "themes" ? t("Preview theme review", "عاين تحليل الموضوعات") :
                t("Preview analysis", "عاين التحليل")) : t("Explore", "استكشف")}
              <Direction aria-hidden="true" className="size-3.5" />
            </span>
          </span>
        </button>)}
      </div>
      {active && <div id={`${id}-detail`} className="space-y-2 rounded-lg border bg-background p-3 text-sm">
        <div className="space-y-1">
          <h4 className="font-semibold"><bdi>{impactLabel(active, language)}</bdi></h4>
          <p><bdi>{getText(active.benefit, language)}</bdi></p>
          {active.status === "unsupported" && <p className="text-xs text-amber-800">
            {t("This opportunity depends on a capability the platform does not currently provide.", "تعتمد هذه الفرصة على وظيفة لا توفرها المنصة حالياً.")}
          </p>}
          {getText(active.prerequisite, language) && <p className="text-xs text-muted-foreground">
            <bdi>{getText(active.prerequisite, language)}</bdi>
          </p>}
          {active.proposedAction && <>
            <p><bdi>{getText(active.proposedAction, language)}</bdi></p>
            <p className="text-xs text-muted-foreground"><bdi>{getText(active.evidence?.eligibility, language)}</bdi></p>
            {!!active.groupingFields?.length && <p className="text-xs text-muted-foreground">
              {t("Grouped by", "التجميع حسب")} · <bdi>{active.groupingFields.map(field => getText(field.label, language)).join(", ")}</bdi>
            </p>}
          </>}
          {!!active.missingPrerequisites?.length && <ul className="list-disc ps-5">
            {active.missingPrerequisites.map((item, index) => <li key={index}><bdi>{getText(item, language)}</bdi></li>)}
          </ul>}
          {active.additionalQuestions && <p className="text-xs text-muted-foreground">
            {active.status === "available" && active.additionalQuestions === "none"
              ? t("Uses the planned questions.", "تستخدم الأسئلة المخططة.")
              : active.additionalQuestions === "needed"
                ? t("Additional questions may be needed.", "قد يلزم طرح أسئلة إضافية.")
                : t("Confirm what information is required.", "تحقّق من المعلومات المطلوبة.")}
          </p>}
        </div>
        {(active.restoration || active.followupFieldId) && onRestore ? <>
          {confirming && <p><bdi>{getText(active.restoration?.label, language)}</bdi></p>}
          <Button size="sm" variant="outline" disabled={saving} onClick={async () => {
            if (!confirming) { setConfirming(true); return; }
            setSaving(true);
            setError(false);
            try {
              await onRestore(active.followupFieldId ?? active.id, Boolean(active.followupFieldId));
              setSelected(undefined);
            } catch { setError(true); }
            finally { setSaving(false); }
          }}>{confirming ? t("Apply to saved plan", "طبّق على الخطة المحفوظة") : getText(active.action?.label, language)}</Button>
          {!confirming && <Button size="sm" variant="ghost" disabled={saving} onClick={() => {
            const next = [...dismissed, active.id];
            setDismissed(next);
            setSelected(undefined);
            try { if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Keep session state. */ }
          }}>{t("Dismiss", "تجاهل")}</Button>}
          {error && <p role="alert">{t("The change could not be saved. Retry or reopen the plan.", "تعذّر حفظ التغيير. حاول مجدداً أو أعد فتح الخطة.")}</p>}
        </> : active.action && (onNavigate || onCoverage) && <Button size="sm" variant="outline"
          onClick={() => onNavigate ? onNavigate(active.action!) : onCoverage?.()}>{getText(active.action.label, language)}</Button>}
        <details key={active.id} className="border-t pt-2 text-sm">
          <summary className="cursor-pointer font-medium">{t("Supporting variables and plan evidence", "المتغيرات الداعمة وأدلة الخطة")}</summary>
          <ul className="mt-2 list-disc space-y-1 ps-5 text-xs text-muted-foreground">
            {(active.evidence?.fields ?? active.fields).map(field => <li key={field.id}>
              <bdi>{getText(field.label, language)}</bdi> · <bdi>{sectionLabel(plan.pages, field.section, language)}</bdi>
              {field.level && <> · {t(
                ({ person: "Person", household: "Household", dwelling: "Dwelling", building: "Building" } as Record<string, string>)[field.level] ?? field.level,
                ({ person: "فرد", household: "أسرة", dwelling: "مسكن", building: "مبنى" } as Record<string, string>)[field.level] ?? field.level
              )}</>}
              {field.conditional && active.status !== "available" && <> · {t("Eligibility needs review", "الأهلية بحاجة إلى مراجعة")}</>}
              {Boolean(field.source?.rows?.length) && <> · {t("Source rows", "صفوف المصدر")} <bdi>{field.source?.rows?.join(", ")}</bdi></>}
            </li>)}
          </ul>
          {getText(active.evidence?.rationale, language) && getText(active.evidence?.rationale, language) !== getText(active.benefit, language) &&
            <p className="mt-2 text-xs text-muted-foreground"><bdi>{getText(active.evidence?.rationale, language)}</bdi></p>}
          {!active.proposedAction && getText(active.evidence?.eligibility, language) && <p className="mt-1 text-xs text-muted-foreground"><bdi>{getText(active.evidence?.eligibility, language)}</bdi></p>}
          <p className="mt-2 text-xs text-muted-foreground">{t("Evidence from the saved plan", "الأدلة من الخطة المحفوظة")}{version != null && ` · ${new Intl.NumberFormat(language).format(version)}`}</p>
        </details>
      </div>}
      {discoveries.some(item => item.visual === "map" || item.visual === "pyramid") &&
        <p className="text-xs text-muted-foreground">{t("Concept illustrations", "رسوم توضيحية")}</p>}
      {threadId && eligibleDiscoveries.length > 3 && <Button type="button" size="sm" variant="ghost"
        aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
        {showAll ? t("Show fewer opportunities", "اعرض فرصاً أقل") : t("Show more opportunities", "اعرض المزيد من الفرص")}
      </Button>}
    </>}
  </section>
  </>;
}
