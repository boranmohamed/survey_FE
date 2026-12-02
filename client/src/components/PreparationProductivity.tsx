import { useId } from "react";
import { ArrowLeft, ArrowRight, ListChecks } from "lucide-react";
import { preparationEffortSchema, preparationWorkloadSchema, type SurveyPlanResponse } from "@shared/routes";
import { preparationSavings, surveyComplexity } from "@/lib/preparationProductivity";
import { Button } from "./ui/button";

type Plan = NonNullable<SurveyPlanResponse["plan"]>;
type NextAction = { label: string; run: () => void };

export function PreparationProductivity({ plan, language, dirty, nextAction, complexityFlags }: {
  plan: Plan;
  language: "ar" | "en";
  dirty: boolean;
  nextAction?: NextAction;
  complexityFlags: number;
}) {
  const headingId = useId();
  const t = (en: string, ar: string) => language === "ar" ? ar : en;
  const direction = language === "ar" ? "rtl" : "ltr";
  const Arrow = language === "ar" ? ArrowLeft : ArrowRight;
  const work = preparationWorkloadSchema.safeParse(plan.preparation_workload).data;
  const estimate = dirty ? undefined : preparationEffortSchema.safeParse(plan.preparation_effort).data;
  const savings = preparationSavings(estimate?.traditional, estimate?.assisted);
  const count = new Intl.NumberFormat(language);
  const plannedFields = work?.planned_fields ?? plan.pages.reduce((total, page) =>
    total + (page.legacy_specs_inferred ? page.section_brief?.question_count ?? 0 :
      page.question_specs?.length || page.section_brief?.question_count || 0), 0);
  const metrics = [
    [t("Planned questions and fields", "الأسئلة والحقول المخططة"), plannedFields],
    [t("Sections", "الأقسام"), work?.sections ?? plan.pages.length],
    [t("Research indicators", "مؤشرات البحث"), work?.indicators ?? 0],
    [t("Conditional rules", "القواعد الشرطية"), work?.planned_rules ?? 0],
  ] as const;
  const provenance = [
    [t("AI-drafted question specifications", "مواصفات أسئلة صاغها الخوارزمي"), work?.ai_drafts ?? 0],
    [t("Workbook-backed fields", "حقول مستندة إلى المصنف"), work?.workbook_fields ?? 0],
    [t("Document-backed fields", "حقول مستندة إلى مستند"), work?.document_fields ?? 0],
    [t("Template-based fields", "حقول من قالب"), work?.template_fields ?? 0],
  ] as const;
  const complexity = work && {
    low: t("Low", "منخفض"), moderate: t("Moderate", "متوسط"), high: t("High", "مرتفع"),
  }[surveyComplexity(work)];
  const range = (low: number, high: number) => <><bdi dir={direction}>{count.format(low)}{low !== high && <>–{count.format(high)}</>}</bdi> {t("min", "دقيقة")}</>;

  return <section aria-labelledby={headingId} dir={direction} lang={language}
    className="space-y-3 rounded-xl border bg-card p-3 text-start sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={headingId} className="flex items-center gap-2 font-semibold">
        <ListChecks aria-hidden="true" className="size-4 text-primary" />
        {t("Preparation progress", "ما تم إنجازه في إعداد الاستمارة")}
      </h3>
      {nextAction && <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={nextAction.run}>
        {nextAction.label}<Arrow aria-hidden="true" className="size-4" />
      </Button>}
    </div>

    {estimate && savings && <div className="grid gap-3 rounded-lg bg-primary/5 p-3 sm:grid-cols-[1fr_2fr] sm:items-center">
      <div>
        <p className="text-xs font-medium">{savings.low > 0 ? t("Potential preparation time saved", "الوقت المحتمل توفيره في الإعداد")
          : savings.high < 0 ? t("Potential additional assisted effort", "الجهد الإضافي المحتمل مع الخوارزمي")
          : t("Estimated effort ranges overlap", "نطاقات الجهد التقديرية متداخلة")}</p>
        {savings.low > 0 && <p className="text-xl font-semibold text-primary" data-testid="preparation-savings">{range(savings.low, savings.high)}</p>}
        {savings.high < 0 && <p className="text-xl font-semibold">{range(-savings.high, -savings.low)}</p>}
      </div>
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{t("Estimated active researcher effort", "الوقت التقديري لعمل الباحث")}</p>
        <dl aria-label={t("Estimated active researcher effort", "الوقت التقديري لعمل الباحث")} className="space-y-2">
          {[
            { label: t("Traditional", "الإعداد التقليدي"), value: estimate.traditional, color: "bg-muted-foreground/50" },
            { label: t("With Khwarizmi", "بمساعدة الخوارزمي"), value: estimate.assisted, color: "bg-primary" },
          ].map(({ label, value, color }) => {
            const max = Math.max(estimate.traditional.high, estimate.assisted.high);
            return <div key={label}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                <dt>{label}</dt><dd className="font-medium">{range(value.low, value.high)}</dd>
              </div>
              <div className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-background" aria-hidden="true">
                <span className={`absolute inset-y-0 start-0 rounded-full opacity-30 ${color}`} style={{ width: `${value.high / max * 100}%` }} />
                <span className={`absolute inset-y-0 start-0 rounded-full ${color}`} style={{ width: `${value.low / max * 100}%` }} />
              </div>
            </div>;
          })}
        </dl>
      </div>
    </div>}

    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {metrics.map(([label, value], index) => (index < 2 || value > 0) &&
        <li key={label}>{label} · <bdi className="font-semibold">{count.format(value)}</bdi></li>)}
    </ul>
    {provenance.some(([, value]) => value > 0) && <ul className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-xs text-muted-foreground">
      {provenance.map(([label, value]) => value > 0 &&
        <li key={label}>{label} · <bdi>{count.format(value)}</bdi></li>)}
    </ul>}

    {(work || estimate) && <details className="text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer font-medium">{t("Preparation details", "تفاصيل الإعداد")}</summary>
      <ul className="mt-2 space-y-1">
        {complexity && <li>{t("Plan complexity", "تعقيد الخطة")} · {complexity}</li>}
        {complexityFlags > 0 && <li>{t("Fields flagged for complexity review", "حقول تحتاج إلى مراجعة تعقيدها")} · <bdi>{count.format(complexityFlags)}</bdi></li>}
        {work?.attachment_used && <li>{t("Supporting document used for planning", "استُخدم مستند داعم في التخطيط")}</li>}
        {work?.workbook_translation && <li>{t("Workbook draft translated into English with AI", "تُرجمت مسودة المصنف إلى الإنجليزية بمساعدة الذكاء الاصطناعي")}</li>}
        {!!work?.placeholders && <li>{t("Question slots awaiting drafting", "مواضع أسئلة تنتظر الصياغة")} · <bdi>{count.format(work.placeholders)}</bdi></li>}
        {estimate && <li>{estimate.basis === "cohort"
          ? t("Estimate from measured comparable projects", "تقدير مستند إلى قياسات من مشاريع مماثلة")
          : t("Estimate from benchmarked task effort", "تقدير مستند إلى قياسات مرجعية لكل مهمة")} · <bdi>{estimate.source}</bdi></li>}
        {estimate && <li>{t("Both ranges include review, editing and approval.", "يشمل النطاقان المراجعة والتحرير والاعتماد.")}</li>}
      </ul>
    </details>}
  </section>;
}
