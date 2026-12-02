import { portalIdentity } from "./portalIdentity";
import { defaultBackendBaseUrl } from "./backendBaseUrl";
export type MemoryKind = "preference" | "constraint";
export type ScopeType = "global" | "scoped";

export type PreferenceMemoryCategory =
  | "tone"
  | "question_length"
  | "rating_scale"
  | "demographics_placement"
  | "open_ended_density"
  | "question_type_mix";

export type ConstraintMemoryCategory =
  | "max_pages"
  | "forbidden_question_types"
  | "required_demographics"
  | "must_include_questions";

export type MemoryCategory = PreferenceMemoryCategory | ConstraintMemoryCategory;
export type MustIncludeQuestion = {
  intent: string;
  answer_format: "yes_no";
  response_required: boolean;
};
export type MemoryValue = string | number | string[] | MustIncludeQuestion[];

export type MemoryCandidate = {
  kind: MemoryKind;
  category: MemoryCategory;
  value: MemoryValue;
  scope_type: ScopeType;
  scope_label: string | null;
};

export type SurveyPreference = MemoryCandidate & {
  memory_id: string;
  enabled: boolean;
  provenance: "user_confirmed";
  created_at: string;
  updated_at: string;
};

export type GenerateMemoryPreflight = {
  prompt_fingerprint: string;
  suggestions: MemoryCandidate[];
  recommendations: SurveyPreference[];
  persisted: false;
  applied: false;
  preflight_ms: number;
};

export type GenerateMemoryDecision = {
  prompt_fingerprint: string;
  confirmed_suggestions: MemoryCandidate[];
};

export class MemoryDecisionRequiredError extends Error {
  constructor(public readonly preflight: GenerateMemoryPreflight) {
    super("Survey Memory choices are available.");
    this.name = "MemoryDecisionRequiredError";
  }
}

export const MEMORY_VALUES: Record<PreferenceMemoryCategory, readonly string[]> = {
  tone: ["formal", "neutral", "conversational"],
  question_length: ["concise", "balanced", "detailed"],
  rating_scale: ["5_point", "7_point", "10_point"],
  demographics_placement: ["start", "end"],
  open_ended_density: ["low", "balanced", "high"],
  question_type_mix: ["varied", "mostly_closed", "more_open"],
};

export const QUESTION_TYPES = [
  "text_field", "text_area", "url", "email", "number", "scale", "checkbox",
  "emoji_question", "checkbox_list", "radio", "rank", "star_rating", "calendar",
  "dropdown_list",
] as const;

export const DEMOGRAPHIC_FIELDS = ["country"] as const;

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  tone: "Tone",
  question_length: "Question length",
  rating_scale: "Rating scale",
  demographics_placement: "Demographics placement",
  open_ended_density: "Open-ended questions",
  question_type_mix: "Question type mix",
  max_pages: "Maximum pages",
  forbidden_question_types: "Never use",
  required_demographics: "Required respondent fields",
  must_include_questions: "Required questions",
};

const VALUE_LABELS: Record<string, string> = {
  formal: "Formal", neutral: "Neutral", conversational: "Conversational",
  concise: "Concise", balanced: "Balanced", detailed: "Detailed",
  "5_point": "5 point", "7_point": "7 point", "10_point": "10 point",
  start: "At the start", end: "At the end", low: "Low", high: "High",
  varied: "Varied", mostly_closed: "Mostly closed questions",
  more_open: "More open questions", text_field: "Short text questions",
  text_area: "Text area questions", url: "URL questions", email: "Email questions",
  number: "Number questions", scale: "Scale questions", checkbox: "Checkbox questions",
  emoji_question: "Emoji questions", checkbox_list: "Checkbox-list questions",
  radio: "Single-choice questions", rank: "Ranking questions",
  star_rating: "Star-rating questions", calendar: "Calendar questions",
  dropdown_list: "Dropdown questions",
  country: "Country",
};

export class MemoryUnavailableError extends Error {}

export function isSurveyMemoryEnabled(): boolean {
  return String((import.meta as any).env?.VITE_SURVEY_MEMORY_ENABLED ?? "")
    .trim().toLowerCase() === "true";
}

export function isPreferenceCategory(category: MemoryCategory): category is PreferenceMemoryCategory {
  return category in MEMORY_VALUES;
}

export function memoryCategoryLabel(category: MemoryCategory): string {
  return CATEGORY_LABELS[category];
}

export function memoryValuesEqual(left: MemoryValue, right: MemoryValue): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function memorySelectionConflictMessage(category: MemoryCategory): string {
  return `Choose one ${memoryCategoryLabel(category).toLowerCase()} preference for this survey.`;
}

export function memoryValueLabel(value: MemoryValue): string {
  if (Array.isArray(value)) {
    if (value.length > 0 && typeof value[0] === "object") {
      return (value as MustIncludeQuestion[]).map((item) =>
        `Ask ${item.intent} (Yes/No)${item.response_required ? " — answer required" : ""}`
      ).join("; ");
    }
    return (value as string[]).map((item) => VALUE_LABELS[item] ?? item.replaceAll("_", " ")).join(", ");
  }
  if (typeof value === "number") return String(value);
  return VALUE_LABELS[value] ?? value.replaceAll("_", " ");
}

export function memoryScopeLabel(memory: Pick<MemoryCandidate, "scope_type" | "scope_label">): string {
  return memory.scope_type === "global" ? "All surveys" : memory.scope_label || "Scoped surveys";
}

const DECISION_QUESTION_TYPE_LABELS: Record<string, string> = {
  text_field: "short-text questions",
  text_area: "long-text questions",
  url: "URL questions",
  email: "email questions",
  number: "number questions",
  scale: "scale questions",
  checkbox: "checkbox questions",
  emoji_question: "emoji questions",
  checkbox_list: "checkbox-list questions",
  radio: "single-choice questions",
  rank: "ranking questions",
  star_rating: "star-rating questions",
  calendar: "calendar questions",
  dropdown_list: "dropdown questions",
};

/** Human-facing copy for the decision modal only; stored ontology values stay untouched. */
export function memoryDecisionDisplayLabel(
  memory: Pick<MemoryCandidate, "category" | "value">,
): string {
  const value = memory.value;
  switch (memory.category) {
    case "tone":
      return value === "conversational" ? "Friendly tone"
        : value === "formal" ? "Formal tone" : "Neutral tone";
    case "question_length":
      return value === "concise" ? "Short questions"
        : value === "detailed" ? "Detailed questions" : "Balanced question length";
    case "rating_scale":
      return `${String(value).replace("_point", "-point")} rating scale`;
    case "demographics_placement":
      return value === "end" ? "Demographics at the end" : "Demographics at the start";
    case "open_ended_density":
      return value === "low" ? "Fewer open-text questions"
        : value === "high" ? "More open-text questions" : "Balanced open-text questions";
    case "question_type_mix":
      return value === "varied" ? "Varied question types"
        : value === "mostly_closed" ? "Mostly closed questions" : "More open questions";
    case "max_pages":
      return `Maximum ${value} ${value === 1 ? "page" : "pages"}`;
    case "required_demographics": {
      const fields = (Array.isArray(value) ? value : [String(value)]) as string[];
      if (fields.length === 1 && fields[0] === "country") return "Ask for country";
      return `Ask for ${fields.map((field) => field.replaceAll("_", " ")).join(", ")}`;
    }
    case "forbidden_question_types": {
      const types = (Array.isArray(value) ? value : [String(value)]) as string[];
      if (types.length === 2 && types.includes("text_area") && types.includes("text_field")) {
        return "No open-text questions";
      }
      return `No ${types.map((type) => DECISION_QUESTION_TYPE_LABELS[type] ?? type.replaceAll("_", " ")).join(" or ")}`;
    }
    case "must_include_questions": {
      const questions = Array.isArray(value) ? value as MustIncludeQuestion[] : [];
      return questions.map((item) =>
        `Ask ${item.intent} (Yes/No)${item.response_required ? " — answer required" : ""}`
      ).join("; ");
    }
  }
}

export function memoryDecisionCopy(suggestionCount: number, recommendationCount: number): {
  title: string;
  primaryAction: string;
  showSections: boolean;
} {
  const hasSuggestions = suggestionCount > 0;
  const hasRecommendations = recommendationCount > 0;
  if (hasSuggestions && hasRecommendations) {
    return { title: "Before we generate", primaryAction: "Continue", showSections: true };
  }
  if (hasSuggestions) {
    return {
      title: suggestionCount === 1 ? "Remember this?" : "Remember these?",
      primaryAction: "Save & continue",
      showSections: false,
    };
  }
  return {
    title: recommendationCount === 1 ? "Use saved preference?" : "Use saved preferences?",
    primaryAction: "Use & continue",
    showSections: false,
  };
}

export function memoryIdentity(memory: MemoryCandidate): string {
  return `${memory.kind}:${memory.category}:${memory.scope_type}:${memory.scope_label ?? ""}`;
}

export function selectedMemoryPayload(memoryIds: readonly string[]): { selected_memory_ids?: string[] } {
  const unique = Array.from(new Set(memoryIds.filter(Boolean))).slice(0, 6);
  return unique.length > 0 ? { selected_memory_ids: unique } : {};
}

export function generateMemoryPayload(
  decision?: GenerateMemoryDecision,
  selectedMemoryIds: readonly string[] = [],
): Record<string, unknown> {
  if (!isSurveyMemoryEnabled()) return {};
  return {
    memory_preflight: true,
    ...(decision ? { memory_decision: decision } : {}),
    ...selectedMemoryPayload(selectedMemoryIds),
  };
}

export function throwIfMemoryDecisionRequired(payload: unknown): void {
  const response = payload as any;
  if (response?.memory_decision_required === true && response?.memory) {
    throw new MemoryDecisionRequiredError(response.memory as GenerateMemoryPreflight);
  }
}

/** Local/demo auth only. Never configure this Vite variable in production. */
export function plannerRequestHeaders(initial: Record<string, string> = {}): Record<string, string> {
  const headers = { ...initial };
  const token = String((import.meta as any).env?.VITE_SURVEY_MEMORY_LOCAL_AUTH_TOKEN ?? "").trim();
  if (isSurveyMemoryEnabled() && token) {
    for (const key of Object.keys(headers)) if (key.toLowerCase() === "authorization") delete headers[key];
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export type PlannerIdentity = {
  srv_id: number;
  user_id: number;
};

function positiveInteger(value: unknown): number | null {
  const normalized = String(value ?? "").trim();
  if (!/^[1-9][0-9]*$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function localTokenUserId(): number | null {
  const token = String((import.meta as any).env?.VITE_SURVEY_MEMORY_LOCAL_AUTH_TOKEN ?? "").trim();
  const payload = token.split(".")[1];
  if (!payload || typeof atob !== "function") return null;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const claims = JSON.parse(atob(base64));
    return positiveInteger(claims?.user_id ?? claims?.sub);
  } catch {
    return null;
  }
}

/**
 * Identity required by every survey-plan endpoint.
 *
 * Production should provide VITE_SURVEY_SRV_ID and VITE_SURVEY_USER_ID from
 * its portal bootstrap. The local Memory demo may derive user_id from its
 * signed fixture token. The backend's documented 900001 identity is used only
 * by Vite's development runtime so local requests cannot fail DTO validation
 * before the authenticated controller gets a chance to replace it.
 */
export function plannerIdentity(): PlannerIdentity {
  const env = (import.meta as any).env ?? {};
  const query = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const portal = portalIdentity();
  const developmentFallback = env.DEV === true ? 900001 : null;
  const srvId =
    positiveInteger(env.VITE_SURVEY_SRV_ID) ??
    positiveInteger(query?.get("srv_id")) ??
    portal?.srv_id ??
    developmentFallback;
  const userId =
    positiveInteger(env.VITE_SURVEY_USER_ID) ??
    positiveInteger(query?.get("user_id")) ??
    portal?.user_id ??
    localTokenUserId() ??
    developmentFallback;

  if (srvId === null || userId === null) {
    throw new Error(
      "Survey identity is unavailable. Configure VITE_SURVEY_SRV_ID and VITE_SURVEY_USER_ID before using the planner.",
    );
  }
  return { srv_id: srvId, user_id: userId };
}

function backendBaseUrl(): string {
  const configured = String((import.meta as any).env?.VITE_PLANNER_API_BASE_URL ??
    defaultBackendBaseUrl());
  return configured.replace(/\/+$/, "").replace(/\/anomaly$/i, "");
}

async function memoryRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const configuredTimeout = Number(
    (import.meta as any).env?.VITE_SURVEY_MEMORY_REQUEST_TIMEOUT_MS ?? 30_000,
  );
  const timeoutMs = Number.isFinite(configuredTimeout) && configuredTimeout >= 1_000
    ? Math.min(configuredTimeout, 120_000)
    : 30_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${backendBaseUrl()}/api/upsert-survey/memory${path}`, {
      ...init,
      credentials: "include",
      signal: controller.signal,
      headers: plannerRequestHeaders({
        "Content-Type": "application/json",
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "The saved Memory request timed out. Its outcome is unknown; refresh saved Memory before retrying.",
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("Your saved Memory session expired. Restart the local frontend or sign in again.");
    }
    const code = data?.detail?.error?.code ?? data?.error?.code;
    if (response.status === 404 && code === "MEMORY_DISABLED") {
      throw new MemoryUnavailableError("Survey preferences are unavailable.");
    }
    const message = data?.detail?.error?.message ?? data?.error?.message ?? data?.detail ??
      `Preference request failed (${response.status}).`;
    throw new Error(typeof message === "string" ? message : "Preference request failed.");
  }
  return data as T;
}

export async function listSurveyPreferences(): Promise<SurveyPreference[]> {
  const result = await memoryRequest<{ preferences: SurveyPreference[] }>("/preferences");
  return result.preferences.filter((memory) => memory.enabled);
}

export async function suggestSurveyPreferences(originalRequest: string): Promise<MemoryCandidate[]> {
  const result = await memoryRequest<{ candidates: MemoryCandidate[]; persisted: false }>("/suggestions", {
    method: "POST", body: JSON.stringify({ original_request: originalRequest }),
  });
  return result.candidates.slice(0, 6);
}

export async function confirmSurveyPreference(candidate: MemoryCandidate): Promise<SurveyPreference> {
  const result = await memoryRequest<{ preference: SurveyPreference }>("/preferences", {
    method: "POST", body: JSON.stringify(candidate),
  });
  return result.preference;
}

export async function editSurveyPreference(
  memoryId: string,
  changes: Partial<Pick<MemoryCandidate, "value" | "scope_type" | "scope_label">>,
): Promise<SurveyPreference> {
  const result = await memoryRequest<{ preference: SurveyPreference }>(`/preferences/${encodeURIComponent(memoryId)}`, {
    method: "PATCH", body: JSON.stringify(changes),
  });
  return result.preference;
}

export async function disableSurveyPreference(memoryId: string): Promise<void> {
  await memoryRequest<{ disabled: true }>(`/preferences/${encodeURIComponent(memoryId)}`, { method: "DELETE" });
}

export async function recommendSurveyPreferences(originalRequest: string): Promise<SurveyPreference[]> {
  const result = await memoryRequest<{ recommendations: SurveyPreference[]; applied: false }>("/recommendations", {
    method: "POST", body: JSON.stringify({ original_request: originalRequest }),
  });
  return result.recommendations.filter((memory) => memory.enabled);
}
