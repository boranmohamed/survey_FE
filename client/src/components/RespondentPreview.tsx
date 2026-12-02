import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type Label = { ar?: string; en?: string };
type Option = { id: string; label: Label };
type Answer = string | string[] | Record<string, string>;
type Answers = Record<string, Answer>;
type Specifications = Record<string, Record<string, string>>;
type Responses = { answers: Answers; specifications: Specifications };
type Predicate = { field_id: string; values?: string[]; excluded_values?: string[]; minimum?: number; maximum?: number };
type NumericComponent = { id: string; label: Label; minimum: number; maximum: number; integer?: boolean };
type Control = {
  id: string;
  spec_id?: string;
  label: Label;
  type: string;
  settings?: {
    props?: { options?: Option[]; scale?: { min: number; max: number; labels?: Record<string, Label> } };
    validations?: { required?: boolean; min?: number; max?: number; integer?: boolean; pattern?: string };
  };
  source_reference?: { rows?: number[] };
  constraints?: {
    minimum?: number;
    maximum?: number;
    minimum_age?: number;
    age_eligibility?: Record<string, number>;
    option_minimum_ages?: Record<string, number>;
    derived_from?: string[];
    read_only?: boolean;
    integer?: boolean;
    pattern?: string;
    numeric_components?: NumericComponent[];
    age_from?: { field_id: string; reference_date?: string; manual_fallback: boolean };
    show_when?: Predicate[];
    show_when_any?: Predicate[][];
    option_when?: Record<string, Predicate[]>;
    specify_options?: Record<string, { required?: boolean }>;
    exclusive_option_ids?: string[];
    searchable?: boolean;
    terminate_after?: { values: string[]; reason: "supervisor" | "dwelling" };
  };
};
type Operand = { type: string; value?: string | number | (string | number)[] };
type Condition = { leftOperand: Operand; operator: string; rightOperand: Operand };
type Rule = { if: { when: Condition[]; logicalOperator: "AND" | "OR"; then: { type: string; target?: { ids: string[] } }[] } };
type Survey = { id?: string; survey_id?: string; language: string; title: Label; pages: { id: string; title: Label; controls: Control[] }[]; rules?: Rule[] };

const idOf = (control: Control) => control.spec_id || control.id;
const optionsOf = (control?: Control) => control?.settings?.props?.options ?? [];
const censusRoster = ["census-47", "census-48", "census-49", "census-50", "census-51"];
const textAnswer = (value: Answer | undefined) => typeof value === "string" ? value : undefined;
const ageOf = (answers: Answers) => {
  const value = answers["census-64"];
  return typeof value === "string" && value.trim() ? Number(value) : undefined;
};

function matches(condition: Condition, values: Answers, controls: Map<string, Control>) {
  const key = String(condition.leftOperand.value);
  const control = controls.get(key);
  const left = condition.leftOperand.type === "question" ? values[control ? idOf(control) : key] : condition.leftOperand.value;
  const right = condition.rightOperand.value;
  const answers = Array.isArray(left) ? left : typeof left === "number" || typeof left === "string" && left !== "" ? [left] : [];
  const answered = answers.length > 0;
  const equals = (value: string | number | undefined) => answers.some(answer => {
    if (answer === value) return true;
    if (typeof value === "number" && typeof answer === "string" && /^-?\d+(?:\.\d+)?$/.test(answer)) {
      return Number(answer) === value;
    }
    const options = optionsOf(control);
    if (options.some(option => option.id === value)) return false;
    const legacy = options.filter(option => option.label.ar === value || option.label.en === value);
    return legacy.length === 1 && legacy[0].id === answer;
  });
  const single = Array.isArray(right) ? undefined : right;
  switch (condition.operator) {
    case "equal_to": return answered && equals(single);
    case "not_equal_to": return answered && !equals(single);
    case "is_null": return !answered;
    case "is_not_null": return answered;
    case "in": return answered && Array.isArray(right) && right.some(equals);
    case "not_in": return answered && Array.isArray(right) && !right.some(equals);
    case "greater_than": return answered && typeof single === "number" && Number(left) > single;
    case "less_than": return answered && typeof single === "number" && Number(left) < single;
    default: return false;
  }
}

function when(predicates: Predicate[] | undefined, answers: Answers) {
  return (predicates ?? []).every(predicate => {
    const value = textAnswer(answers[predicate.field_id]);
    if (!value?.trim()) return false;
    const number = Number(value);
    return (!predicate.values || predicate.values.includes(value))
      && !predicate.excluded_values?.includes(value)
      && (predicate.minimum === undefined || Number.isFinite(number) && number >= predicate.minimum)
      && (predicate.maximum === undefined || Number.isFinite(number) && number <= predicate.maximum);
  });
}

function selectedOptions(control: Control, answer: Answer | undefined) {
  const values = Array.isArray(answer) ? answer : [answer];
  return optionsOf(control).flatMap(option => {
    if (!values.includes(option.id)) return [];
    const instruction = control.constraints?.specify_options?.[option.id];
    const explicit = [option.label.ar, option.label.en].some(text =>
      text && /\(\s*(?:specify\b|حد[دّ]|اذكر|أذكر)/i.test(text));
    return instruction || explicit ? [{ option, required: instruction?.required ?? explicit }] : [];
  });
}

function completedYears(birth: string, reference: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || !/^\d{4}-\d{2}-\d{2}$/.test(reference) || birth > reference) return;
  return Number(reference.slice(0, 4)) - Number(birth.slice(0, 4))
    - Number(reference.slice(5) < birth.slice(5));
}

function selectedLabel(controls: Map<string, Control>, answers: Answers, id: string) {
  const choice = optionsOf(controls.get(id)).find(option => option.id === answers[id]);
  return [choice?.label.ar, choice?.label.en].filter(Boolean).join(" ");
}

function matchesSourceChoice(controls: Map<string, Control>, answers: Answers, row: number, optionId: string, legacyLabel: RegExp) {
  const id = `census-${row}`;
  const control = controls.get(id);
  return control?.source_reference?.rows?.includes(row)
    ? answers[id] === optionId
    : legacyLabel.test(selectedLabel(controls, answers, id));
}

function visiblePlan(survey: Survey, all: Control[], controls: Map<string, Control>, answers: Answers) {
  const hidden = new Set<string>();
  for (const rule of survey.rules ?? []) {
    const { when, logicalOperator, then } = rule.if;
    const predicate = (condition: Condition) => matches(condition, answers, controls);
    if (!(logicalOperator === "OR" ? when.some(predicate) : when.every(predicate))) continue;
    for (const action of then) {
      if (action.type === "hide_question") action.target?.ids.forEach(id => hidden.add(id));
    }
  }
  const nonStatistical = matchesSourceChoice(controls, answers, 14, "12", /غير إحصائي|non.statistical/i);
  const occupied = matchesSourceChoice(controls, answers, 36, "1", /مشغول باسرة او اكثر|occupied by a family or more/i);
  const occupancy = selectedLabel(controls, answers, "census-36");
  const repeated = matchesSourceChoice(controls, answers, 14, "2", /متكرر|repeated building|multi.story building/i);
  const stop = all.findIndex(control => control.constraints?.terminate_after?.values
    .includes(textAnswer(answers[idOf(control)]) || ""));
  const legacyTermination = nonStatistical ? "supervisor" : occupancy && !occupied ? "dwelling" : undefined;
  const termination = stop >= 0 ? all[stop].constraints?.terminate_after?.reason : legacyTermination;
  const cutoff = stop >= 0 ? stop : termination
    ? all.findIndex(control => idOf(control) === (termination === "supervisor" ? "census-14" : "census-36")) : all.length;
  const enrollment = selectedLabel(controls, answers, "census-74");
  const age = ageOf(answers);
  const visible = new Set(all.filter((control, position) => {
    const id = idOf(control);
    if (position > cutoff || hidden.has(id) || hidden.has(control.id) || !when(control.constraints?.show_when, answers)) return false;
    const alternatives = control.constraints?.show_when_any;
    if (alternatives && !alternatives.some(group => group.length > 0 && when(group, answers))) return false;
    const minimum = control.constraints?.minimum_age ?? (["census-73", "census-93"].includes(id) ? 15 : undefined);
    if (minimum !== undefined && (age === undefined ? Boolean(controls.get("census-64")?.constraints?.age_from) : age < minimum)) return false;
    if (["census-75", "census-77", "census-74-literacy"].includes(id) && age !== undefined && age < 3) return false;
    if (id === "census-22" && answers["census-14"] && !repeated) return false;
    if (id === "census-75") return /ملتحق حالياً|currently enrolled/i.test(enrollment);
    if (id === "census-77") return /ملتحق حالياً|التحق سابقاً|currently enrolled|previously enrolled/i.test(enrollment);
    if (id === "census-74-literacy") return /لم يلتحق|never enrolled/i.test(enrollment);
    return true;
  }).map(idOf));
  return {
    termination,
    visible,
    pages: survey.pages.map(page => ({ ...page, controls: page.controls.filter(control => visible.has(idOf(control))) }))
      .filter(page => page.controls.length),
  };
}

function numericBounds(control: Control) {
  const scale = control.settings?.props?.scale;
  return {
    min: scale?.min ?? control.constraints?.minimum ?? control.settings?.validations?.min,
    max: scale?.max ?? control.constraints?.maximum ?? control.settings?.validations?.max,
  };
}

function optionAvailable(control: Control, option: Option, answers: Answers) {
  const minimum = control.constraints?.option_minimum_ages?.[option.id]
    ?? control.constraints?.age_eligibility?.[option.label.ar || option.label.en || ""];
  const age = ageOf(answers);
  return when(control.constraints?.option_when?.[option.id], answers)
    && (minimum === undefined || age === undefined || age >= minimum);
}

function cleanAnswers(survey: Survey, all: Control[], controls: Map<string, Control>, values: Answers): Answers {
  let next = values;
  for (;;) {
    const { visible } = visiblePlan(survey, all, controls, next);
    const clean = Object.fromEntries(Object.entries(next).flatMap(([id, answer]) => {
      const control = controls.get(id);
      if (!control || !visible.has(id)) return [];
      const options = optionsOf(control);
      if (!options.length || control.settings?.props?.scale) return [[id, answer]];
      const valid = (value: string) => options.some(option => option.id === value && optionAvailable(control, option, next));
      if (Array.isArray(answer)) {
        const allowed = answer.filter(valid);
        const exclusive = allowed.find(value => control.constraints?.exclusive_option_ids?.includes(value));
        const kept = exclusive ? [exclusive] : allowed;
        return kept.length ? [[id, kept]] : [];
      }
      return typeof answer === "string" && valid(answer) ? [[id, answer]] : [];
    })) as Answers;
    if (Object.keys(clean).length === Object.keys(next).length &&
        Object.keys(clean).every(key => JSON.stringify(clean[key]) === JSON.stringify(next[key]))) return clean;
    next = clean;
  }
}

function invalidNumber(value: string, min?: number, max?: number, integer?: boolean) {
  const number = Number(value);
  return !Number.isFinite(number) || Boolean(integer && !Number.isInteger(number))
    || min !== undefined && number < min || max !== undefined && number > max;
}

function selectedSpecifications(answers: Answers, specs: Specifications, controls: Map<string, Control>): Specifications {
  return Object.fromEntries(Object.entries(specs).flatMap(([id, texts]) => {
    const control = controls.get(id);
    if (!control || !texts || typeof texts !== "object") return [];
    const active = selectedOptions(control, answers[id]).flatMap(({ option }) => {
      const text = Object.prototype.hasOwnProperty.call(texts, option.id) ? texts[option.id] : undefined;
      return typeof text === "string" && text.length > 0 ? [[option.id, text]] : [];
    });
    return active.length ? [[id, Object.fromEntries(active)]] : [];
  }));
}

function SearchableChoice({ id, label, options, value, required, invalid, onChange, ar }: {
  id: string; label: string; options: Option[]; value: string; required?: boolean;
  invalid?: boolean; onChange: (id: string) => void; ar: boolean;
}) {
  const [search, setSearch] = useState("");
  const normalize = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f\u064b-\u065f]/g, "").toLocaleLowerCase();
  return <div className="space-y-1">
    <input type="search" aria-label={ar ? `بحث في ${label}` : `Search ${label}`} value={search}
      className="w-full rounded border p-2" onChange={event => setSearch(event.target.value)} />
    <select id={id} value={value} required={required} aria-invalid={invalid || undefined}
      className="w-full rounded border p-2" onChange={event => onChange(event.target.value)}>
      <option value="">{ar ? "اختر إجابة" : "Select an answer"}</option>
      {options.filter(option => option.id === value || [option.label.ar, option.label.en, option.id]
        .some(text => normalize(text || "").includes(normalize(search.trim()))))
        .map(option => <option key={option.id} value={option.id}>{option.label[ar ? "ar" : "en"] || option.label[ar ? "en" : "ar"]}</option>)}
    </select>
  </div>;
}

export function RespondentPreview({ survey }: { survey: Survey }) {
  const inputPrefix = useId();
  const [locale, setLocale] = useState<"ar" | "en">(survey.language === "en" ? "en" : "ar");
  const [{ answers, specifications }, setResponses] = useState<Responses>({ answers: {}, specifications: {} });
  const [saved, setSaved] = useState(false);
  const [invalid, setInvalid] = useState<Control>();
  const [pageId, setPageId] = useState<string>();
  const ar = locale === "ar";
  const label = (value: Label) => value[locale] || value[ar ? "en" : "ar"] || "";
  const all = survey.pages.flatMap(page => page.controls);
  const controls = new Map(all.flatMap(control => [[control.id, control], [idOf(control), control]]));
  const { pages, termination } = visiblePlan(survey, all, controls, answers);
  const index = Math.max(0, pages.findIndex(page => page.id === pageId));
  const page = pages[index];
  const answer = (id: string, value: Answer) => {
    setSaved(false);
    setInvalid(undefined);
    setResponses(previous => {
      const next = { ...previous.answers, [id]: value };
      if (id === "census-74") {
        delete next["census-74-literacy"];
        delete next["census-75"];
        delete next["census-77"];
      }
      for (const control of all) {
        const derived = control.constraints?.derived_from ?? (idOf(control) === "census-52" ? censusRoster : []);
        if (derived.includes(id)) next[idOf(control)] = String(derived.reduce((sum, key) => sum + (Number(next[key]) || 0), 0));
        const age = control.constraints?.age_from;
        if (age?.field_id === id && age.reference_date) {
          const years = completedYears(textAnswer(value) || "", age.reference_date);
          if (years === undefined) delete next[idOf(control)];
          else next[idOf(control)] = String(years);
        }
      }
      const cleaned = cleanAnswers(survey, all, controls, next);
      return { answers: cleaned, specifications: selectedSpecifications(cleaned, previous.specifications, controls) };
    });
  };
  const storageKey = "respondent-preview:" + (survey.survey_id || survey.id || label(survey.title));
  const validate = (targets: Control[], values: Answers, specs: Specifications, requireAnswer: boolean) => targets.find(control => {
    const value = values[idOf(control)];
    if (selectedOptions(control, value).some(({ option, required }) =>
      required && !specs[idOf(control)]?.[option.id]?.trim())) return true;
    const components = control.constraints?.numeric_components;
    if (components?.length) {
      const entries = value && typeof value === "object" && !Array.isArray(value) ? value : {};
      return components.some(component => {
        const entry = entries[component.id];
        return entry?.trim() ? invalidNumber(entry, component.minimum, component.maximum, component.integer)
          : Boolean(requireAnswer && control.settings?.validations?.required);
      });
    }
    const empty = value === undefined || typeof value === "string" && !value.trim() || Array.isArray(value) && !value.length;
    if (empty) return requireAnswer && control.settings?.validations?.required && !control.constraints?.read_only;
    const pattern = control.constraints?.pattern ?? control.settings?.validations?.pattern;
    if (pattern && typeof value === "string") {
      try { if (!new RegExp(`^(?:${pattern})$`).test(value)) return true; }
      catch { return true; }
    }
    const { min, max } = numericBounds(control);
    if (control.type !== "number" && !control.settings?.props?.scale) return false;
    return typeof value !== "string" || invalidNumber(value, min, max,
      control.constraints?.integer ?? control.settings?.validations?.integer);
  });
  const showError = (control: Control) => {
    setInvalid(control);
    setPageId(pages.find(item => item.controls.includes(control))?.id);
  };
  const prepareDraft = () => {
    const cleaned = cleanAnswers(survey, all, controls, answers);
    const specs = selectedSpecifications(cleaned, specifications, controls);
    const problem = validate(pages.flatMap(item => item.controls), cleaned, specs, false);
    if (problem) return showError(problem);
    return { answers: cleaned, specifications: specs, saved_at: new Date().toISOString() };
  };
  const save = () => {
    const draft = prepareDraft();
    if (!draft) return;
    localStorage.setItem(storageKey, JSON.stringify(draft));
    setResponses(draft);
    setSaved(true);
  };
  const exportDraft = () => {
    const draft = prepareDraft();
    if (!draft) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "preview-draft.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const reopen = () => {
    let stored: Partial<Responses>;
    try { stored = JSON.parse(localStorage.getItem(storageKey) || "{}"); }
    catch { return; }
    const cleaned = cleanAnswers(survey, all, controls, stored.answers || {});
    setResponses({ answers: cleaned, specifications: selectedSpecifications(cleaned, stored.specifications || {}, controls) });
    setInvalid(undefined);
    setSaved(true);
  };

  return <Dialog onOpenChange={open => { if (!open) { setResponses({ answers: {}, specifications: {} }); setPageId(undefined); setInvalid(undefined); setSaved(false); } }}>
    <DialogTrigger asChild><Button variant="outline" size="sm">{ar ? "معاينة المستجيب" : "Respondent preview"}</Button></DialogTrigger>
    <DialogContent dir={ar ? "rtl" : "ltr"} className="max-h-[90vh] overflow-auto sm:max-w-2xl">
      <DialogTitle>{label(survey.title)}</DialogTitle>
      <DialogDescription>{ar
        ? "تُحفظ مسودة المعاينة في هذا المتصفح فقط، ولا تُرسل إلى نظام جمع البيانات."
        : "Preview drafts are saved in this browser only. Saving does not submit a survey response."}</DialogDescription>
      {survey.language === "both" && <div className="flex gap-2">
        <Button type="button" variant={ar ? "default" : "outline"} onClick={() => setLocale("ar")}>العربية</Button>
        <Button type="button" variant={!ar ? "default" : "outline"} onClick={() => setLocale("en")}>English</Button>
      </div>}
      <nav aria-label={ar ? "الأقسام المتاحة" : "Available sections"} className="flex flex-wrap gap-2">
        {pages.map(item => <Button key={item.id} type="button" variant={item.id === page?.id ? "default" : "outline"}
          onClick={() => setPageId(item.id)}>{label(item.title)}</Button>)}
      </nav>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={save}>{ar ? "حفظ مسودة المعاينة" : "Save preview draft"}</Button>
        <Button type="button" variant="outline" onClick={reopen}>{ar ? "فتح مسودة المعاينة" : "Reopen preview draft"}</Button>
        <Button type="button" variant="outline" onClick={exportDraft}>{ar ? "تنزيل مسودة المعاينة" : "Download preview draft"}</Button>
        {saved && <span role="status" className="text-sm">{ar ? "مسودة المعاينة محفوظة في هذا المتصفح." : "Preview draft is saved in this browser."}</span>}
      </div>
      {invalid && <p role="alert" className="text-sm text-destructive">
        {ar ? "أدخل إجابة صالحة" : "Enter a valid answer"} · {label(invalid.label)}
      </p>}
      {termination && <p role="status" className="text-sm">
        {termination === "supervisor"
          ? ar ? "توقفت المعاينة. يلزم اعتماد المراقب لإغلاق المبنى غير الإحصائي." : "Preview stopped. A supervisor must approve closure of a non-statistical building."
          : ar ? "تنتهي الأسئلة عند صفة إشغال هذا المسكن." : "This occupancy status ends the remaining questions."}
      </p>}
      {page && <section className="space-y-3" aria-label={label(page.title)}>
        <h3 className="font-semibold">{label(page.title)}</h3>
        {page.controls.map(control => {
          const id = idOf(control);
          const inputId = inputPrefix + "-" + control.id;
          const options = optionsOf(control);
          const scale = control.settings?.props?.scale;
          const rating = scale && Number.isInteger(scale.min) && Number.isInteger(scale.max)
            && scale.max >= scale.min && scale.max - scale.min <= 10
            ? Array.from({ length: scale.max - scale.min + 1 }, (_, index) => String(scale.min + index))
            : [];
          const singleChoices = rating.length
            ? rating.map(id => ({ id, label: scale?.labels?.[id] }))
            : control.type === "radio" ? options : [];
          const value = answers[id];
          const required = control.settings?.validations?.required;
          const props = { id: inputId, required, "aria-invalid": invalid === control || undefined,
            value: typeof value === "string" ? value : "", className: "w-full rounded border p-2" };
          const components = control.constraints?.numeric_components;
          const specificationInputs = selectedOptions(control, value).map(({ option, required }) =>
            <label key={option.id} className="block text-sm">
              {ar ? "حدّد" : "Specify"} · {label(option.label)}
              <input type="text" required={required} className={props.className}
                value={specifications[id]?.[option.id] ?? ""}
                onChange={event => {
                  const text = event.target.value;
                  setSaved(false);
                  setInvalid(undefined);
                  setResponses(previous => ({
                    ...previous,
                    specifications: { ...previous.specifications, [id]: { ...previous.specifications[id], [option.id]: text } },
                  }));
                }} />
            </label>);
          if (components?.length) {
            const entries = value && typeof value === "object" && !Array.isArray(value) ? value : {};
            return <fieldset key={id} id={inputId} aria-invalid={invalid === control || undefined}>
              <legend>{label(control.label)}</legend>
              {components.map(component => <label key={component.id} className="block">
                {label(component.label)}
                <input type="number" min={component.minimum} max={component.maximum} step={component.integer ? 1 : "any"}
                  required={required} className={props.className} value={entries[component.id] ?? ""}
                  onChange={event => answer(id, { ...entries, [component.id]: event.target.value })} />
              </label>)}
            </fieldset>;
          }
          if (control.type === "checkbox_list" && options.length) {
            const selected = Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [];
            return <fieldset key={id} aria-required={required}>
              <legend>{label(control.label)}</legend>
              {options.map(option => <label key={option.id} className="flex items-center gap-2">
                <input type="checkbox" value={option.id} checked={selected.includes(option.id)}
                  disabled={!optionAvailable(control, option, answers)}
                  onChange={event => {
                    const exclusive = control.constraints?.exclusive_option_ids ?? [];
                    answer(id, !event.target.checked ? selected.filter(item => item !== option.id)
                      : exclusive.includes(option.id) ? [option.id] : [...selected.filter(item => !exclusive.includes(item)), option.id]);
                  }} />
                {label(option.label)}
              </label>)}
              {specificationInputs}
            </fieldset>;
          }
          if (singleChoices.length) {
            return <fieldset key={id} id={inputId} aria-invalid={invalid === control || undefined}>
              <legend>{label(control.label)}</legend>
              {singleChoices.map(option => <label key={option.id} className="flex items-center gap-2">
                <input type="radio" name={inputId} value={option.id} checked={value === option.id}
                  required={required} disabled={!optionAvailable(control, { id: option.id, label: option.label ?? {} }, answers)}
                  onChange={() => answer(id, option.id)} />
                {rating.length ? [option.id, option.label && label(option.label)].filter(Boolean).join(" · ")
                  : option.label && label(option.label)}
              </label>)}
              {specificationInputs}
            </fieldset>;
          }
          return <div key={id} className="block space-y-1">
            <label htmlFor={inputId} className="block text-sm">{label(control.label)}</label>
            {control.constraints?.searchable ? <SearchableChoice id={inputId} label={label(control.label)}
              options={options} value={props.value} required={required} invalid={invalid === control}
              onChange={value => answer(id, value)} ar={ar} />
              : options.length && !scale ? <select {...props} onChange={event => answer(id, event.target.value)}>
              <option value="">{ar ? "اختر إجابة" : "Select an answer"}</option>
              {options.map(option => <option key={option.id} value={option.id} disabled={!optionAvailable(control, option, answers)}>{label(option.label)}</option>)}
            </select> : control.type === "text_area"
              ? <textarea {...props} onChange={event => answer(id, event.target.value)} />
              : <input {...props} type={control.type === "number" || scale ? "number" : control.type === "date" || control.type === "calendar" ? "date" : "text"}
                  {...numericBounds(control)} step={scale || control.constraints?.integer ? 1 : "any"}
                  pattern={control.constraints?.pattern}
                  readOnly={control.constraints?.read_only || id === "census-52" ||
                    Boolean(control.constraints?.age_from?.reference_date && textAnswer(answers[control.constraints.age_from.field_id]))}
                  onChange={event => answer(id, event.target.value)} />}
            {specificationInputs}
          </div>;
        })}
        {index + 1 < pages.length && <Button type="button" onClick={() => {
          const problem = validate(page.controls, answers, specifications, true);
          if (problem) showError(problem);
          else setPageId(pages[index + 1].id);
        }}>{ar ? "التالي" : "Next"}</Button>}
      </section>}
    </DialogContent>
  </Dialog>;
}
