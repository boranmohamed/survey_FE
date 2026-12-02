import { useState } from "react";
import { Button } from "@/components/ui/button";
import { getText } from "@/lib/bilingual";
import type { SurveyPlanStructureRevision } from "@/lib/plannerBackend";

type Text = string | { ar?: string; en?: string };
type TimingField = {
  id: string;
  page_id: string;
  label: Text;
  objective: Text;
  seconds: number;
  routes: Text[];
  protected: boolean;
};
type Timing = {
  estimated_seconds: number;
  minimum_seconds: number;
  intro_seconds: number;
  section_seconds: number;
  default_seconds: number;
  type_seconds: Record<string, number>;
  fields: TimingField[];
  applied?: { target_seconds: number; saved_seconds: number };
};

function duration(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function InterviewLengthReview({ timing, language, version, sectionCount, questionCount, requestedMinutes, onApply }: {
  timing: Timing;
  language: "ar" | "en";
  version: number;
  sectionCount: number;
  questionCount: number;
  requestedMinutes?: number;
  onApply: (cuts: NonNullable<SurveyPlanStructureRevision["interview_cuts"]>) => Promise<void>;
}) {
  const ar = language === "ar";
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(String(requestedMinutes || 12));
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const targetSeconds = Number(target) * 60;
  const valid = Number.isSafeInteger(targetSeconds) && targetSeconds >= 60 && targetSeconds <= 14400;
  const savings = timing.fields.reduce((sum, field) => sum + (selected.includes(field.id) ? field.seconds : 0), 0);
  const remaining = timing.estimated_seconds - savings;
  const infeasible = valid && timing.minimum_seconds > targetSeconds;
  const reset = () => {
    setOpen(false);
    setSelected([]);
    setError(false);
  };

  return (
    <section dir={ar ? "rtl" : "ltr"} aria-label={ar ? "مدة المقابلة" : "Interview length"} className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p>{ar ? `${sectionCount} قسماً · ${questionCount} سؤالاً` : `${sectionCount} sections · ${questionCount} questions`}</p>
        <p className="font-medium">{ar ? `المدة التقديرية للمسار الكامل: نحو ${Math.round(timing.estimated_seconds / 60)} دقيقة`
          : `Estimated full-path duration: about ${Math.round(timing.estimated_seconds / 60)} minutes`}</p>
        {!open && <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>{ar ? "تعديل الخطة" : "Adjust plan"}</Button>}
      </div>
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">{ar ? "كيف حُسبت؟" : "How was this calculated?"}</summary>
        <p className="mt-2">{ar
          ? `${timing.intro_seconds} ثانية للمقدمة، و${timing.section_seconds} لكل قسم، و${timing.default_seconds} للسؤال المعتاد. النص القصير والاختيار المتعدد ${timing.type_seconds.text_field} ثانية، والترتيب ${timing.type_seconds.rank}، والنص المطوّل ${timing.type_seconds.text_area}.`
          : `${timing.intro_seconds}s introduction, ${timing.section_seconds}s per section, ${timing.default_seconds}s per standard question, ${timing.type_seconds.text_field}s for short text and multiple selection, ${timing.type_seconds.rank}s ranking, and ${timing.type_seconds.text_area}s long text.`}</p>
      </details>
      {timing.applied && <p>
        {ar ? "الوقت الذي وفرته التعديلات" : "Time saved by applied cuts"} <bdi>{duration(timing.applied.saved_seconds)}</bdi>
        {" · "}{ar ? "المدة المستهدفة" : "Target"} <bdi>{duration(timing.applied.target_seconds)}</bdi>
      </p>}
      {open && (
        <>
          <label className="flex items-center gap-2">
            {ar ? "المدة المستهدفة بالدقائق" : "Target minutes"}
            <input type="number" min="1" max="240" step="1" value={target} onChange={event => setTarget(event.target.value)}
              className="w-24 rounded border bg-background p-2" />
          </label>
          <p role="status">
            {ar ? "بعد الاختصار" : "After cuts"} <bdi>{duration(remaining)}</bdi>{" · "}
            {ar ? "الوقت الموفر" : "Time saved"} <bdi>{duration(savings)}</bdi>
          </p>
          {infeasible && <p role="alert">{ar ? "المدة المستهدفة غير قابلة للتحقيق مع الحفاظ على الأسئلة المحمية." : "The target is infeasible while retaining protected questions."}{" "}
            <bdi>{duration(timing.minimum_seconds)}</bdi>
          </p>}
          {valid && !infeasible && (
            <p>{remaining <= targetSeconds
              ? (ar ? "الاختيار الحالي يحقق المدة المستهدفة." : "The current selection meets the target.")
              : (ar ? "الوقت الإضافي المطلوب توفيره" : "Additional savings needed")}
              {remaining > targetSeconds && <> <bdi>{duration(remaining - targetSeconds)}</bdi></>}
            </p>
          )}
          <ul className="max-h-[25rem] divide-y overflow-auto rounded-lg border">
            {timing.fields.map(field => {
              const checked = selected.includes(field.id);
              const sectionFields = timing.fields.filter(item => item.page_id === field.page_id);
              const last = !checked && sectionFields.every(item => item.id === field.id || selected.includes(item.id));
              return (
                <li key={field.id} className="p-3">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={checked} disabled={saving || field.protected || last}
                      onChange={() => setSelected(current => checked ? current.filter(id => id !== field.id) : [...current, field.id])} />
                    <span>{getText(field.label, language)} · <bdi>{duration(field.seconds)}</bdi></span>
                  </label>
                  <p className="ps-5 text-muted-foreground">
                    {ar ? "الهدف المتأثر" : "Affected objective"} · {getText(field.objective, language)}
                  </p>
                  {field.routes.map((route, i) => <p className="ps-5 text-muted-foreground" key={i}>{ar ? "المسار" : "Route"} · {getText(route, language)}</p>)}
                  {field.protected && <p className="ps-5 text-muted-foreground">{ar ? "سؤال محمي لكونه إلزامياً أو مرتبطاً بهدف صريح أو مسار." : "Protected by a requirement, objective, or route."}</p>}
                </li>
              );
            })}
          </ul>
          <div className="flex gap-2">
            <Button type="button" disabled={saving || !valid || infeasible || !selected.length || remaining > targetSeconds}
              onClick={async () => {
                setSaving(true);
                setError(false);
                try {
                  await onApply({ version, target_seconds: targetSeconds, question_ids: selected });
                  reset();
                } catch {
                  setError(true);
                } finally {
                  setSaving(false);
                }
              }}>{ar ? "تطبيق الاختصار" : "Apply cuts"}</Button>
            <Button type="button" variant="outline" disabled={saving} onClick={reset}>{ar ? "إلغاء المعاينة" : "Cancel preview"}</Button>
          </div>
          {error && <p role="alert">{ar ? "تعذر حفظ التعديلات. أعد تحميل الخطة وحاول مجدداً." : "Could not save the cuts. Reload the plan and try again."}</p>}
        </>
      )}
    </section>
  );
}
