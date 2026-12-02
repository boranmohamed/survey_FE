import { useId, useState } from "react";
import { BarChart3, Briefcase, Building2, GraduationCap, HeartPulse, House, Laptop, Users, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getText } from "@/lib/bilingual";

type Text = string | { ar?: string; en?: string };
type Item = {
  label: Text;
  localized_label?: Text;
  finding?: { kind: "decision" | "check" | "unsupported"; label: Text; title?: Text };
  status: "missing" | "attention" | "inputs_present" | "decision_required";
  note: Text;
  localized_note?: Text;
  localized_calculation?: Text;
  localized_population?: Text;
  calculation?: Text;
  population?: Text;
  routing_status?: string;
  restore_id?: string;
  restore_preview?: { label: Text };
  client_question?: string;
  fields: { id: string; label: Text }[];
  cause_id?: string | null;
  cause_finding?: string | null;
};

export type IndicatorGroup = { label: Text; domain_id?: string; domain_label?: Text; items: Item[] };

const domainIcons = { building: Building2, housing: House, household: UsersRound, population: Users, education: GraduationCap, labour: Briefcase, health: HeartPulse, digital: Laptop };
const domainNames: Record<string, { ar: string; en: string; match: RegExp }> = {
  building: { ar: "المباني", en: "Buildings", match: /مباني|building/i },
  housing: { ar: "المساكن", en: "Housing", match: /مساكن|السكن|الوحدات|housing|dwelling/i },
  household: { ar: "الأسر", en: "Households", match: /الأسر|household/i },
  population: { ar: "السكان", en: "Population", match: /السكان|الأفراد|population|demograph/i },
  education: { ar: "التعليم", en: "Education", match: /تعليم|education/i },
  labour: { ar: "العمل", en: "Labour", match: /العمل|اقتصاد|labou?r|employment/i },
  health: { ar: "الصحة", en: "Health", match: /الصحة|الصحية|health/i },
  digital: { ar: "التبنّي الرقمي", en: "Digital adoption", match: /رقمي|اتصالات|ذكاء|digital|internet/i },
};

const itemLabel = (item: Item, language: "ar" | "en") => getText(item.localized_label ?? item.label, language);

export function groupIndicatorFindings(groups: IndicatorGroup[], language: "ar" | "en") {
  const findings = new Map<string, { id: string; kind: "decision" | "check" | "unsupported"; label: string; title: string; outputs: string[] }>();
  groups.forEach((group, groupIndex) => (group.items ?? []).forEach((item, itemIndex) => {
    if (!item.finding && item.status === "inputs_present" && item.routing_status !== "unverified") return;
    const id = item.finding && item.cause_id ? item.cause_id : `${groupIndex}-${itemIndex}`;
    const kind = item.finding?.kind ?? (item.status === "decision_required" || item.client_question ? "decision" : "check");
    const output = itemLabel(item, language);
    const label = getText(item.finding?.label, language) || item.client_question || output;
    const title = getText(item.finding?.title, language) || label;
    const finding = findings.get(id) ?? { id, kind, label, title, outputs: [] };
    if (!finding.outputs.includes(output)) finding.outputs.push(output);
    findings.set(id, finding);
  }));
  return Array.from(findings.values());
}

export function IndicatorReview({ groups, language, onRestore, sectionForField }: {
  groups: IndicatorGroup[];
  language: "ar" | "en";
  onRestore?: (id: string) => Promise<void>;
  sectionForField?: (id: string) => string;
}) {
  const ar = language === "ar";
  const id = useId();
  const [expert, setExpert] = useState(false);
  const [domain, setDomain] = useState<string>();
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selected, setSelected] = useState<string>();
  const [confirmRestore, setConfirmRestore] = useState<string>();
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const rows = groups.flatMap((group, groupIndex) => (group.items ?? []).map((item, itemIndex) => ({
    item, key: `${groupIndex}-${itemIndex}`, group: String(groupIndex), groupLabel: getText(group.domain_label ?? group.label, language),
  })));
  const visible = rows.filter(({ item, group, groupLabel }) =>
    (expert ? !groupFilter || group === groupFilter : group === domain) &&
    (!expert || !statusFilter || item.status === statusFilter) &&
    (!expert || `${itemLabel(item, language)} ${groupLabel}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  const active = visible.find(row => row.key === selected);
  const status = ar
    ? { missing: "مدخل مفقود", attention: "يحتاج إلى تحقق", inputs_present: "المدخلات متوفرة", decision_required: "قرار إحصائي مطلوب" }
    : { missing: "Missing input", attention: "Needs verification", inputs_present: "Inputs present", decision_required: "Statistical decision needed" };
  const heading = t("What will your survey measure?", "ماذا ستتمكن من قياسه؟");
  const format = new Intl.NumberFormat(language);
  const available = rows.filter(({ item }) => item.status === "inputs_present").length;
  return (
    <section aria-label={heading} className="min-w-0 space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{heading}</h2>
          <p className="text-xs text-muted-foreground">
            <bdi>{format.format(available)}/{format.format(rows.length)}</bdi> {t("with planned inputs", "بمدخلات مخططة")} · {format.format(rows.length - available)} {t("to review", "للمراجعة")}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" aria-pressed={expert}
          onClick={() => { setExpert(!expert); setSelected(undefined); setError(false); }}>
          {expert ? t("Domain map", "خريطة المجالات") : t("Search all indicators", "ابحث في جميع المؤشرات")}
        </Button>
      </div>
      {!expert && <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {groups.map((group, index) => {
          const key = String(index);
          const current = domain === key;
          const catalog = Object.entries(domainNames).find(([, entry]) =>
            entry.match.test(`${getText(group.label, "ar")} ${getText(group.label, "en")}`));
          const code = group.domain_id ?? catalog?.[0];
          const Icon = code ? domainIcons[code as keyof typeof domainIcons] ?? BarChart3 : BarChart3;
          const label = getText(group.domain_label ?? catalog?.[1] ?? group.label, language);
          const items = group.items ?? [];
          const count = items.filter(item => item.status === "inputs_present").length;
          return <button key={key} type="button" aria-expanded={current} aria-controls={current ? id : undefined}
            onClick={() => { setDomain(current ? undefined : key); setSelected(undefined); setError(false); }}
            className={`min-w-0 space-y-2 rounded-lg border px-2.5 py-2 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:px-3 ${current ? "border-primary/50 bg-primary/10" : "bg-muted/40 hover:bg-muted"}`}>
            <span className="flex items-center gap-1.5 text-sm font-semibold"><Icon aria-hidden="true" className="size-4 shrink-0 text-primary" /><bdi>{label}</bdi></span>
            <span className="block text-xs text-muted-foreground">{format.format(count)} {t("with inputs", "بمدخلات")} · {format.format(items.length - count)} {t("to review", "للمراجعة")}</span>
            <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-amber-200">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${items.length ? count / items.length * 100 : 0}%` }} />
            </span>
          </button>;
        })}
      </div>}
      {expert && <div className="space-y-2">
      <div className="flex flex-wrap gap-2 text-sm">
        {Object.entries(status).map(([key, name]) => {
          const count = rows.filter(({ item }) => item.status === key).length;
          return count > 0 && <Button key={key} type="button" size="sm" variant={statusFilter === key ? "default" : "outline"}
            aria-pressed={statusFilter === key} onClick={() => setStatusFilter(statusFilter === key ? "" : key)}>
            {name} · {format.format(count)}
          </Button>;
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <input type="search" aria-label={t("Search indicators", "ابحث في المؤشرات")}
          placeholder={t("Search indicators", "ابحث في المؤشرات")} value={query} onChange={event => setQuery(event.target.value)}
          className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" />
        <select aria-label={t("Indicator group", "مجموعة المؤشرات")} value={groupFilter}
          onChange={event => setGroupFilter(event.target.value)} className="max-w-full rounded-md border bg-background px-3 py-2 text-sm">
          <option value="">{t("All groups", "كل المجموعات")}</option>
          {groups.map((group, index) => <option key={index} value={index}>{getText(group.domain_label ?? group.label, language)}</option>)}
        </select>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {t(`${format.format(visible.length)} of ${format.format(rows.length)} statistical indicators`, `${format.format(visible.length)} من ${format.format(rows.length)} مؤشر إحصائي`)}
      </p>
      </div>}
      {(expert || domain !== undefined) && <div id={id} className={active ? "grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""}>
        <div className="min-w-0 overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr>
                <th scope="col" className="px-3 py-2 text-start">{t("Statistical indicator", "المؤشر الإحصائي")}</th>
                <th scope="col" className="px-3 py-2 text-start">{t("Coverage", "التغطية")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {visible.map(({ item, key, groupLabel }) => (
                <tr key={key} className={active?.key === key ? "bg-primary/10" : "hover:bg-muted/30"}>
                  <th scope="row" className="px-3 py-2 text-start">
                    <button type="button" className="text-start font-semibold text-primary underline-offset-4 hover:underline"
                      aria-expanded={active?.key === key} aria-controls={active?.key === key ? id + "-indicator-detail" : undefined}
                      onClick={() => { setSelected(active?.key === key ? undefined : key); setError(false); }}>
                      {itemLabel(item, language)}
                    </button>
                    <div className="text-xs font-normal text-muted-foreground">{groupLabel}</div>
                  </th>
                  <td className={`px-3 py-2 ${item.status === "inputs_present" ? "text-teal-800" : "text-amber-900"}`}>
                    {status[item.status] ?? t("Status unavailable", "الحالة غير متاحة")}
                  </td>
                </tr>
              ))}
              {!visible.length && <tr><td colSpan={2} className="px-3 py-4">{t("No matching indicators.", "لا توجد مؤشرات مطابقة.")}</td></tr>}
            </tbody>
          </table>
        </div>
        {active && <aside id={id + "-indicator-detail"} className="row-start-1 h-fit scroll-mt-64 space-y-2 rounded-lg border bg-card p-4 text-sm lg:col-start-2">
          <h3 className="font-semibold">{itemLabel(active.item, language)}</h3>
          {active.item.finding && <p dir="auto">{getText(active.item.finding.label, language)}</p>}
          {(active.item.note || active.item.calculation || active.item.population) && <details>
            <summary className="cursor-pointer font-medium">{t("Calculation and eligibility", "الحساب والأهلية")}</summary>
            <div className="space-y-1 pt-2 text-muted-foreground">
              {active.item.calculation && <p dir="auto">{getText(active.item.localized_calculation ?? active.item.calculation, language)}</p>}
              {active.item.population && <p dir="auto">{getText(active.item.localized_population ?? active.item.population, language)}</p>}
              {active.item.note && <p dir="auto">{getText(active.item.localized_note ?? active.item.note, language)}</p>}
            </div>
          </details>}
          {active.item.fields?.length > 0 && <div>
            <h4 className="font-semibold">{t("Linked fields", "الحقول المرتبطة")}</h4>
            <ul className="list-disc ps-5">{active.item.fields.map(field => <li key={field.id}>
              {[getText(field.label, language), sectionForField?.(field.id)].filter(Boolean).join(" · ")}
            </li>)}</ul>
          </div>}
          {active.item.routing_status && <p>{active.item.routing_status === "configured"
            ? t("A condition is configured in the plan. Test it in respondent preview after generation.", "هناك شرط مكوّن في الخطة. اختبره في معاينة المستجيب بعد التوليد.")
            : t("Eligibility is unverified. Review the planned condition and test it after generation.", "الأهلية غير متحققة. راجع الشرط المخطط واختبره بعد التوليد.")}</p>}
          {active.item.restore_id && onRestore && confirmRestore === active.key && active.item.restore_preview?.label &&
            <p dir="auto">{getText(active.item.restore_preview.label, language)}</p>}
          {active.item.restore_id && onRestore && <Button type="button" size="sm" disabled={Boolean(saving)}
            onClick={async () => {
              if (confirmRestore !== active.key) {
                setConfirmRestore(active.key);
                return;
              }
              setSaving(active.key);
              setError(false);
              try {
                await onRestore(active.item.restore_id!);
                setConfirmRestore(undefined);
              }
              catch { setError(true); }
              finally { setSaving(undefined); }
            }}>{confirmRestore === active.key ? t("Apply to saved plan", "طبّق على الخطة المحفوظة") :
              t("Review missing field", "راجع الحقل المفقود")}</Button>}
          {error && <p role="alert">{t("Could not restore the field. Retry or reopen the plan.", "تعذرت استعادة الحقل. حاول مرة أخرى أو أعد فتح الخطة.")}</p>}
        </aside>}
      </div>}
    </section>
  );
}
