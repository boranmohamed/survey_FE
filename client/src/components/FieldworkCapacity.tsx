import { useId, useState } from "react";
import { CalendarCheck, ClipboardList, Clock, Minus, Plus, SlidersHorizontal, Sparkles, Users, type LucideIcon } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { getText } from "@/lib/bilingual";
import type { FieldworkTiming } from "@shared/routes";
import type { ResearchAnalysis } from "@/lib/plannerBackend";
import { fieldworkEffort, requiredFieldworkTeam } from "@/lib/fieldworkPlanning";
import { fieldworkImpact } from "@/lib/researchImpact";

type Reference = { id: string; label: Parameters<typeof getText>[0] };
type Props = {
  language: "en" | "ar";
  prompt?: string;
  planVersion?: number;
  timing?: FieldworkTiming;
  research?: ResearchAnalysis;
  researchPending?: boolean;
  pending?: boolean;
  duplicates?: Reference[][];
  reusable?: Reference[];
  onStructure?: () => void;
  planFields?: ReadonlyMap<string, Reference>;
};

const currencies = ["AED", "USD", "EUR", "GBP", "JOD", "SAR", "QAR", "OMR", "KWD", "BHD", "EGP"];
const inputClass = "min-w-0 rounded-md border bg-card px-2 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const accent = "text-[hsl(176_81%_28%)]";

function normalizeDigits(value: string) {
  return value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 0x06f0 : 0x0660)))
    .replace(/٫/g, ".");
}

function requestedCount(prompt: string, unit: string) {
  const value = normalizeDigits(prompt).match(new RegExp(`(?:^|[^\\p{L}\\d.,٫٬+-])([0-9]+(?:[,٬][0-9]{3})*)[ \\t]*(?:${unit})(?![\\p{L}\\d])`, "iu"))?.[1];
  const count = Number(value?.replace(/[,٬]/g, ""));
  return Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

function requestedHours(prompt: string) {
  const match = normalizeDigits(prompt).match(/(?<![\w.,+-])(\d+(?:\.\d+)?)\s*(?:hours?(?: of interviewing)? (?:per day|daily)|ساعات? (?:مقابلات )?(?:يوميا|في اليوم))/i);
  const hours = Number(match?.[1]);
  return hours > 0 && hours <= 24 ? hours : undefined;
}

function AssumptionInput({ label, source, value, min, onChange, step = 1, max = Number.MAX_SAFE_INTEGER, quick }: {
  label: string; source: string; value: number; min: number; onChange: (value: number) => void;
  step?: number; max?: number;
  quick?: { icon: LucideIcon; min?: number; max: number; decrease: string; increase: string; sliderLabel: string };
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [extendedSliderMax, setExtendedSliderMax] = useState<number>();
  const whole = step === 1;
  const input = <input id={id} type="number" dir="ltr" inputMode={whole ? "numeric" : "decimal"} min={min} max={max} step={whole ? 1 : "any"}
    aria-describedby={`${id}-source`} value={draft ?? value} onBlur={() => setDraft(undefined)}
    onChange={event => {
      const next = event.currentTarget.valueAsNumber;
      if (whole ? Number.isSafeInteger(next) && next >= min && next <= max : next > min && next <= max) {
        setDraft(undefined);
        onChange(next);
      } else setDraft(event.currentTarget.value);
    }} className={quick
      ? "w-full min-w-0 rounded-md bg-transparent px-1 py-1 text-center text-xl font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      : inputClass} />;
  const sourceNote = <span id={`${id}-source`} className="text-xs text-muted-foreground">{source}</span>;

  if (!quick) return <div className="grid min-w-0 content-start gap-1 text-xs">
    <label htmlFor={id}>{label}</label>
    {input}
    {sourceNote}
  </div>;

  const Icon = quick.icon;
  const sliderMin = quick.min ?? min;
  const sliderMax = Math.min(max, Math.max(quick.max, extendedSliderMax ?? 0, value));
  const sliderValue = Math.max(sliderMin, Math.min(value, sliderMax));
  const adjust = (delta: number) => {
    const next = whole ? value + delta : Math.round(value / step + delta) * step;
    onChange(Math.max(whole ? min : sliderMin, Math.min(max, next)));
  };
  return <div className="grid min-w-0 gap-1.5 rounded-lg border bg-background/50 p-2.5 sm:gap-2 sm:p-3">
    <label htmlFor={id} className="flex items-center justify-between gap-2 font-medium">
      {label}
      <Icon aria-hidden="true" className={`size-4 shrink-0 ${accent}`} />
    </label>
    <div dir="ltr" className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
      <Button type="button" variant="outline" size="icon" className="size-9 rounded-full"
        aria-label={quick.decrease} disabled={value <= sliderMin} onClick={() => adjust(-1)}>
        <Minus aria-hidden="true" className="size-4" />
      </Button>
      {input}
      <Button type="button" variant="outline" size="icon" className="size-9 rounded-full"
        aria-label={quick.increase} disabled={value >= max} onClick={() => adjust(1)}>
        <Plus aria-hidden="true" className="size-4" />
      </Button>
    </div>
    <input type="range" dir="ltr" min={sliderMin} max={sliderMax} step={step} value={sliderValue}
      aria-label={quick.sliderLabel} onChange={event => {
        if (sliderMax > quick.max) setExtendedSliderMax(sliderMax);
        onChange(event.currentTarget.valueAsNumber);
      }}
      className="h-6 w-full min-w-0 cursor-pointer appearance-none rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
        [&::-webkit-slider-runnable-track]:h-2 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-muted
        [&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary
        [&::-moz-range-track]:h-2 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-muted
        [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary" />
    {sourceNote}
  </div>;
}

export function FieldworkCapacity({
  language, prompt = "", planVersion, timing, research, researchPending, pending, duplicates, reusable, onStructure, planFields,
}: Props) {
  const t = (en: string, ar: string) => language === "ar" ? ar : en;
  const titleId = useId();
  const profileId = useId();
  const resultId = useId();
  const [interviewsEdit, setInterviews] = useState<number>();
  const [teamEdit, setTeam] = useState<number>();
  const [selected, setSelected] = useState<"smaller" | "balanced" | "faster">();
  const [objective, setObjective] = useState<"deadline" | "team" | "time">("team");
  const [minutesEdit, setMinutes] = useState("");
  const [hoursEdit, setHours] = useState("");
  const [alternativeEdit, setAlternative] = useState("");
  const [cost, setCost] = useState("");
  const [currency, setCurrency] = useState("AED");
  const [alternativeBasis, setAlternativeBasis] = useState<string>();
  const [profileEdit, setProfile] = useState<string>();
  const [sizeEdit, setSize] = useState("");
  const [dwellingsEdit, setDwellings] = useState("");
  const [householdsEdit, setHouseholds] = useState("");
  const [deadlineEdit, setDeadline] = useState<string>();
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const n = (value: number) => <bdi>{format.format(value)}</bdi>;

  const duration = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const rounded = Math.round(seconds);
    const minutesPart = Math.floor(rounded / 60);
    const secondsPart = rounded % 60;
    const minutesLabel = t(minutesPart === 1 ? "minute" : "minutes", "دقيقة");
    const secondsLabel = t(secondsPart === 1 ? "second" : "seconds", "ثانية");
    return <>{minutesPart > 0 && <>{n(minutesPart)} {minutesLabel}</>}
      {minutesPart > 0 && secondsPart > 0 && t(" and ", " و")}
      {(secondsPart > 0 || !minutesPart) && <>{n(secondsPart)} {secondsLabel}</>}</>;
  };
  const configured = timing?.requirements;
  const fallbackPrompt = timing?.has_original_prompt ? "" : prompt;
  const plannedInterviews = requestedCount(fallbackPrompt, "interviews?|مقابل(?:ة|ات)");
  const plannedTeam = requestedCount(fallbackPrompt, "researchers?|interviewers?|باحث(?:اً|ًا|ين|ون|ان|ة|ات)?");
  const plannedHours = requestedHours(fallbackPrompt);
  const deadlineDefault = configured?.working_days?.value ?? requestedCount(fallbackPrompt, "working days?|workdays?|أيام عمل|يوم(?:اً|ًا)? عمل");
  const deadlineInput = deadlineEdit ?? deadlineDefault ?? "";
  const deadline = Number(deadlineInput);
  const aiProfiles = research?.status === "ready" ? research.fieldwork_profiles ?? [] : [];
  const profiles = timing?.complete ? [...timing.profiles, ...aiProfiles] : [];
  const suggested = research?.status === "ready" ? research.fieldwork : undefined;
  const profile = profiles.find(item => item.id === profileEdit) ?? profiles[0];
  const vacant = profile?.unit === "dwelling";
  const repeated = timing?.repeated_people && !vacant;
  const sharedBuilding = timing?.levels.includes("building") && timing.levels.includes("dwelling");
  const sharedDwelling = timing?.levels.includes("dwelling") && timing.levels.includes("household") && !vacant;
  const defaultSize = configured?.household_size?.value ?? 4;
  const householdSize = repeated ? Number(sizeEdit || defaultSize) : 1;
  const dwellingsPerBuilding = sharedBuilding ? Number(dwellingsEdit || 2) : 1;
  const householdsPerDwelling = sharedDwelling ? Number(householdsEdit || 1) : 1;
  const defaultInterviews = (configured?.interviews?.source === "request" ? configured.interviews.value : plannedInterviews ?? configured?.interviews?.value) ?? 1000;
  const defaultTeam = (configured?.researchers?.source === "request" ? configured.researchers.value : plannedTeam ?? configured?.researchers?.value) ?? 20;
  const interviews = interviewsEdit ?? defaultInterviews;
  const baselineTeam = teamEdit ?? defaultTeam;
  const validGrouping = [householdSize, dwellingsPerBuilding, householdsPerDwelling].every(value => Number.isSafeInteger(value) && value > 0) && householdSize <= 100;
  const effort = profile && validGrouping ? fieldworkEffort(profile, interviews, householdSize, dwellingsPerBuilding, householdsPerDwelling) : undefined;
  const baselineEffort = effort && interviews > 0 ? effort
    : profile && validGrouping ? fieldworkEffort(profile, 1, householdSize, dwellingsPerBuilding, householdsPerDwelling) : undefined;
  const initialMinutes = baselineEffort && baselineEffort.high / (interviews || 1) / 60;
  const scenarios = [
    { id: "smaller", label: t("Smaller team", "فريق أصغر"), team: Math.max(1, Math.floor(baselineTeam * 0.75)) },
    { id: "balanced", label: t("Balanced team", "فريق متوازن"), team: baselineTeam },
    { id: "faster", label: t("Faster execution", "تنفيذ أسرع"), team: Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(baselineTeam * 1.5)) },
  ] as const;
  const active = scenarios.find(scenario => scenario.id === selected);
  const team = active?.team ?? baselineTeam;
  const minutes = Number(minutesEdit || initialMinutes || 60);
  const defaultHours = configured?.daily_hours?.source === "request" ? configured.daily_hours.value : plannedHours ?? configured?.daily_hours?.value ?? 6;
  const dailyHours = Number(hoursEdit || defaultHours);
  const alternative = alternativeEdit === "" ? undefined : Number(alternativeEdit);
  const unavailable = !minutesEdit && (pending || Boolean(profile && !validGrouping));
  const modelSeconds = minutesEdit ? undefined : effort?.high;
  const result = unavailable ? undefined : fieldworkImpact(interviews, minutes, team, dailyHours, undefined, undefined, modelSeconds);
  const rate = cost === "" ? undefined : Number(cost);
  const validRate = rate != null && Number.isFinite(rate) && rate >= 0;
  const basis = JSON.stringify([planVersion, profile?.id, minutesEdit, householdSize, dwellingsPerBuilding, householdsPerDwelling]);
  const alternativeNeedsReview = alternative != null && (pending || alternativeBasis !== basis);
  const comparison = result && alternative != null && !alternativeNeedsReview
    ? fieldworkImpact(interviews, minutes, team, dailyHours, alternative, validRate ? rate : undefined, modelSeconds)
    : undefined;
  const staffCost = result && validRate ? result.hours * rate : undefined;
  const money = (value: number) => <bdi>{new Intl.NumberFormat(language, { style: "currency", currency, maximumFractionDigits: 2 }).format(value)}</bdi>;
  const targetTeam = result && requiredFieldworkTeam(result.hours, dailyHours, deadline);
  const illustrative = t("Illustrative assumption", "افتراض توضيحي");
  const fromPrompt = t("From your survey request", "من طلب الاستبيان");
  const organization = t("Organization default", "الإعداد الافتراضي للمؤسسة");
  const adjusted = t("Your adjustment", "تعديلك");
  const source = (key: "interviews" | "researchers" | "daily_hours", fromOriginal?: number) =>
    configured?.[key]?.source === "request" || fromOriginal ? fromPrompt : configured?.[key] ? organization : illustrative;
  const conditional = Boolean(profile && (timing?.conditional_runtime || profile.unresolved.length));
  const durationSource = minutesEdit ? t("Duration override", "مدة عدّلتها") : profile
    ? aiProfiles.includes(profile) ? t("Hypothetical respondent profile", "ملف مستجيب افتراضي")
      : conditional ? t("Survey estimate · Conditional scenario", "تقدير الاستبيان · سيناريو مشروط")
      : t("Survey estimate · Planned collection path", "تقدير الاستبيان · مسار الجمع المخطط")
    : illustrative;
  const interviewLabel = vacant ? t("Dwelling visits", "زيارات المساكن") : t("Interviews", "عدد المقابلات");
  const teamLabel = t("Researchers", "عدد الباحثين");
  const hoursLabel = t("Hours per researcher per day", "الساعات لكل باحث يومياً");
  const interviewsSource = interviewsEdit != null ? adjusted : source("interviews", plannedInterviews);
  const teamSource = teamEdit != null ? adjusted : source("researchers", plannedTeam);
  const hoursSource = hoursEdit ? adjusted : source("daily_hours", plannedHours);
  const editTeam = (value: number) => { setTeam(value); setSelected(undefined); };
  const collectionOpportunities = research?.status === "ready"
    ? research.opportunities.filter(item => item.category === "collection_effort").slice(0, 3) : [];
  const complexity = Object.values(timing?.complexity ?? {}).flat();
  const chosenComplexity = suggested?.complexity_field_ids.flatMap(id => complexity.find(field => field.id === id) ?? []) ?? [];
  const fieldLabels = (fields: Reference[]) => fields.map(field => getText(field.label, language) || field.id).join(t(", ", "، "));
  const scenarioFields = Object.values(timing?.opportunities ?? {}).flat();
  const fieldById = new Map([...complexity, ...scenarioFields].map(field => [field.id, field]));
  const namedFields = (ids: string[]) => fieldLabels(ids.flatMap(id => planFields?.get(id) ?? fieldById.get(id) ?? []));
  const resetFieldworkInputs = () => {
    setInterviews(undefined);
    setTeam(undefined);
    setSelected(undefined);
    setHours("");
  };
  const reset = () => {
    resetFieldworkInputs();
    setMinutes("");
    setAlternative("");
    setAlternativeBasis(undefined);
    setCost("");
    setProfile(undefined);
    setSize("");
    setDwellings("");
    setHouseholds("");
    setDeadline(undefined);
    setCurrency("AED");
  };
  const metrics = [
    { label: vacant ? t("Dwelling visit duration", "مدة زيارة المسكن") : t("Interview duration", "مدة المقابلة"), value: unavailable ? "—" : duration(minutes * 60), note: pending && !minutesEdit ? t("Pending save", "بانتظار الحفظ") : durationSource },
    { label: vacant ? t("Collection hours", "ساعات الجمع") : t("Interviewing hours", "ساعات المقابلات"), value: result ? n(result.hours) : "—" },
    { label: vacant ? t("Dwelling visits per day", "زيارات المساكن يومياً") : t("Interviews per day", "المقابلات يومياً"), value: result ? n(team * dailyHours / (minutes / 60)) : "—" },
  ];

  const objectives = [
    { id: "deadline", Icon: CalendarCheck, label: t("Meet my deadline", "التزم بالموعد") },
    { id: "team", Icon: Users, label: t("Use my current team", "استخدم فريقي الحالي") },
    { id: "time", Icon: Clock, label: t("Save time", "وفّر الوقت") },
  ] as const;
  const alternativeLabel = vacant ? t("Alternative minutes per visit", "المدة البديلة للزيارة بالدقائق")
    : t("Alternative minutes per interview", "المدة البديلة للمقابلة بالدقائق");
  const settingsLabel = t("Settings", "الإعدادات");
  const title = t("Plan your fieldwork smarter", "خطّط لتنفيذ بحثك بذكاء");
  const editAlternative = (value: string) => {
    setAlternative(value);
    setAlternativeBasis(basis);
  };

  return (
    <section lang={language} dir={language === "ar" ? "rtl" : "ltr"} aria-labelledby={titleId}
      className="min-w-0 space-y-3 rounded-xl border bg-card p-3 text-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 id={titleId} className="flex min-w-0 items-center gap-2 text-base font-semibold sm:text-lg">
          <Sparkles aria-hidden="true" className={`size-4 shrink-0 ${accent}`} />
          {title}
        </h3>
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" size="sm" variant="ghost" className="h-9 min-w-9 gap-1.5 px-2 text-muted-foreground">
              <SlidersHorizontal aria-hidden="true" className="size-4" />
              <span className="sr-only sm:not-sr-only">{settingsLabel}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent aria-label={settingsLabel} dir={language === "ar" ? "rtl" : "ltr"} lang={language}
            align={language === "ar" ? "start" : "end"} className="max-h-[var(--radix-popover-content-available-height)] w-[24rem] max-w-[var(--radix-popover-content-available-width)] overflow-y-auto"
            collisionPadding={12}>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2">
              <AssumptionInput label={interviewLabel} source={interviewsSource} value={interviews} min={0} onChange={setInterviews} />
              <AssumptionInput label={teamLabel} source={teamSource} value={baselineTeam} min={1} onChange={editTeam} />
              <label className="grid min-w-0 content-start gap-1 text-xs">
                {t("Daily interviewing hours per researcher", "ساعات المقابلات اليومية لكل باحث")}
                <input type="number" dir="ltr" min={0} max={24} step="any" value={hoursEdit} placeholder={format.format(defaultHours)}
                  onChange={event => setHours(event.currentTarget.value)} className={inputClass} />
              </label>
              <label className="grid min-w-0 content-start gap-1 text-xs">
                {vacant ? t("Minutes per visit", "الدقائق لكل زيارة") : t("Minutes per interview", "الدقائق لكل مقابلة")}
                <input type="number" dir="ltr" min={0} step="any" value={minutesEdit} placeholder={format.format(initialMinutes ?? 60)}
                  onChange={event => setMinutes(event.currentTarget.value)} className={inputClass} />
              </label>
              {profiles.length > 1 && <label htmlFor={profileId} className="col-span-2 grid min-w-0 gap-1 text-xs">
                {t("Respondent profile", "ملف المستجيب")}
                <select id={profileId} className={inputClass} value={profile?.id ?? ""} onChange={event => setProfile(event.currentTarget.value)}>
                  {profiles.map(item => <option key={item.id} value={item.id}>{getText(item.label, language) || item.id}
                    {(suggested?.profile_ids.includes(item.id) || aiProfiles.includes(item)) ? t(" · AI suggested", " · اقتراح ذكي") : ""}
                  </option>)}
                </select>
              </label>}
              {[
                ...(repeated ? [{ label: t("People per household", "عدد الأفراد لكل أسرة"), value: sizeEdit, set: setSize, fallback: defaultSize, max: 100 }] : []),
                ...(sharedBuilding ? [{ label: t("Dwellings per building", "المساكن لكل مبنى"), value: dwellingsEdit, set: setDwellings, fallback: 2, max: undefined }] : []),
                ...(sharedDwelling ? [{ label: t("Households per dwelling", "الأسر لكل مسكن"), value: householdsEdit, set: setHouseholds, fallback: 1, max: undefined }] : []),
              ].map(field => <label key={field.label} className="grid min-w-0 gap-1 text-xs">
                {field.label}
                <input type="number" dir="ltr" min={1} max={field.max} step={1} value={field.value}
                  placeholder={format.format(field.fallback)} onChange={event => field.set(event.currentTarget.value)} className={inputClass} />
              </label>)}
              <label className="col-span-2 grid min-w-0 gap-1 border-t pt-2 text-xs">
                {t("Staffing scenario", "سيناريو حجم الفريق")}
                <select className={inputClass} value={selected ?? ""} onChange={event => {
                  setSelected(scenarios.find(scenario => scenario.id === event.currentTarget.value)?.id);
                }}>
                  <option value="">{t("Current team", "الفريق الحالي")}</option>
                  {scenarios.map(scenario => <option key={scenario.id} value={scenario.id}>
                    {scenario.label} · {format.format(scenario.team)}
                  </option>)}
                </select>
              </label>
              <label className="grid min-w-0 content-start gap-1 text-xs">
                {t("Hourly staff cost (optional)", "تكلفة ساعة عمل الباحث (اختياري)")}
                <input type="number" dir="ltr" min={0} step="any" value={cost}
                  onChange={event => setCost(event.currentTarget.value)} className={inputClass} />
              </label>
              <label className="grid min-w-0 content-start gap-1 text-xs">
                {t("Staff cost currency", "عملة تكلفة الباحث")}
                <select dir="ltr" className={inputClass} value={currency} onChange={event => setCurrency(event.currentTarget.value)}>
                  {currencies.map(code => <option key={code}>{code}</option>)}
                </select>
              </label>
            </div>
            {rate != null && !validRate && <p role="alert" className="mt-2 text-xs text-destructive">{t("Enter a nonnegative hourly cost.", "أدخل تكلفة ساعة عمل تساوي صفراً أو أكثر.")}</p>}
            <Button type="button" variant="outline" size="sm" className="mt-3" onClick={reset}>{t("Reset assumptions", "إعادة ضبط الافتراضات")}</Button>
          </PopoverContent>
        </Popover>
      </div>

      <div role="group" aria-label={t("Planning objective", "هدف التخطيط")} className="grid gap-1.5 sm:grid-cols-3">
        {objectives.map(({ id, Icon, label }) => <Button key={id} type="button" variant="outline" aria-pressed={objective === id}
          aria-controls={resultId} className={`h-auto min-h-10 min-w-0 justify-start gap-2 whitespace-normal px-2.5 py-2 text-start text-xs sm:justify-center sm:text-sm ${objective === id ? "border-primary bg-primary/10 text-foreground" : "bg-background/50"}`}
          onClick={() => setObjective(id)}>
          <Icon aria-hidden="true" className={`size-4 shrink-0 ${accent}`} />
          {label}
        </Button>)}
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <AssumptionInput label={interviewLabel} source={interviewsSource} value={interviews} min={0} onChange={setInterviews}
          quick={{
            icon: ClipboardList, max: Math.min(Number.MAX_SAFE_INTEGER, Math.max(5000, defaultInterviews * 2)),
            decrease: vacant ? t("Decrease dwelling visits", "قلّل زيارات المساكن") : t("Decrease interviews", "قلّل عدد المقابلات"),
            increase: vacant ? t("Increase dwelling visits", "زد زيارات المساكن") : t("Increase interviews", "زد عدد المقابلات"),
            sliderLabel: vacant ? t("Adjust dwelling visits", "اضبط زيارات المساكن") : t("Adjust interviews", "اضبط عدد المقابلات"),
          }} />
        <AssumptionInput label={teamLabel} source={active ? t("Hypothetical staffing scenario", "سيناريو افتراضي لحجم الفريق") : teamSource}
          value={team} min={1} onChange={editTeam}
          quick={{
            icon: Users, max: Math.min(Number.MAX_SAFE_INTEGER, Math.max(100, defaultTeam * 2)),
            decrease: t("Decrease researchers", "قلّل عدد الباحثين"), increase: t("Increase researchers", "زد عدد الباحثين"),
            sliderLabel: t("Adjust researchers", "اضبط عدد الباحثين"),
          }} />
        <AssumptionInput label={hoursLabel} source={hoursSource} value={dailyHours} min={0} max={24} step={0.25}
          onChange={value => setHours(String(value))}
          quick={{
            icon: Clock, min: 0.25, max: 24,
            decrease: t("Decrease daily hours", "قلّل الساعات اليومية"), increase: t("Increase daily hours", "زد الساعات اليومية"),
            sliderLabel: t("Adjust daily hours", "اضبط الساعات اليومية"),
          }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <p className="text-xs text-muted-foreground">{t("Changes apply only to this estimate.", "تُطبَّق التغييرات على هذا التقدير فقط.")}</p>
        <Button type="button" size="sm" variant="ghost" className="h-8 px-2"
          disabled={interviewsEdit == null && teamEdit == null && !selected && !hoursEdit} onClick={resetFieldworkInputs}>
          {t("Reset fieldwork inputs", "أعد ضبط مدخلات العمل الميداني")}
        </Button>
      </div>

      <div id={resultId} className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3 sm:p-4">
        {objective === "deadline" && <label className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
          {t("Target working days", "أيام العمل المستهدفة")}
          <input type="number" dir="ltr" inputMode="numeric" min={1} max={Number.MAX_SAFE_INTEGER} step={1}
            value={deadlineInput} onChange={event => setDeadline(event.currentTarget.value)}
            className={`${inputClass} w-24`} />
          {(deadlineEdit || deadlineDefault) && <span aria-hidden="true" className="text-xs font-normal text-muted-foreground">{deadlineEdit != null ? adjusted : fromPrompt}</span>}
        </label>}
        {objective === "time" && <div className="flex flex-wrap items-center gap-2">
          <label className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
            {alternativeLabel}
            <input type="number" dir="ltr" inputMode="decimal" min={0} step="any" value={alternativeEdit}
              onChange={event => editAlternative(event.currentTarget.value)} className={`${inputClass} w-24`} />
          </label>
          {result && minutes > 5 && <Button type="button" size="sm" variant="outline"
            onClick={() => editAlternative(String(Number((minutes - 5).toFixed(6))))}>
            {t("Try 5 minutes less", "جرّب تقليل المدة 5 دقائق")}
          </Button>}
        </div>}
        <div role="status" className="space-y-1.5">
          {objective === "team" && <>
            <p className="text-xs font-medium text-muted-foreground">{t("Estimated duration", "المدة المقدّرة")}</p>
            {result && <p className="flex flex-wrap items-baseline gap-x-2">
              <strong className={`text-3xl font-semibold leading-none tabular-nums ${accent}`}>{n(Math.ceil(result.days))}</strong>
              <span className="font-medium">{t(Math.ceil(result.days) === 1 ? "working day" : "working days", Math.ceil(result.days) === 1 ? "يوم عمل" : "أيام عمل")}</span>
            </p>}
          </>}
          {objective === "deadline" && (targetTeam != null ? <>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <strong className={`text-3xl font-semibold leading-none tabular-nums ${accent}`}>{n(targetTeam)}</strong>
              <span className="font-medium">{t(targetTeam === 1 ? "researcher required" : "researchers required", "عدد الباحثين المطلوب")}</span>
            </p>
            <p className="text-xs text-muted-foreground">{targetTeam > team
              ? language === "ar" ? <>أضف {n(targetTeam - team)} إلى فريقك المكوّن من {n(team)} باحثاً.</>
                : <>Add {n(targetTeam - team)} to your team of {n(team)}.</>
              : t("Your selected team can meet this target.", "يمكن لفريقك المحدد الالتزام بهذا الموعد.")}</p>
          </> : deadlineInput === "" ? <p className="text-muted-foreground">{t("Enter your target to see how many researchers you need.", "أدخل المدة المستهدفة لمعرفة عدد الباحثين المطلوب.")}</p>
            : result && <p className="text-destructive">{t("Enter a positive whole number of working days.", "أدخل عدداً صحيحاً موجباً لأيام العمل.")}</p>)}
          {objective === "time" && <>
            {alternative == null && <p className="text-muted-foreground">{t("Enter a duration you could achieve to compare it with the current estimate.", "أدخل مدة يمكنك تحقيقها لمقارنتها بالتقدير الحالي.")}</p>}
            {alternativeNeedsReview && <p className="text-muted-foreground">{t("The plan or estimate changed. Review your alternative duration.", "تغيّرت الخطة أو المدة المقدّرة. راجع المدة البديلة.")}</p>}
            {alternative != null && !alternativeNeedsReview && result && !comparison && <p className="text-destructive">
              {t("Enter a valid alternative duration of zero minutes or more.", "أدخل مدة بديلة صالحة تساوي صفر دقيقة أو أكثر.")}
            </p>}
            {comparison?.savedHours != null && <>
              <p className="text-xs font-medium text-muted-foreground">{t("Hypothetical scenario · Your duration", "سيناريو افتراضي · المدة التي أدخلتها")}</p>
              <p className="flex flex-wrap items-baseline gap-x-2">
                <strong className={`text-3xl font-semibold leading-none tabular-nums ${accent}`}>{n(Math.abs(comparison.savedHours))}</strong>
                <span className="font-medium">{comparison.savedHours < 0 ? t("extra interviewing hours", "ساعات مقابلات إضافية") : t("interviewing hours saved", "ساعات مقابلات موفّرة")}</span>
              </p>
              <p>{n(Math.abs(comparison.savedDays!))} {comparison.savedHours < 0 ? t("extra team days", "أيام إضافية للفريق") : t("team days saved", "أيام موفّرة للفريق")}</p>
              <dl className="space-y-1 text-xs text-muted-foreground">
                <div><dt className="inline">{t("Alternative interviewing hours", "ساعات المقابلات البديلة")}</dt>{" · "}<dd className="inline font-medium">{n(comparison.alternativeHours!)}</dd></div>
                <div><dt className="inline">{t("Alternative team interviewing days", "أيام المقابلات البديلة للفريق")}</dt>{" · "}<dd className="inline font-medium">{n(comparison.alternativeDays!)}</dd></div>
                <div><dt className="inline">{t("Interview duration change", "التغيّر في مدة المقابلة")}</dt>{" · "}<dd className="inline font-medium">
                  <bdi>{new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(-comparison.reduction! / 100)}</bdi>
                </dd></div>
                {comparison.staffValue != null && <div><dt className="inline">{t("Potential staff time value", "القيمة المحتملة لوقت الباحثين")}</dt>{" · "}<dd className="inline font-medium">{money(comparison.staffValue)}</dd></div>}
              </dl>
            </>}
          </>}
        </div>
        {objective === "time" && alternativeNeedsReview && !pending && <Button type="button" size="sm" variant="outline" onClick={() => setAlternativeBasis(basis)}>
          {t("Compare with updated estimate", "قارن بالتقدير المحدّث")}
        </Button>}
      </div>

      {objective === "time" && researchPending && <p className="text-xs text-muted-foreground" aria-live="polite">
        {t("Reviewing your survey for ways to save time…", "جارٍ مراجعة الاستبيان للبحث عن فرص لتوفير الوقت…")}
      </p>}
      {objective === "time" && !pending && (scenarioFields.length > 0 || !!duplicates?.length || !!reusable?.length || collectionOpportunities.length > 0 || !!profile?.skipped.length) &&
        <details open className="rounded-md border bg-background/50 p-2.5 text-xs">
          <summary className="cursor-pointer font-medium">{t("Collection efficiency opportunities", "فرص تحسين كفاءة الجمع")}</summary>
          <ul className="mt-2 space-y-1.5">
            {collectionOpportunities.map(item => <li key={item.id}>
              <strong>{t("AI proposal", "اقتراح الذكاء الاصطناعي")} · <bdi>{getText(item.title, language)}</bdi></strong> · <bdi>{getText(item.proposed_action, language)}</bdi>
              {namedFields(item.field_ids) && <> · <bdi>{namedFields(item.field_ids)}</bdi></>}
              {item.feasibility === "unsupported" && <> · {t("Runtime verification or implementation required", "يتطلب التحقق من التشغيل أو التنفيذ")}</>}
              {item.feasibility === "confirm" && !item.missing_prerequisites.length && <> · {t("Confirm prerequisites", "تحقّق من المتطلبات")}</>}
              {item.missing_prerequisites.map((prerequisite, index) => <p key={index} className="text-muted-foreground"><bdi>{getText(prerequisite, language)}</bdi></p>)}
            </li>)}
            {!!profile?.skipped.length && <li>{conditional
              ? t("Modeled skips. Verify routing in collection before using this estimate.", "تجاوزات تقديرية. تحقّق من قواعد الانتقال أثناء الجمع قبل استخدام هذا التقدير.")
              : t("Planned skips already included in this estimate", "التجاوزات المخططة مشمولة في هذا التقدير")} · {n(profile.skipped.length)}. {namedFields(profile.skipped.slice(0, 3))}</li>}
            {!!timing?.opportunities.calculation?.length && <li>{t("Possible calculation after runtime verification. Timing includes manual entry", "حساب محتمل بعد التحقق من التشغيل. يشمل التوقيت الإدخال اليدوي")} · {fieldLabels(timing.opportunities.calculation)}</li>}
            {!!timing?.opportunities.prefill?.length && <li>{t("Prefill requires runtime and source verification. Timing includes manual entry", "تتطلب التعبئة المسبقة التحقق من التشغيل والمصدر. يشمل التوقيت الإدخال اليدوي")} · {fieldLabels(timing.opportunities.prefill.slice(0, 5))}</li>}
            {!!timing?.opportunities.post_survey?.length && <li>{t("Separate post-survey activity, outside interview time", "نشاط منفصل بعد الاستبيان خارج وقت المقابلة")} · {fieldLabels(timing.opportunities.post_survey.slice(0, 3))}</li>}
            {!!duplicates?.length && <li>{t("Review potentially redundant questions while preserving their objectives", "راجع الأسئلة التي قد تكون مكررة مع الحفاظ على أهدافها")} · {fieldLabels(duplicates.slice(0, 3).map(group => group[0]))}</li>}
            {!!reusable?.length && <li>{t("Reuse existing answers across indicators with the same definitions and eligibility", "أعد استخدام الإجابات بين المؤشرات ذات التعريفات وشروط الأهلية نفسها")} · {fieldLabels(reusable.slice(0, 3))}</li>}
          </ul>
          {(!!duplicates?.length || !!reusable?.length) && <Button size="sm" variant="outline" className="mt-2" onClick={onStructure}>
            {t("Review planned sections", "راجع الأقسام المخططة")}
          </Button>}
        </details>}

      <div className="space-y-2">
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[
            ...metrics,
            ...(staffCost != null && Number.isFinite(staffCost) ? [{ label: t("Estimated interviewing staff cost", "التكلفة التقديرية لفريق المقابلات"), value: money(staffCost), note: t("Based on your hourly cost", "بناءً على تكلفة الساعة التي أدخلتها") }] : []),
          ].map(metric => <div key={metric.label} className="min-w-0 break-words rounded-lg border bg-background/50 p-3">
            <dt className="text-xs text-muted-foreground">{metric.label}</dt>
            <dd className="font-semibold tabular-nums">{metric.value}</dd>
            {metric.note && <dd className="text-xs text-muted-foreground">{metric.note}</dd>}
          </div>)}
        </dl>
        {profile && profiles.length > 1 && <p className="border-t pt-2 text-xs text-muted-foreground">
          {t("Respondent profile", "ملف المستجيب")} · <bdi>{getText(profile.label, language) || profile.id}</bdi>
        </p>}
      </div>
      {pending ? <p className="text-xs text-muted-foreground">{t("Save plan changes to refresh the survey estimate.", "احفظ تغييرات الخطة لتحديث تقدير الاستبيان.")}</p>
        : profile && profileEdit && profile.id !== profileEdit ? <p className="text-xs text-muted-foreground">{t("The previous profile is unavailable. The estimate uses the displayed profile.", "ملف المستجيب السابق غير متاح. يستخدم التقدير الملف المعروض.")}</p>
        : !profile && !minutesEdit && <p className="text-xs text-muted-foreground">{t("The plan has no detailed timing. The calculator uses an illustrative duration.", "لا تتضمن الخطة توقيتاً مفصلاً. تستخدم الحاسبة مدة توضيحية.")}</p>}
      {!unavailable && !result && <p role="alert" className="text-xs text-destructive">{t("Enter a positive duration and up to 24 interviewing hours per day.", "أدخل مدة موجبة وساعات مقابلات يومية أكبر من صفر ولا تتجاوز 24.")}</p>}
      {profile && !validGrouping && !minutesEdit && <p role="alert" className="text-xs text-destructive">{t(
        "Use positive whole numbers for shared records and 1 to 100 people per household.",
        "استخدم أعداداً صحيحة موجبة للسجلات المشتركة ومن 1 إلى 100 فرد لكل أسرة.",
      )}</p>}

      <details className="border-t pt-2 text-xs">
        <summary className="cursor-pointer font-medium text-muted-foreground">{t("How this estimate is calculated", "كيف نحسب هذا التقدير")}</summary>
        {result && <p className="mt-2 text-muted-foreground">
          {n(result.days)} {t("working days before rounding", "يوم عمل قبل التقريب")}
          {" · "}{n(result.hours / team)} {t("interviewing hours per researcher", "ساعة مقابلات لكل باحث")}
        </p>}
        {profile && profiles.length > 1 && <p className="mt-2 text-muted-foreground">{t(
          "Results cover the selected profile. A survey-wide average requires respondent proportions.",
          "تخصّ النتائج الملف المحدد. يتطلب حساب متوسط الاستبيان معرفة نسب المستجيبين.",
        )}</p>}
        {conditional && <p className="mt-2 text-muted-foreground">{t(
          "Workload uses the upper end of the estimated range where eligibility or collection details need verification.",
          "يُحسب عبء العمل باستخدام الحد الأعلى للنطاق عند الحاجة إلى التحقق من الأهلية أو تفاصيل الجمع.",
        )}</p>}
        {profile && baselineEffort && <div className="mt-2 space-y-1 text-xs text-muted-foreground">
          <p>{t("Timing uses question type, choice-list length and eligible sections.", "يعتمد التوقيت على نوع السؤال وطول قائمة الخيارات والأقسام المؤهلة.")}</p>
          {repeated && <p>{t("Person-level assumptions in this profile apply to each repeated record.", "تنطبق افتراضات الأفراد في هذا الملف على كل سجل متكرر.")}</p>}
          {sharedBuilding && <p>{n(dwellingsPerBuilding)} {t("dwellings per building", "مسكن لكل مبنى")}</p>}
          {sharedDwelling && <p>{n(householdsPerDwelling)} {t("households per dwelling", "أسرة لكل مسكن")}</p>}
          {baselineEffort.low !== baselineEffort.high && <p>{t("Estimated range per collection unit", "النطاق التقديري لكل وحدة جمع")} · {duration(baselineEffort.low / (interviews || 1))} – {duration(baselineEffort.high / (interviews || 1))}</p>}
          {chosenComplexity.length > 0 && <p>{t("AI highlighted these timing factors", "أبرز الذكاء الاصطناعي عوامل التوقيت التالية")} · {fieldLabels(chosenComplexity)}</p>}
        </div>}
        <p className="mt-2 text-xs text-muted-foreground">{t(
          "Estimates cover interviewing only and exclude travel, training, breaks, administration, callbacks, nonresponse and implementation costs.",
          "تشمل التقديرات وقت المقابلات فقط وتستثني التنقل والتدريب والاستراحات والإدارة وإعادة الاتصال وعدم الاستجابة وتكاليف التنفيذ.",
        )}</p>
      </details>
    </section>
  );
}
