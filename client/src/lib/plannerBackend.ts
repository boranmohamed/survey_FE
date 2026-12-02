import { plannerPayload } from "./plannerPayload";
import { z } from "zod";
import { defaultBackendBaseUrl } from "./backendBaseUrl";
import { 
  api, 
  fieldworkProfileSchema,
  type CreateSurveyPlanRequest, 
  type CreateSurveyPlanResponse,
  type SurveyPlanResponse,
  type SurveyVersionTimelineResponse,
  type GenerateValidateFixResponse,
  type RenderedPage,
  type ApproveSurveyPlanOptions,
  type PreparationActivity,
  type GenerateQuestionsOptions,
  type GenerationCapabilities,
} from "@shared/routes";
import { RulesGenerationValidationError } from "./rulesGenerationError";
import { handlePromptValidationError, PromptValidationError } from "./promptValidationError";
import { UpdateCannotFinalizeError } from "./updateCannotFinalizeError";
import { throwIfStagedReviewConflict } from "./stagedReviewError";
import { getText } from "./bilingual";
import {
  plannerIdentity,
  plannerRequestHeaders,
  selectedMemoryPayload,
  throwIfMemoryDecisionRequired,
} from "./surveyMemory";
import {
  fetchGeneration,
  fetchGenerationCapabilities,
  generationFailureMessage,
  requireGenerationCapability,
} from "./generationReliability";

const nativeFetch = globalThis.fetch.bind(globalThis);

function plannerUrlWithIdentity(input: RequestInfo | URL): RequestInfo | URL {
  const identity = plannerIdentity();
  if (typeof input === "string" || input instanceof URL) {
    const url = new URL(String(input), typeof window !== "undefined" ? window.location.origin : undefined);
    if (!url.searchParams.has("srv_id")) url.searchParams.set("srv_id", String(identity.srv_id));
    if (!url.searchParams.has("user_id")) url.searchParams.set("user_id", String(identity.user_id));
    return typeof input === "string" ? url.toString() : url;
  }
  return input;
}

function plannerInitWithIdentity(init: RequestInit): RequestInit {
  const identity = plannerIdentity();
  if (typeof init.body !== "string") return init;
  try {
    const parsed = JSON.parse(init.body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return init;
    return {
      ...init,
      body: JSON.stringify({ ...identity, ...parsed }),
    };
  } catch {
    return init;
  }
}

/** Preserve the existing transport while attaching identity and local/demo auth consistently. */
const fetch: typeof globalThis.fetch = (input, init = {}) => {
  const withIdentity = plannerInitWithIdentity(init);
  const existingHeaders = Object.fromEntries(new Headers(withIdentity.headers).entries());
  return nativeFetch(plannerUrlWithIdentity(input), {
    ...withIdentity,
    credentials: init.credentials ?? "include",
    headers: plannerRequestHeaders(existingHeaders),
  });
};

/**
 * Planner backend integration (Python/FastAPI).
 *
 * This file handles communication with the planner API endpoints:
 * - POST /api/upsert-survey/survey-plan - Creates a survey plan and returns thread_id
 * - GET /api/upsert-survey/survey-plan/{thread_id} - Retrieves a survey plan by thread_id
 *
 * Configure the backend base URL:
 * - Set `VITE_PLANNER_API_BASE_URL` in a `client/.env` file (Vite reads env vars from `client/`).
 * - Example values:
 *   - `VITE_PLANNER_API_BASE_URL=http://your-backend-host:8000`
 *   - `VITE_PLANNER_API_BASE_URL=http://your-backend-host:8000/anomaly`
 */

// Default backend URL - can be overridden with VITE_PLANNER_API_BASE_URL environment variable.
// Falls back to same-origin so it works behind a reverse proxy without extra config.
const DEFAULT_PLANNER_API_BASE_URL =
  defaultBackendBaseUrl();

/**
 * Helper function to join base URL with path, handling trailing slashes
 */
function joinUrl(base: string, path: string): string {
  const trimmedBase = base.replace(/\/+$/, "");
  const trimmedPath = path.replace(/^\/+/, "");
  return `${trimmedBase}/${trimmedPath}`;
}

/**
 * Helper function to toggle anomaly prefix for URL flexibility
 * Some deployments mount the app at `/anomaly`, others at root.
 */
function toggleAnomalyPrefix(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  const anomalySuffix = "/anomaly";
  if (trimmed.toLowerCase().endsWith(anomalySuffix)) {
    return trimmed.slice(0, -anomalySuffix.length) || DEFAULT_PLANNER_API_BASE_URL;
  }
  return `${trimmed}${anomalySuffix}`;
}

/**
 * IMPORTANT: Some env configs use ".../anomaly" as baseUrl, but this project’s
 * upsert-survey endpoints are served at the root (no /anomaly prefix).
 *
 * This helper ONLY strips a trailing "/anomaly" if present.
 * It never adds prefixes and never rewrites other path segments.
 */
function stripTrailingAnomaly(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return trimmed.replace(/\/anomaly$/i, "") || DEFAULT_PLANNER_API_BASE_URL;
}

/**
 * Parse the new safety-gate error shape (HTTP 422) that blocks generation/finalization
 * when there are unresolved broken rules.
 *
 * Backend contract:
 * { status_code: 422, detail: { cannot_finalize: true, broken_rules: [...], message: string } }
 */
function throwIfCannotFinalize422(status: number, text: string) {
  if (status !== 422) return;
  try {
    const errorData = text ? JSON.parse(text) : null;
    const detail = errorData?.detail;
    if (detail && detail.cannot_finalize === true) {
      throw new UpdateCannotFinalizeError({
        cannot_finalize: true,
        broken_rules: Array.isArray(detail.broken_rules) ? detail.broken_rules : [],
        message:
          detail.message ??
          "Survey cannot be finalized while rules are invalid. Repair or delete broken rules.",
      });
    }
  } catch (e) {
    if (e instanceof UpdateCannotFinalizeError) throw e;
  }
}

function plannerCapabilityUrls(): string[] {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  return Array.from(
    new Set([
      joinUrl(baseUrl, "/api/upsert-survey/generation-capabilities"),
      joinUrl(altBaseUrl, "/api/upsert-survey/generation-capabilities"),
    ]),
  );
}

/** GET generation-capabilities (including survey_design.staged_review). */
export async function getGenerationCapabilities(): Promise<GenerationCapabilities | null> {
  return fetchGenerationCapabilities(fetch, plannerCapabilityUrls());
}

function normalizeRulesValidation(input: any): {
  valid_rules: Array<Record<string, unknown>>;
  broken_rules: Array<Record<string, unknown>>;
  broken_reasons: Record<string, string[]>;
  all_valid: boolean;
} {
  const broken_rules = Array.isArray(input?.broken_rules) ? input.broken_rules : [];
  const valid_rules = Array.isArray(input?.valid_rules) ? input.valid_rules : [];
  const broken_reasons =
    input?.broken_reasons && typeof input.broken_reasons === "object" ? input.broken_reasons : {};
  const all_valid =
    typeof input?.all_valid === "boolean"
      ? input.all_valid
      : broken_rules.length === 0;

  return {
    valid_rules,
    broken_rules,
    broken_reasons,
    all_valid,
  };
}

/**
 * FastAPI sometimes returns HTTP 409 with `detail` as a string, e.g.:
 * `"409: {'blocked': True, 'requires_confirmation': True, 'deletion_protection': {...}}"`
 * The delete-question flow needs a real object so BuilderPage can show the confirmation dialog.
 * We best-effort convert Python repr (True/False/None, single quotes) to JSON and parse.
 */
function parseConflictDetailObject(detail: unknown): Record<string, unknown> | null {
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    return detail as Record<string, unknown>;
  }
  if (typeof detail !== "string") return null;
  const withoutPrefix = detail.trim().replace(/^409:\s*/i, "").trim();
  if (!withoutPrefix.startsWith("{")) return null;
  const jsonLike = withoutPrefix
    .replace(/\bTrue\b/g, "true")
    .replace(/\bFalse\b/g, "false")
    .replace(/\bNone\b/g, "null")
    .replace(/'/g, '"');
  try {
    return JSON.parse(jsonLike) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Normalize any HTTP 409 delete-question conflict into the shape BuilderPage expects.
 * Never throws — avoids falling through to `throw new Error(detail)` which would reject the mutation
 * and prevent the confirmation dialog from opening.
 */
function normalizeDeletionConflict409Response(
  responseText: string,
  thread_id: string,
  spec_id: string,
): {
  blocked: true;
  requires_confirmation: true;
  deletion_protection: {
    message: string;
    affected_rules: Array<Record<string, unknown>>;
    affected_spec_ids: string[];
  };
  message: string;
  thread_id: string;
  status: { code: string; message: string };
  rendered_pages: RenderedPage[];
} {
  const fallbackMessage =
    "This question is referenced by rules and was not deleted. To proceed, confirm and resend the request with confirm_deletion=true.";

  let rawDetail: unknown = undefined;
  try {
    const conflictData = responseText ? JSON.parse(responseText) : null;
    rawDetail = conflictData && typeof conflictData === "object" ? (conflictData as any).detail ?? conflictData : conflictData;
  } catch {
    rawDetail = responseText;
  }

  const detailObj = parseConflictDetailObject(rawDetail);
  const protectionRaw =
    detailObj?.deletion_protection && typeof detailObj.deletion_protection === "object" && !Array.isArray(detailObj.deletion_protection)
      ? (detailObj.deletion_protection as Record<string, unknown>)
      : {};

  const affected_rules = Array.isArray(protectionRaw.affected_rules)
    ? (protectionRaw.affected_rules as Array<Record<string, unknown>>)
    : [];
  const affected_spec_ids = Array.isArray(protectionRaw.affected_spec_ids)
    ? (protectionRaw.affected_spec_ids as string[]).filter((id) => typeof id === "string")
    : spec_id
      ? [spec_id]
      : [];

  const message =
    (typeof protectionRaw.message === "string" && protectionRaw.message.trim() ? protectionRaw.message : "") ||
    (typeof detailObj?.message === "string" && (detailObj.message as string).trim() ? (detailObj.message as string) : "") ||
    (typeof rawDetail === "string" ? rawDetail.replace(/^409:\s*/i, "").trim().slice(0, 500) : "") ||
    fallbackMessage;

  console.log("⚠️ Delete question blocked by rules (409). Normalized deletion_protection for confirmation UI.", {
    affected_rules_count: affected_rules.length,
    affected_spec_ids,
  });

  return {
    blocked: true,
    requires_confirmation: true,
    deletion_protection: {
      message,
      affected_rules,
      affected_spec_ids,
    },
    message,
    thread_id,
    status: {
      code: "blocked_by_rules",
      message,
    },
    rendered_pages: [],
  };
}

/**
 * POST .../survey-plan/{thread_id}/update — blocked delete-by-rules now returns HTTP 409 with a minimal body
 * (requires_confirmation, deletion_protection, message). No survey / rules_validation.
 * Normalize to the same shape as the legacy 200 blocked path so BuilderPage can open the confirmation dialog.
 */
function normalizeUpdatePlanDeletionConflict409Response(
  responseText: string,
  thread_id: string,
): {
  blocked: true;
  requires_confirmation: true;
  deletion_protection: {
    message: string;
    affected_rules: Array<Record<string, unknown>>;
    affected_spec_ids: string[];
  };
  message: string;
  thread_id: string;
} | null {
  let parsed: Record<string, unknown> | null = null;
  try {
    const raw = responseText ? JSON.parse(responseText) : null;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      parsed = raw as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  if (!parsed) return null;

  // FastAPI may wrap as { "detail": <object|string> }
  let root: Record<string, unknown> = parsed;
  if ("detail" in parsed && parsed.detail !== undefined) {
    const d = parsed.detail;
    if (d && typeof d === "object" && !Array.isArray(d)) {
      root = d as Record<string, unknown>;
    } else if (typeof d === "string") {
      const fromStr = parseConflictDetailObject(d);
      if (!fromStr) return null;
      root = fromStr;
    } else {
      return null;
    }
  }

  const dpRaw = root.deletion_protection;
  if (
    root.requires_confirmation !== true ||
    !dpRaw ||
    typeof dpRaw !== "object" ||
    Array.isArray(dpRaw)
  ) {
    return null;
  }

  const dp = dpRaw as Record<string, unknown>;
  const affected_rules = Array.isArray(dp.affected_rules)
    ? (dp.affected_rules as Array<Record<string, unknown>>)
    : [];
  const affected_spec_ids = Array.isArray(dp.affected_spec_ids)
    ? (dp.affected_spec_ids as string[]).filter((id) => typeof id === "string")
    : [];

  const dpMessage = typeof dp.message === "string" ? dp.message.trim() : "";
  const rootMessage = typeof root.message === "string" ? root.message.trim() : "";
  const message =
    rootMessage ||
    dpMessage ||
    "These questions are referenced by rules. To delete them, confirm and resend with confirm_deletion: true.";

  console.log(
    "⚠️ Update plan blocked by rules (HTTP 409). Showing deletion confirmation; resend with confirm_deletion: true.",
    { affected_spec_ids, affected_rules_count: affected_rules.length },
  );

  return {
    blocked: true,
    requires_confirmation: true,
    deletion_protection: {
      message: dpMessage || message,
      affected_rules,
      affected_spec_ids,
    },
    message,
    thread_id,
  };
}

/**
 * Create a survey plan by calling the POST endpoint.
 * Returns the thread_id which can be used to retrieve the plan later.
 * 
 * @param data - Request data including prompt, title, type, language, etc.
 * @returns Response containing thread_id
 */
/** Create may return thread_id only, or the full plan when the backend embeds it. */
export type CreateSurveyPlanResult = CreateSurveyPlanResponse & Partial<SurveyPlanResponse>;

export async function createSurveyPlan(
  data: CreateSurveyPlanRequest,
): Promise<CreateSurveyPlanResult> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, api.planner.create.path),
      joinUrl(baseUrl, `${api.planner.create.path}/`),
      joinUrl(altBaseUrl, api.planner.create.path),
      joinUrl(altBaseUrl, `${api.planner.create.path}/`),
    ]),
  );
  const generationRequestId = data.generation_request_id;
  const requestBody = plannerPayload(data);
  const capabilities = generationRequestId
    ? await requireGenerationCapability(
      fetch,
      Array.from(new Set([
        joinUrl(baseUrl, "/api/upsert-survey/generation-capabilities"),
        joinUrl(altBaseUrl, "/api/upsert-survey/generation-capabilities"),
      ])),
    )
    : null;

  const doPost = async (url: string) => {
    const init: RequestInit = {
      method: api.planner.create.method,
      headers: plannerRequestHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify(requestBody),
    };
    const res = generationRequestId
      ? await fetchGeneration(fetch, url, init, generationRequestId, capabilities?.application_deadline_seconds)
      : await fetch(url, init);
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      throw new Error(generationFailureMessage("Planner", res.status, text));
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  throwIfMemoryDecisionRequired(finalJson);

  // When create already embeds the full plan (common for census workbook path),
  // return it and let callers skip a redundant GET of the same huge payload.
  try {
    const embedded = normalizePlanResponse(finalJson);
    console.log("✅ Plan create returned embedded plan", {
      thread_id: embedded.thread_id,
      pages: embedded.plan?.pages?.length,
      approval_status: embedded.approval_status,
    });
    return embedded;
  } catch {
    // Fall through to thread_id-only response.
  }

  // Extract thread_id from various possible response structures
  let threadId: string | undefined;
  
  // Try different possible locations for thread_id
  if (finalJson && typeof finalJson === 'object') {
    const response = finalJson as any;
    // Check data.thread_id first (most common wrapped format)
    threadId = response.data?.thread_id;
    // Check thread_id at root level
    if (!threadId) threadId = response.thread_id;
    // Check if data is the thread_id itself (unlikely but possible)
    if (!threadId && typeof response.data === 'string') threadId = response.data;
  }

  if (!threadId) {
    console.error("❌ Could not find thread_id in create response");
    throw new Error(
      `Planner API response does not contain thread_id. Response structure: ${JSON.stringify(finalJson).substring(0, 500)}...`,
    );
  }

  console.log("✅ Plan created (thread_id only)", { thread_id: threadId });

  // Return normalized response
  return {
    meta: (finalJson as any)?.meta,
    status: (finalJson as any)?.status || { code: "success", message: "Plan created successfully" },
    thread_id: threadId,
    message: (finalJson as any)?.data?.message || (finalJson as any)?.message,
  };
}

/**
 * Retrieve a survey plan by thread_id.
 * When version is omitted, backend returns the latest active version.
 * When version is provided, backend returns that exact historical version.
 * 
 * @param thread_id - The unique thread identifier for the plan
 * @param version - Optional version number to fetch a specific historical version
 * @returns Full survey plan response with all metadata
 */
export async function getSurveyPlan(
  thread_id: string,
  version?: number,
): Promise<SurveyPlanResponse> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  // Replace :thread_id parameter in the path (buildUrl would return full URL, but we need just the path)
  const pathBase = api.planner.get.path.replace(':thread_id', thread_id);
  const path = version !== undefined ? `${pathBase}?version=${version}` : pathBase;
  
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const doGet = async (url: string) => {
    const res = await fetch(url, {
      method: api.planner.get.method,
      headers: { "Content-Type": "application/json" },
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doGet(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      throw new Error(`Planner API error (${res.status}). ${text || res.statusText}`);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  const normalized = normalizePlanResponse(finalJson);
  console.log("✅ Plan retrieved", {
    thread_id: normalized.thread_id,
    pages: normalized.plan?.pages?.length,
    approval_status: normalized.approval_status,
  });
  return normalized;
}

const researchText = z.object({ en: z.string().min(1), ar: z.string().min(1) });
const researchAnalysis = z.object({
  status: z.enum(["ready", "unavailable", "outdated"]),
  partial: z.boolean().optional(),
  analyzed_plan_version: z.number().int(),
  fieldwork: z.object({
    profile_ids: z.array(z.string()).max(4),
    complexity_field_ids: z.array(z.string()).max(5),
  }).nullish().catch(undefined),
  fieldwork_profiles: z.array(fieldworkProfileSchema).max(2).optional().catch(undefined),
  opportunities: z.array(z.object({
    id: z.string().min(1),
    title: researchText,
    benefit: researchText,
    evidence: researchText,
    population: researchText,
    proposed_action: researchText,
    missing_prerequisites: z.array(researchText),
    additional_questions: z.enum(["none", "needed", "unknown"]),
    category: z.enum(["knowledge", "collection_effort", "decision_support", "methodology"]).optional(),
    placement: z.enum(["opportunity", "risk", "optimization", "limitation"]).optional(),
    feasibility: z.enum(["supported", "confirm", "missing", "unsupported"]),
    field_ids: z.array(z.string()).min(1),
    grouping_field_ids: z.array(z.string()).max(6).optional(),
    section_ids: z.array(z.string()).min(1),
    analysis: z.enum(["distribution", "comparison", "text_themes", "derived_indicator", "reuse", "design_check"]),
    analyzed_plan_version: z.number().int(),
  })).max(6),
});
export type ResearchAnalysis = z.infer<typeof researchAnalysis>;

export async function getResearchPotential(threadId: string, version: number, prompt: string, signal: AbortSignal) {
  const baseUrl = import.meta.env.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const path = `/api/upsert-survey/survey-plan/${encodeURIComponent(threadId)}/research-potential`;
  for (const base of Array.from(new Set([baseUrl, toggleAnomalyPrefix(baseUrl)]))) {
    const response = await nativeFetch(plannerUrlWithIdentity(joinUrl(base, path)), {
      method: "POST",
      headers: plannerRequestHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      signal,
      body: JSON.stringify({ expected_version: version, original_prompt: prompt.slice(0, 50_000) }),
    });
    if (response.status === 404) continue;
    if (!response.ok) break;
    const result = researchAnalysis.parse(await response.json());
    if (result.analyzed_plan_version === version &&
        result.opportunities.every(item => item.analyzed_plan_version === version)) return result;
    break;
  }
  throw new Error("Research analysis unavailable");
}

function normalizePlanResponse(finalJson: unknown): SurveyPlanResponse {
  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Extract fields from either data object or root level
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract plan
  const plan = data.plan || response.plan;
  if (!plan) {
    console.error("❌ Could not find plan in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain plan");
  }

  // Extract other required fields
  const approvalStatus = data.approval_status || response.approval_status;
  const attempt = data.attempt !== undefined ? data.attempt : response.attempt;
  const responseVersion = data.version !== undefined ? data.version : response.version;

  if (approvalStatus === undefined || attempt === undefined || responseVersion === undefined) {
    console.error("❌ Response missing required fields:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response missing required fields (approval_status, attempt, or version)");
  }

  // Return normalized response with all fields at root level
  return {
    meta: response.meta,
    status: response.status || { code: "success", message: "Plan retrieved successfully" },
    thread_id: threadId,
    plan: plan,
    approval_status: approvalStatus,
    attempt: attempt,
    version: responseVersion,
    generated_questions: data.generated_questions || response.generated_questions,
  };
}

export type SurveyPlanStructureRevision = {
  preparation_activity?: PreparationActivity;
  expected_version?: number;
  indicator_restore?: { version: number; field_id: string };
  research_followup_field_id?: string;
  interview_cuts?: { version: number; target_seconds: number; question_ids: string[] };
  promotion_sector_decision?: "accepted" | "dismissed";
  question_counts: Record<string, number>;
  accepted_branch?: {
    kind: "taken_parental_leave";
    trigger_page_id: string;
    target_page_id: "parental_leave_followup";
  } | null;
  dismissed_suggestion_ids?: string[];
};

/** Save user edits to an unapproved plan without generating any questions. */
export async function reviseSurveyPlanStructure(
  thread_id: string,
  revision: SurveyPlanStructureRevision,
): Promise<SurveyPlanResponse> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/revise-structure`;
  const candidateUrls = Array.from(new Set([
    joinUrl(baseUrl, path),
    joinUrl(baseUrl, `${path}/`),
    joinUrl(altBaseUrl, path),
    joinUrl(altBaseUrl, `${path}/`),
  ]));

  let lastStatus = 0;
  let lastText = "";
  for (const url of candidateUrls) {
    const response = await fetch(url, {
      method: "POST",
      headers: plannerRequestHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify(revision),
    });
    lastStatus = response.status;
    lastText = await response.text();
    if (response.status === 404) continue;
    if (!response.ok) {
      throw new Error(`Plan revision failed (${response.status}). ${lastText || response.statusText}`);
    }
    const saved = JSON.parse(lastText || "{}");
    if (saved?.plan || saved?.data?.plan) return normalizePlanResponse(saved);
    return getSurveyPlan(thread_id);
  }

  throw new Error(
    lastStatus === 404
      ? `Planner API error (404). The structure revision endpoint was not found. Tried: ${candidateUrls.join(", ")}`
      : `Plan revision failed (${lastStatus}). ${lastText}`,
  );
}

/**
 * Retrieve the latest survey plan by thread_id using the /latest or /survey endpoint.
 * Tries /latest first, then falls back to /survey if /latest returns 404.
 *
 * @param thread_id - The unique thread identifier for the plan
 * @returns Full survey plan response with all metadata, or null if not found
 */
export async function getSurveyPlanLatest(
  thread_id: string,
): Promise<SurveyPlanResponse | null> {
  const baseUrl = stripTrailingAnomaly(
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL,
  );

  // Try /latest endpoint first
  const latestPath = api.planner.getLatest.path.replace(':thread_id', thread_id);
  const latestUrl = `${baseUrl}${latestPath}`;

  console.log("🔍 Fetching latest survey plan from:", latestUrl);

  let res = await fetch(latestUrl, {
    method: api.planner.getLatest.method,
    headers: { "Content-Type": "application/json" },
  });

  // If /latest returns 404, try /survey endpoint as fallback
  if (res.status === 404) {
    console.log("⚠️ /latest endpoint not found, trying /survey endpoint");
    const surveyPath = api.planner.getSurvey.path.replace(':thread_id', thread_id);
    const surveyUrl = `${baseUrl}${surveyPath}`;

    res = await fetch(surveyUrl, {
      method: api.planner.getSurvey.method,
      headers: { "Content-Type": "application/json" },
    });
  }

  // If still 404, return null instead of throwing (don't call API if not found)
  if (res.status === 404) {
    console.log("⚠️ Survey plan not found for thread_id:", thread_id);
    return null;
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Survey plan API error (${res.status}). ${text || res.statusText}`);
  }

  const finalJson = await res.json();

  // Log the full response for debugging
  console.log("🔍 Full survey plan latest API response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Survey plan API returned invalid response");
  }

  const response = finalJson as any;

  // Extract fields from either data object or root level
  const data = response.data || response;

  // Extract thread_id - check multiple possible locations
  const threadId = data.thread_id || response.thread_id || data.survey?.meta?.thread_id || response.survey?.meta?.thread_id || data.survey?.id || response.survey?.id;

  // Extract survey or plan - the /latest endpoint returns survey.pages format
  const survey = data.survey || response.survey;
  const plan = data.plan || response.plan;

  // If we have survey with pages, that's the format we need
  if (survey && survey.pages) {
    console.log("✅ Found survey.pages format in response");
    // Return response with survey field for BuilderPage to process
    return {
      meta: response.meta,
      status: response.status || { code: "success", message: "Survey retrieved successfully" },
      thread_id: threadId || survey.meta?.thread_id || survey.id,
      survey: survey,
      plan: undefined, // Not available in this format
      approval_status: undefined,
      attempt: undefined,
      version: survey.surveyVersion ? parseInt(survey.surveyVersion) : undefined,
      generated_questions: undefined,
    } as any;
  }

  // Otherwise, try to extract plan format
  if (!plan && !survey) {
    console.error("❌ Could not find plan or survey in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain plan or survey");
  }

  // Extract other required fields (only if we have plan format)
  const approvalStatus = data.approval_status || response.approval_status;
  const attempt = data.attempt !== undefined ? data.attempt : response.attempt;
  const version = data.version !== undefined ? data.version : response.version;

  // Return normalized response with all fields at root level
  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Plan retrieved successfully" },
    thread_id: threadId,
    survey: survey,
    plan: plan,
    approval_status: approvalStatus,
    attempt: attempt,
    version: version,
    generated_questions: data.generated_questions || response.generated_questions,
  };

  console.log("✅ Normalized latest survey plan response:", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/**
 * Fetch the version timeline for a survey.
 * GET /api/upsert-survey/survey-plan/{thread_id}/versions
 *
 * @param thread_id - The unique thread identifier for the survey
 * @returns Version timeline with active_version and list of versions (newest first from backend)
 */
export async function getSurveyVersions(
  thread_id: string,
): Promise<SurveyVersionTimelineResponse> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = api.planner.getVersions.path.replace(':thread_id', thread_id);

  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  let lastStatus = 0;
  let lastText = "";

  for (const url of candidateUrls) {
    const res = await fetch(url, {
      method: api.planner.getVersions.method,
      headers: { "Content-Type": "application/json" },
    });
    const text = await res.text();
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      if (res.status === 404) continue;
      throw new Error(`Versions API error (${res.status}). ${text || res.statusText}`);
    }

    const json = text ? JSON.parse(text) : null;
    return json as SurveyVersionTimelineResponse;
  }

  if (lastStatus === 404) {
    throw new Error(
      `Versions API error (404). Endpoint not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  throw new Error(`Versions API error (${lastStatus}). ${lastText || "Unknown error"}`);
}

/** Response from GET .../stored-update-prompt — backend may add extra fields */
export type StoredUpdatePromptResponse = {
  update_prompt: string | null;
  thread_id?: string;
  version?: number;
} & Record<string, unknown>;

/**
 * Read-only: canonical update instruction stored on the versioned questions snapshot.
 * GET /api/upsert-survey/survey-plan/{thread_id}/stored-update-prompt?version=N
 * Omit version to get the latest questions snapshot's stored prompt.
 * 404 if the snapshot does not exist.
 */
export async function getStoredUpdatePrompt(
  thread_id: string,
  version?: number,
): Promise<StoredUpdatePromptResponse> {
  const baseUrlRaw =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const baseUrl = stripTrailingAnomaly(baseUrlRaw);
  const pathBase = `/api/upsert-survey/survey-plan/${thread_id}/stored-update-prompt`;
  const query = version !== undefined ? `?version=${encodeURIComponent(String(version))}` : "";
  const url = joinUrl(baseUrl, `${pathBase}${query}`);

  const res = await fetch(url, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });
  const text = await res.text();

  if (res.status === 404) {
    throw new Error("No snapshot found for this version.");
  }
  if (!res.ok) {
    let msg = text || res.statusText;
    try {
      const err = text ? JSON.parse(text) : null;
      if (typeof err?.detail === "string") msg = err.detail;
      else if (err?.detail?.message) msg = err.detail.message;
    } catch {
      // keep msg
    }
    throw new Error(`Stored update prompt API error (${res.status}). ${msg}`);
  }

  try {
    const json = text ? JSON.parse(text) : null;
    if (!json || typeof json !== "object") {
      throw new Error("Invalid JSON response");
    }
    return json as StoredUpdatePromptResponse;
  } catch (e) {
    if (e instanceof Error && e.message === "Invalid JSON response") throw e;
    throw new Error("Stored update prompt API returned invalid JSON.");
  }
}

/**
 * Read-only: update history entry for a specific version (if backend exposes richer history than stored prompt).
 * GET /api/upsert-survey/survey-plan/{thread_id}/update-history/{version}
 */
export async function getUpdateHistoryForVersion(
  thread_id: string,
  version: number,
): Promise<Record<string, unknown>> {
  const baseUrlRaw =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const baseUrl = stripTrailingAnomaly(baseUrlRaw);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/update-history/${encodeURIComponent(String(version))}`;
  const url = joinUrl(baseUrl, path);

  const res = await fetch(url, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });
  const text = await res.text();

  if (res.status === 404) {
    throw new Error("No update history found for this version.");
  }
  if (!res.ok) {
    throw new Error(`Update history API error (${res.status}). ${text || res.statusText}`);
  }
  const json = text ? JSON.parse(text) : null;
  if (!json || typeof json !== "object") {
    throw new Error("Update history API returned invalid JSON.");
  }
  return json as Record<string, unknown>;
}

/**
 * Fetch survey with plan and questions by thread_id.
 * When version is omitted, backend returns the latest active version.
 * When version is provided, backend returns that exact historical version.
 * GET /api/upsert-survey/survey-plan/{thread_id}/survey?version=N
 *
 * @param thread_id - The unique thread identifier for the survey
 * @param version - Optional version number to fetch a specific historical version
 * @returns Full survey plan response (plan + questions in survey.pages format), or null if not found
 */
export type SurveyQuestionLabels = {
  language?: string;
  pages?: { controls?: { id: string; spec_id?: string; label: string | { en?: string; ar?: string };
    settings?: { props?: { options?: { id: string; label: string | { en?: string; ar?: string } }[] } } }[] }[];
};

export async function getSurveyWithQuestions(
  thread_id: string,
  version?: number,
): Promise<(SurveyPlanResponse & { survey?: SurveyQuestionLabels }) | null> {
  const baseUrl = stripTrailingAnomaly(
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL,
  );
  const pathBase = api.planner.getSurvey.path.replace(':thread_id', thread_id);
  const path = version !== undefined ? `${pathBase}?version=${version}` : pathBase;
  const url = `${baseUrl}${path}`;

  const res = await fetch(url, {
    method: api.planner.getSurvey.method,
    headers: { "Content-Type": "application/json" },
  });

  if (res.status === 404) {
    return null;
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Survey API error (${res.status}). ${text || res.statusText}`);
  }

  const finalJson = await res.json();
  if (!finalJson || typeof finalJson !== "object") {
    throw new Error("Survey API returned invalid response");
  }

  const response = finalJson as any;
  const data = response.data || response;
  const survey = data.survey || response.survey;
  const plan = data.plan || response.plan;
  const threadId =
    data.thread_id ||
    response.thread_id ||
    survey?.meta?.thread_id ||
    survey?.id;

  if (survey?.pages) {
    return {
      meta: response.meta,
      status: response.status || { code: "success", message: "Survey retrieved successfully" },
      thread_id: threadId || thread_id,
      survey,
      plan,
      approval_status: data.approval_status ?? response.approval_status,
      attempt: data.attempt ?? response.attempt,
      version: data.version ?? response.version ?? survey?.surveyVersion,
      generated_questions: data.generated_questions ?? response.generated_questions,
    } as SurveyPlanResponse;
  }

  if (plan) {
    return {
      meta: response.meta,
      status: response.status || { code: "success", message: "Plan retrieved successfully" },
      thread_id: threadId || thread_id,
      survey,
      plan,
      approval_status: data.approval_status ?? response.approval_status,
      attempt: data.attempt ?? response.attempt,
      version: data.version ?? response.version,
      generated_questions: data.generated_questions ?? response.generated_questions,
    } as SurveyPlanResponse;
  }

  return null;
}

/**
 * Revert survey to a previous version.
 * POST /api/upsert-survey/survey-plan/{thread_id}/revert?version=N
 * Creates a NEW version based on version N. Older versions remain in history.
 *
 * @param thread_id - The unique thread identifier for the survey
 * @param version - Version number to revert to
 * @returns The new active version (survey plan response)
 */
export async function revertSurveyVersion(
  thread_id: string,
  version: number,
): Promise<SurveyPlanResponse> {
  const baseUrl = stripTrailingAnomaly(
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL,
  );
  const pathBase = api.planner.revert.path.replace(":thread_id", thread_id);
  const path = `${pathBase}?version=${version}`;
  const url = `${baseUrl}${path}`;

  const res = await fetch(url, {
    method: api.planner.revert.method,
    headers: { "Content-Type": "application/json" },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Revert API error (${res.status}). ${text || res.statusText}`);
  }

  const finalJson = await res.json();
  if (!finalJson || typeof finalJson !== "object") {
    throw new Error("Revert API returned invalid response");
  }

  const response = finalJson as any;
  const data = response.data || response;
  const survey = data.survey || response.survey;
  const plan = data.plan || response.plan;

  // Backend may return full survey (legacy) or minimal { thread_id, target_version, new_version }
  if (response.new_version !== undefined && !survey?.pages && !plan) {
    const newVersion = response.new_version;
    const fetched = await getSurveyWithQuestions(thread_id, newVersion);
    if (fetched) return fetched;
    throw new Error(`Revert created version ${newVersion} but could not load it`);
  }

  const threadId =
    data.thread_id ||
    response.thread_id ||
    survey?.meta?.thread_id ||
    survey?.id;

  if (survey?.pages) {
    return {
      meta: response.meta,
      status: response.status || { code: "success", message: "Reverted successfully" },
      thread_id: threadId || thread_id,
      survey,
      plan,
      approval_status: data.approval_status ?? response.approval_status,
      attempt: data.attempt ?? response.attempt,
      version: data.version ?? response.version ?? survey?.surveyVersion,
      generated_questions: data.generated_questions ?? response.generated_questions,
    } as SurveyPlanResponse;
  }

  if (plan) {
    return {
      meta: response.meta,
      status: response.status || { code: "success", message: "Reverted successfully" },
      thread_id: threadId || thread_id,
      survey,
      plan,
      approval_status: data.approval_status ?? response.approval_status,
      attempt: data.attempt ?? response.attempt,
      version: data.version ?? response.version,
      generated_questions: data.generated_questions ?? response.generated_questions,
    } as SurveyPlanResponse;
  }

  throw new Error("Revert API response does not contain plan or survey");
}

/** Survey history action item from GET .../survey-history */
export interface SurveyHistoryItem {
  action: string;
  timestamp: string;
  is_active?: boolean;
  version?: number;
}

/** Survey history response */
export interface SurveyHistoryResponse {
  thread_id: string;
  active_version: number;
  history: SurveyHistoryItem[];
}

/**
 * Fetch survey action history (created, approved, updated, reverted).
 * GET /api/upsert-survey/survey-plan/{thread_id}/survey-history
 *
 * @param thread_id - The unique thread identifier for the survey
 */
export async function getSurveyHistory(
  thread_id: string,
): Promise<SurveyHistoryResponse> {
  const baseUrl = stripTrailingAnomaly(
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL,
  );
  const path = api.planner.surveyHistory.path.replace(":thread_id", thread_id);
  const url = `${baseUrl}${path}`;

  const res = await fetch(url, {
    method: api.planner.surveyHistory.method,
    headers: { "Content-Type": "application/json" },
  });

  if (res.status === 404) {
    throw new Error(`Survey history not found for thread ${thread_id}`);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Survey history API error (${res.status}). ${text || res.statusText}`);
  }

  return res.json();
}

/**
 * Convert new survey structure (with survey.pages[].controls[]) to rendered_pages format
 * This handles the new API response structure from the approve endpoint
 */
function convertSurveyToRenderedPages(survey: any): RenderedPage[] {
  console.log("🔄 convertSurveyToRenderedPages called with:", {
    hasSurvey: !!survey,
    hasPages: !!survey?.pages,
    pagesIsArray: Array.isArray(survey?.pages),
    pagesCount: survey?.pages?.length || 0,
  });

  if (!survey || !survey.pages || !Array.isArray(survey.pages)) {
    console.warn("⚠️ convertSurveyToRenderedPages: Invalid survey structure", survey);
    return [];
  }

  return survey.pages.map((page: any) => {
    const controls = page.controls || [];
    const questions = controls.map((control: any) => {
      // Extract question text from label (can be object with language keys or string)
      // Preserve bilingual structure as object {en: "...", ar: "..."} instead of combining
      const label = control.label || {};
      let questionText: string | { en: string; ar: string };
      if (typeof label === 'string') {
        questionText = label;
      } else {
        const enText = label.en || '';
        const arText = label.ar || '';
        if (enText && arText) {
          // Preserve bilingual structure as object
          questionText = { en: enText, ar: arText };
        } else if (enText || arText) {
          // If only one language, use it as string (backward compatible)
          questionText = enText || arText;
        } else {
          // Fallback to any available value
          questionText = Object.values(label)[0] as string || '';
        }
      }

      // Extract options from settings.props.options (correct path based on API structure)
      // Options can be strings or bilingual objects {en: "...", ar: "..."}
      const options: Array<string | { en: string; ar: string }> = [];
      // Try both paths: settings.props.options (new structure) and props.options (legacy)
      const optionsArray = control.settings?.props?.options || control.props?.options;

      if (optionsArray && Array.isArray(optionsArray) && optionsArray.length > 0) {
        optionsArray.forEach((opt: any, idx: number) => {
          try {
            const optLabel = opt.label || {};
            let optionText: string | { en: string; ar: string } = '';
            
            if (typeof optLabel === 'string') {
              optionText = optLabel;
            } else if (optLabel && typeof optLabel === 'object') {
              const enOpt = optLabel.en || '';
              const arOpt = optLabel.ar || '';
              if (enOpt && arOpt) {
                // Preserve bilingual structure as object
                optionText = { en: enOpt, ar: arOpt };
              } else if (enOpt || arOpt) {
                // If only one language, use it as string
                optionText = enOpt || arOpt;
              } else {
                // Fallback to any available value
                optionText = (Object.values(optLabel).find((v: any) => v && typeof v === 'string') as string) || '';
              }
            }
            
            // Only add non-empty options
            if ((typeof optionText === 'string' && optionText.trim().length > 0) || 
                (typeof optionText === 'object' && (optionText.en || optionText.ar))) {
              options.push(optionText);
            } else {
              console.warn(`⚠️ Empty option text for ${control.id} option ${idx}:`, opt);
            }
          } catch (error) {
            console.error(`❌ Error extracting option ${idx} for ${control.id}:`, error, opt);
          }
        });
        
        // Debug logging for options extraction
        if (options.length > 0) {
          console.log(`✅ Extracted ${options.length}/${optionsArray.length} options for ${control.id} (${control.type}):`, options.slice(0, 3));
        } else {
          console.warn(`⚠️ No valid options extracted for ${control.id} (${control.type}) - had ${optionsArray.length} options:`, optionsArray);
        }
      } else if (['radio', 'checkbox_list', 'dropdown_list', 'select'].includes(control.type)) {
        // Warn if question type requires options but none were found
        console.warn(`⚠️ Question ${control.id} is type ${control.type} but has no options. Checked:`, {
          hasSettingsPropsOptions: !!control.settings?.props?.options,
          hasPropsOptions: !!control.props?.options,
          settings: control.settings,
          props: control.props,
        });
      }

      // Extract scale information from settings.props.scale (correct path)
      // Try both paths: settings.props.scale (new structure) and props.scale (legacy)
      const scaleData = control.settings?.props?.scale || control.props?.scale;
      const scale = scaleData ? {
        min: scaleData.min,
        max: scaleData.max,
        labels: (() => {
          const labels = scaleData.labels || {};
          if (!labels || typeof labels === 'string') {
            return labels;
          }
          // Preserve bilingual structure as objects instead of combining
          const result: any = {};
          if (labels.min) {
            if (typeof labels.min === 'string') {
              result.min = labels.min;
            } else {
              const enMin = labels.min.en || '';
              const arMin = labels.min.ar || '';
              if (enMin && arMin) {
                // Preserve bilingual structure
                result.min = { en: enMin, ar: arMin };
              } else {
                // If only one language, use as string
                result.min = enMin || arMin || Object.values(labels.min)[0] || '';
              }
            }
          }
          if (labels.max) {
            if (typeof labels.max === 'string') {
              result.max = labels.max;
            } else {
              const enMax = labels.max.en || '';
              const arMax = labels.max.ar || '';
              if (enMax && arMax) {
                // Preserve bilingual structure
                result.max = { en: enMax, ar: arMax };
              } else {
                // If only one language, use as string
                result.max = enMax || arMax || Object.values(labels.max)[0] || '';
              }
            }
          }
          return result;
        })()
      } : undefined;

      // Extract validation rules
      const validation = control.settings?.validations ? {
        required: control.settings.validations.required || false,
        max_length: control.settings.validations.max_length,
        min_length: control.settings.validations.min_length,
        pattern: control.settings.validations.pattern,
        ...control.settings.validations
      } : undefined;

      // Map question types: select -> dropdown_list (QuestionCard expects dropdown_list)
      let questionType = control.type || 'text';
      if (questionType === 'select') {
        questionType = 'dropdown_list';
      }

      const questionData = {
        spec_id: control.id || control.name || '',
        question_type: questionType,
        question_text: questionText, // Can be string or {en: "...", ar: "..."}
        required: control.settings?.validations?.required || false,
        options: options, // Always include options array (even if empty) - can contain strings or {en: "...", ar: "..."}
        scale: scale,
        validation: validation,
        skip_logic: control.skip_logic || undefined,
      };
      
      // Debug: Log bilingual structure preservation
      if (typeof questionText === 'object' && questionText !== null && 'en' in questionText && 'ar' in questionText) {
        console.log(`✅ Preserved bilingual question_text for ${control.id}:`, {
          en: questionText.en.substring(0, 50),
          ar: questionText.ar.substring(0, 50),
        });
      }
      if (options.length > 0 && typeof options[0] === 'object' && options[0] !== null && 'en' in options[0]) {
        console.log(`✅ Preserved bilingual options for ${control.id}:`, options.slice(0, 2));
      }
      
      // Debug logging for question data - especially for questions that should have options
      if (['radio', 'checkbox_list', 'dropdown_list', 'select'].includes(questionType)) {
        if (options.length > 0) {
          const questionTextStr = typeof questionText === 'string' ? questionText : (questionText.en || questionText.ar || '');
          console.log(`✅ Question ${control.id} (${questionType}) - ${options.length} options:`, {
            text: questionTextStr.substring(0, 50) + (questionTextStr.length > 50 ? '...' : ''),
            options: options,
            fullQuestionData: questionData, // Log full question data for verification
          });
        } else {
          const questionTextStr = typeof questionText === 'string' ? questionText : (questionText.en || questionText.ar || '');
          console.error(`❌ Question ${control.id} (${questionType}) - NO OPTIONS!`, {
            text: questionTextStr.substring(0, 50),
            controlProps: control.props,
            hasPropsOptions: !!control.props?.options,
            propsOptionsLength: control.props?.options?.length || 0,
            propsOptions: control.props?.options,
          });
        }
      }
      
      return questionData;
    });

    // Extract page title (prefer title, then name, then id)
    // Can be object with language keys or string
    const pageTitle = page.title ?? page.name ?? {};
    const pageName = typeof pageTitle === 'string' 
      ? pageTitle 
      : (pageTitle.en || pageTitle.ar || page.id || `Page ${page.id || ''}`);

    return {
      name: pageName,
      questions: questions,
    };
  });
}

/**
 * Approve a survey plan by calling the POST approve endpoint.
 * Legacy (no approve_stage): sets approved and generates questions.
 * Staged: pass approve_stage "structure" | "module" | "detail" (no question gen on structure/module).
 *
 * @param thread_id - The unique thread identifier for the plan
 * @param optionsOrMemoryIds - Approve options, or legacy selected_memory_ids array
 * @returns Full survey plan response (generated_questions only on legacy full approve)
 */
export async function approveSurveyPlan(
  thread_id: string,
  optionsOrMemoryIds: string[] | ApproveSurveyPlanOptions = [],
): Promise<SurveyPlanResponse> {
  const options: ApproveSurveyPlanOptions = Array.isArray(optionsOrMemoryIds)
    ? { selected_memory_ids: optionsOrMemoryIds }
    : optionsOrMemoryIds ?? {};
  const selected_memory_ids = options.selected_memory_ids ?? [];

  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/approve`;
  
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const body: Record<string, unknown> = {
    ...selectedMemoryPayload(selected_memory_ids),
  };
  if (options.selected_model) body.selected_model = options.selected_model;
  if (options.expected_version != null) body.expected_version = options.expected_version;
  if (options.confirm_bilingual) body.confirm_bilingual = true;
  if (options.preparation_activity) body.preparation_activity = options.preparation_activity;
  if (options.approve_stage) body.approve_stage = options.approve_stage;
  if (options.module_id) body.module_id = options.module_id;
  if (options.expected_content_fingerprint) {
    body.expected_content_fingerprint = options.expected_content_fingerprint;
  }

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      throwIfCannotFinalize422(res.status, text);
      throwIfStagedReviewConflict(res.status, text);
      throw new Error(`Planner API error (${res.status}). ${text || res.statusText}`);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API approve response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Check for new structure: { timestamp: "...", survey: { id, pages: [...], meta: {...} } }
  if (response.survey) {
    console.log("✅ Detected new survey structure format");
    const survey = response.survey;
    const threadId = survey.id || survey.meta?.thread_id || thread_id;
    const surveyVersion = survey.surveyVersion || survey.version || "1";
    
    // Log survey structure for debugging
    console.log("📋 Survey structure:", {
      id: survey.id,
      pagesCount: survey.pages?.length || 0,
      firstPageControlsCount: survey.pages?.[0]?.controls?.length || 0,
      firstControlType: survey.pages?.[0]?.controls?.[0]?.type,
      firstControlHasOptions: !!survey.pages?.[0]?.controls?.[0]?.props?.options,
      firstControlOptionsCount: survey.pages?.[0]?.controls?.[0]?.props?.options?.length || 0,
    });
    
    // Convert survey structure to rendered_pages format
    const renderedPages = convertSurveyToRenderedPages(survey);
    
    // Verify rendered pages have options
    console.log("📋 Rendered pages result:", {
      pagesCount: renderedPages.length,
      firstPageQuestionsCount: renderedPages[0]?.questions?.length || 0,
      firstQuestionType: renderedPages[0]?.questions?.[0]?.question_type,
      firstQuestionOptionsCount: renderedPages[0]?.questions?.[0]?.options?.length || 0,
      firstQuestionOptions: renderedPages[0]?.questions?.[0]?.options?.slice(0, 3),
    });
    
    // Extract title (can be object with language keys or string)
    const titleObj = survey.title || {};
    const title = typeof titleObj === 'string' 
      ? titleObj 
      : (titleObj.en || titleObj.ar || Object.values(titleObj)[0] || '');

    // Create a plan structure from the survey
    const plan: any = {
      title: title,
      type: survey.type || "survey",
      language: survey.language || "en",
      pages: survey.pages.map((page: any) => {
        // Prefer title, then name, then id for page name
        const pageTitle = page.title ?? page.name ?? {};
        const pageName = typeof pageTitle === 'string' 
          ? pageTitle 
          : (pageTitle.en || pageTitle.ar || page.id || '');
        return {
          name: pageName,
          question_specs: [], // Empty since we have rendered questions
        };
      }),
    };

    // Extract meta - can be at root level, nested in survey.meta, or both
    // Merge root-level timestamp with survey.meta if both exist
    const rootMeta = response.meta || (response.timestamp ? { timestamp: response.timestamp } : undefined);
    const surveyMeta = survey.meta;
    const mergedMeta = surveyMeta 
      ? { ...surveyMeta, ...(rootMeta || {}) }
      : rootMeta;

    // Verify rendered pages have options before returning
    const totalQuestions = renderedPages.reduce((sum, page) => sum + (page.questions?.length || 0), 0);
    const questionsWithOptions = renderedPages.flatMap(page => 
      (page.questions || []).filter(q => q.options && Array.isArray(q.options) && q.options.length > 0)
    );
    console.log("📊 Rendered pages summary:", {
      totalPages: renderedPages.length,
      totalQuestions: totalQuestions,
      questionsWithOptions: questionsWithOptions.length,
      sampleQuestionWithOptions: questionsWithOptions[0] ? {
        spec_id: questionsWithOptions[0].spec_id,
        type: questionsWithOptions[0].question_type,
        optionsCount: questionsWithOptions[0].options?.length,
        options: questionsWithOptions[0].options,
      } : null,
    });

    // Return normalized response in the expected format
    const normalizedResponse: SurveyPlanResponse = {
      meta: mergedMeta,
      status: { code: "success", message: "Plan approved successfully" },
      thread_id: threadId,
      plan: plan,
      approval_status: "approved" as const,
      attempt: 1, // Default attempt number
      version: parseInt(surveyVersion) || 1,
      generated_questions: {
        rendered_pages: renderedPages,
      },
    };

    console.log("✅ Normalized approve response (new structure) - generated_questions.rendered_pages:", {
      pagesCount: normalizedResponse.generated_questions?.rendered_pages?.length || 0,
      firstPageQuestionsCount: normalizedResponse.generated_questions?.rendered_pages?.[0]?.questions?.length || 0,
      firstQuestionHasOptions: !!normalizedResponse.generated_questions?.rendered_pages?.[0]?.questions?.[0]?.options,
      firstQuestionOptionsCount: normalizedResponse.generated_questions?.rendered_pages?.[0]?.questions?.[0]?.options?.length || 0,
    });
    return normalizedResponse;
  }
  
  // Legacy structure handling (for backward compatibility)
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract plan
  const plan = data.plan || response.plan;
  if (!plan) {
    console.error("❌ Could not find plan in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain plan");
  }

  // Extract other required fields
  const approvalStatus = data.approval_status || response.approval_status;
  const attempt = data.attempt !== undefined ? data.attempt : response.attempt;
  const version = data.version !== undefined ? data.version : response.version;

  if (approvalStatus === undefined || attempt === undefined || version === undefined) {
    console.error("❌ Response missing required fields:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response missing required fields (approval_status, attempt, or version)");
  }

  // Return normalized response with all fields at root level
  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Plan approved successfully" },
    thread_id: threadId,
    plan: plan,
    approval_status: approvalStatus,
    attempt: attempt,
    version: version,
    generated_questions: data.generated_questions || response.generated_questions,
  };

  console.log("✅ Normalized approve response (legacy structure):", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/**
 * Reject a survey plan by calling the POST reject endpoint.
 * This sets the approval status to "rejected" and optionally regenerates the plan
 * with feedback. The first plan starts at attempt 0, and users can reject up to 3 times
 * (attempts 0, 1, 2). If attempt >= 3, returns an error.
 * 
 * @param thread_id - The unique thread identifier for the plan
 * @param feedback - Required feedback explaining why the plan was rejected
 * @returns Full survey plan response with regenerated plan (if attempt < 3)
 * @throws Error with MAX_PLAN_ATTEMPTS_REACHED if attempt >= 3
 */
export type CoverageRevisionRequest = { expected_version: number; requirement_ids: string[] };

export async function rejectSurveyPlan(
  thread_id: string,
  feedback: string,
  coverage_revision?: CoverageRevisionRequest,
): Promise<SurveyPlanResponse> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/reject`;
  
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback, coverage_revision }),
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      
      // Check for MAX_PLAN_ATTEMPTS_REACHED error (400)
      if (res.status === 400) {
        try {
          const errorData = JSON.parse(text);
          if (errorData.detail?.error_code === 'MAX_PLAN_ATTEMPTS_REACHED') {
            // Create a custom error that can be caught and handled specially
            const error = new Error(errorData.detail.message || "Maximum plan attempts reached");
            (error as any).errorCode = 'MAX_PLAN_ATTEMPTS_REACHED';
            (error as any).threadId = errorData.detail.thread_id;
            (error as any).currentAttempt = errorData.detail.current_attempt;
            (error as any).maxAttempts = errorData.detail.max_attempts;
            throw error;
          }
        } catch (parseError) {
          // If parsing fails, throw generic error
        }
      }
      
      throw new Error(`Planner API error (${res.status}). ${text || res.statusText}`);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API reject response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Extract fields from either data object or root level
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract plan
  const plan = data.plan || response.plan;
  if (!plan) {
    console.error("❌ Could not find plan in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain plan");
  }

  // Extract other required fields
  const approvalStatus = data.approval_status || response.approval_status;
  const attempt = data.attempt !== undefined ? data.attempt : response.attempt;
  const version = data.version !== undefined ? data.version : response.version;

  if (approvalStatus === undefined || attempt === undefined || version === undefined) {
    console.error("❌ Response missing required fields:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response missing required fields (approval_status, attempt, or version)");
  }

  // Return normalized response with all fields at root level
  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Plan rejected and regenerated successfully" },
    thread_id: threadId,
    plan: plan,
    approval_status: approvalStatus,
    attempt: attempt,
    version: version,
    generated_questions: data.generated_questions || response.generated_questions,
  };

  console.log("✅ Normalized reject response:", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/**
 * Generate, validate, and fix questions for an approved survey plan.
 * This endpoint generates questions from the approved plan, validates them,
 * and optionally fixes issues automatically.
 * 
 * @param thread_id - The unique thread identifier for the approved plan
 * @param auto_fix - Whether to automatically fix validation issues (default: true)
 * @returns Response containing rendered pages with questions, validation results, and save status
 */
export async function generateValidateFixQuestions(
  thread_id: string,
  auto_fix: boolean = true,
): Promise<GenerateValidateFixResponse> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  // New endpoint: POST /api/survey-plan/{thread_id}/generate-validate-fix
  // Backward-compatible: POST /api/upsert-survey/survey-plan/{thread_id}/generate-validate-fix
  const pathBases = [
    `/api/survey-plan/${thread_id}/generate-validate-fix`,
    `/api/upsert-survey/survey-plan/${thread_id}/generate-validate-fix`,
  ];
  const queryParam = `?auto_fix=${encodeURIComponent(String(auto_fix))}`;

  const candidateUrls = Array.from(
    new Set(
      pathBases.flatMap((p) => [
        joinUrl(baseUrl, `${p}${queryParam}`),
        joinUrl(baseUrl, `${p}${queryParam}/`),
        joinUrl(altBaseUrl, `${p}${queryParam}`),
        joinUrl(altBaseUrl, `${p}${queryParam}/`),
      ]),
    ),
  );

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}), // Empty body is acceptable
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      throwIfCannotFinalize422(res.status, text);
      throw new Error(`Planner API error (${res.status}). ${text || res.statusText}`);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API generate-validate-fix response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Extract fields from either data object or root level
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract rendered_pages
  const renderedPages = data.rendered_pages || response.rendered_pages;
  if (!renderedPages || !Array.isArray(renderedPages)) {
    console.error("❌ Could not find rendered_pages in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain rendered_pages");
  }

  // Return normalized response with all fields at root level
  const normalizedResponse: GenerateValidateFixResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Questions generated, validated, and fixed successfully" },
    thread_id: threadId,
    rendered_pages: renderedPages,
    error: data.error || response.error || null,
    validation: data.validation || response.validation || null,
    saved: data.saved !== undefined ? data.saved : response.saved,
  };

  console.log("✅ Normalized generate-validate-fix response:", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/**
 * Generate questions for a survey plan by calling the POST generate-questions endpoint.
 * Generates survey questions from an approved survey plan.
 * For staged review, pass module_id + generation_scope: "module".
 *
 * @param thread_id - The unique thread identifier for the approved plan
 * @param optionsOrMemoryIds - Generate options, or legacy selected_memory_ids array
 * @returns Response containing rendered pages with questions
 */
export async function generateQuestions(
  thread_id: string,
  optionsOrMemoryIds: string[] | GenerateQuestionsOptions = [],
): Promise<GenerateValidateFixResponse> {
  const options: GenerateQuestionsOptions = Array.isArray(optionsOrMemoryIds)
    ? { selected_memory_ids: optionsOrMemoryIds }
    : optionsOrMemoryIds ?? {};
  const selected_memory_ids = options.selected_memory_ids ?? [];

  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/generate-questions`;

  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const body: Record<string, unknown> = {
    ...selectedMemoryPayload(selected_memory_ids),
  };
  if (options.module_id) body.module_id = options.module_id;
  if (options.generation_scope) body.generation_scope = options.generation_scope;
  if (options.force_regenerate === true) body.force_regenerate = true;

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      throwIfCannotFinalize422(res.status, text);
      throwIfStagedReviewConflict(res.status, text);
      throw new Error(`Planner API error (${res.status}). ${text || res.statusText}`);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API generate-questions response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== "object") {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;

  // Extract fields from either data object or root level
  const data = response.data || response;

  // Extract thread_id
  const threadId = data.thread_id || response.thread_id || thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract rendered_pages
  const renderedPages = data.rendered_pages || response.rendered_pages;
  if (!renderedPages || !Array.isArray(renderedPages)) {
    console.error("❌ Could not find rendered_pages in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain rendered_pages");
  }

  // Return normalized response with all fields at root level
  const normalizedResponse: GenerateValidateFixResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Questions generated successfully" },
    thread_id: threadId,
    rendered_pages: renderedPages,
    error: data.error || response.error || null,
    validation: data.validation || response.validation || null,
    saved: data.saved !== undefined ? data.saved : response.saved,
  };

  console.log("✅ Normalized generate-questions response:", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

// SSE_STREAMING

// Event type definitions matching the documented SSE event structure
export interface ConnectedEvent {
  message: string;
  thread_id: string;
}

export interface MaterializationStartEvent {
  thread_id: string;
  message: string;
}

export interface MaterializationCompleteEvent {
  thread_id: string;
  message: string;
  version: number;
}

export interface ReconciliationStartEvent {
  thread_id: string;
  message: string;
}

export interface ReconciliationCompleteEvent {
  thread_id: string;
  message: string;
  version: number;
}

export interface WriterStartEvent {
  thread_id: string;
  message: string;
  pages_count: number;
}

export interface BatchCompleteEvent {
  batch_number: number;
  total_batches: number;
  questions_in_batch: number;
  message: string;
}

export interface CriticStartEvent {
  thread_id: string;
  fix_attempt: number;
  message: string;
}

export interface CriticCompleteEvent {
  thread_id: string;
  fix_attempt: number;
  passed: boolean;
  issue_count: number;
  message: string;
}

export interface FixerStartEvent {
  thread_id: string;
  fix_attempt: number;
  issue_count: number;
  error_count: number;
  message: string;
}

export interface FixerCompleteEvent {
  thread_id: string;
  fix_attempt: number;
  message: string;
}

export interface CompleteEvent {
  thread_id: string;
  total_pages: number;
  total_questions: number;
  validation_passed: boolean;
  saved: boolean;
  result: any;
}

export interface ErrorEvent {
  thread_id: string;
  error_type: string;
  error_message: string;
}

/**
 * DO NOT CALL. Frontend must never call the generate-questions-stream API.
 * Use generateQuestions() (POST .../generate-questions) instead.
 *
 * Generate questions with SSE progress streaming.
 * This function streams progress events from the backend as questions are generated.
 * Uses fetch with streaming reader (not EventSource) since the endpoint is POST.
 *
 * The endpoint emits SSE events in the format:
 *   event: <event_type>
 *   data: <json_data>
 *
 * @param thread_id - The unique thread identifier for the approved plan
 * @param onProgress - Callback for progress events (eventType, data)
 * @param onDone - Callback when generation completes with final result
 * @param onError - Callback for errors
 * @returns Cleanup function to abort the stream
 */
export function generateQuestionsStream(
  thread_id: string,
  onProgress: (eventType: string, data: any) => void,
  onDone: (finalResult?: any) => void,
  onError: (error: string) => void,
  selected_memory_ids: string[] = [],
): () => void {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/generate-questions-stream`;

  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const controller = new AbortController();
  let currentUrlIndex = 0;

  const tryStream = async (url: string) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Accept": "text/event-stream",
          "Cache-Control": "no-cache",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ ...selectedMemoryPayload(selected_memory_ids) }),
        signal: controller.signal
      });

      if (!res.ok) {
        if (res.status === 404 && currentUrlIndex < candidateUrls.length - 1) {
          currentUrlIndex++;
          return tryStream(candidateUrls[currentUrlIndex]);
        }
        onError(`HTTP ${res.status}`);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        onError("No response body");
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let currentEventType: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmedLine = line.trim();

          if (trimmedLine.startsWith("event: ")) {
            currentEventType = trimmedLine.substring(7).trim();
          } else if (trimmedLine.startsWith("data: ")) {
            const dataStr = trimmedLine.substring(6);

            if (!currentEventType) {
              continue;
            }

            try {
              const data = JSON.parse(dataStr);

              if (currentEventType === "complete") {
                onDone(data.result || data);
              } else if (currentEventType === "error") {
                onError(data.error_message || data.message || "Unknown error");
              } else {
                onProgress(currentEventType, data);
              }
            } catch (parseError) {
              // Malformed JSON - skip this event
              console.warn("Failed to parse SSE event data:", parseError);
            }

            currentEventType = null;
          } else if (trimmedLine === "") {
            // Empty line indicates end of event, reset event type
            currentEventType = null;
          }
        }
      }
    } catch (err: any) {
      if (err.name !== "AbortError") {
        if (err.name === "TypeError" && err.message.includes("fetch") && currentUrlIndex < candidateUrls.length - 1) {
          currentUrlIndex++;
          return tryStream(candidateUrls[currentUrlIndex]);
        }
        onError(err.message || "Stream error");
      }
    }
  };

  tryStream(candidateUrls[0]);

  return () => controller.abort();
}

/**
 * DO NOT CALL. Frontend must never call the generate-questions-stream API.
 * Use generateQuestions() or approve response data instead.
 *
 * Generate questions with validation and fixing using SSE streaming (promise-based wrapper).
 * This is a promise-based wrapper around generateQuestionsStream.
 *
 * @param thread_id - The unique thread identifier for the approved plan
 * @param auto_fix - Whether to automatically fix validation issues (default: true, ignored for SSE endpoint)
 * @returns Promise that resolves with the final result containing rendered_pages, validation, etc.
 */
export async function generateValidateFixQuestionsStream(
  thread_id: string,
  auto_fix: boolean = true,
): Promise<GenerateValidateFixResponse> {
  return new Promise((resolve, reject) => {
    let finalResult: any = null;
    let hasResolved = false;

    const cleanup = generateQuestionsStream(
      thread_id,
      (eventType, data) => {
        // Log progress events for debugging
        if (eventType !== "batch_complete") {
          console.log(`📊 SSE Progress [${eventType}]:`, data.message || data);
        }
      },
      (result) => {
        if (hasResolved) return;
        hasResolved = true;

        // Extract the result structure - the complete event contains result field
        finalResult = result;

        // Normalize the response to match GenerateValidateFixResponse format
        // The result from SSE complete event should already have the right structure
        if (result && typeof result === 'object') {
          // If result has rendered_pages, use it directly
          if (result.rendered_pages && Array.isArray(result.rendered_pages)) {
            const normalizedResponse: GenerateValidateFixResponse = {
              meta: result.meta,
              status: result.status || { code: "success", message: "Questions generated, validated, and fixed successfully" },
              thread_id: result.thread_id || thread_id,
              rendered_pages: result.rendered_pages,
              error: result.error || null,
              validation: result.validation || null,
              saved: result.saved !== undefined ? result.saved : true,
            };
            console.log("✅ SSE generate-questions-stream completed:", normalizedResponse);
            resolve(normalizedResponse);
          } else {
            // If result is the full response object, use it as-is
            const normalizedResponse: GenerateValidateFixResponse = {
              meta: result.meta,
              status: result.status || { code: "success", message: "Questions generated, validated, and fixed successfully" },
              thread_id: result.thread_id || thread_id,
              rendered_pages: result.rendered_pages || [],
              error: result.error || null,
              validation: result.validation || null,
              saved: result.saved !== undefined ? result.saved : true,
            };
            console.log("✅ SSE generate-questions-stream completed:", normalizedResponse);
            resolve(normalizedResponse);
          }
        } else {
          reject(new Error("Invalid result structure from SSE stream"));
        }
      },
      (error) => {
        if (hasResolved) return;
        hasResolved = true;
        console.error("❌ SSE generate-questions-stream error:", error);
        reject(new Error(error));
      }
    );

    // Store cleanup function in case we need to abort
    // The promise will resolve/reject, so cleanup happens automatically
  });
}

/**
 * Get saved rules for a survey/thread.
 * GET /api/agentic-survey/{thread_id}/rules
 * BE doc: response includes thread_id, rules.survey_rules (each rule may have status "valid"|"broken", broken_reasons),
 * is_stale, invalid_spec_ids, warnings, saved_at, survey_version, rules_survey_version, rules_source.
 *
 * @param thread_id - Survey/thread ID (e.g. 1772018383 or a UUID)
 * @returns GetRulesResponse or null if 404 (rules not found for this thread)
 */
export async function getSurveyRules(thread_id: string): Promise<{
  thread_id: string;
  rules: { survey_rules: Array<Record<string, unknown>> };
  critique_summary?: Record<string, unknown>;
  saved_at?: string;
  prompt?: string;
  survey_version?: number;
  rules_survey_version?: number;
  rules_source?: string;
  is_stale?: boolean;
  references_validated?: boolean;
  warnings?: string[];
  invalid_spec_ids?: string[];
} | null> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  // New contract: GET /api/rules/{thread_id}
  // Backward-compatible: GET /api/agentic-survey/{thread_id}/rules
  const pathNew = `/api/rules/${thread_id}`;
  const pathLegacy = `/api/agentic-survey/${thread_id}/rules`;
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, pathNew),
      joinUrl(baseUrl, `${pathNew}/`),
      joinUrl(altBaseUrl, pathNew),
      joinUrl(altBaseUrl, `${pathNew}/`),
      joinUrl(baseUrl, pathLegacy),
      joinUrl(baseUrl, `${pathLegacy}/`),
      joinUrl(altBaseUrl, pathLegacy),
      joinUrl(altBaseUrl, `${pathLegacy}/`),
    ]),
  );

  let lastStatus = 0;
  let lastText = "";

  for (const url of candidateUrls) {
    const res = await fetch(url, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    });
    lastStatus = res.status;
    lastText = await res.text();

    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      if (res.status === 404) continue;
      throw new Error(
        lastText ? (() => {
          try {
            const d = JSON.parse(lastText);
            return d?.detail ?? d?.message ?? lastText;
          } catch {
            return lastText;
          }
        })() : `Rules API error (${res.status})`
      );
    }

    try {
      const data = lastText ? JSON.parse(lastText) : null;
      if (!data) return null;

      // New endpoint shape may be:
      // - { thread_id, rules: { survey_rules: [...] }, ... }  (legacy / agentic-survey)
      // - { thread_id, survey_rules: [...] , ... }           (rules service)
      // - { thread_id, rules: [...] }                       (older variants)
      const rulesPayload =
        data.rules ??
        (Array.isArray(data.survey_rules) ? { survey_rules: data.survey_rules } : undefined) ??
        (Array.isArray(data.rules) ? { survey_rules: data.rules } : undefined);

      if (!rulesPayload || !Array.isArray(rulesPayload.survey_rules)) return null;
      return {
        thread_id: data.thread_id ?? thread_id,
        rules: rulesPayload,
        critique_summary: data.critique_summary,
        saved_at: data.saved_at,
        prompt: data.prompt,
        survey_version: data.survey_version,
        rules_survey_version: data.rules_survey_version,
        rules_source: data.rules_source,
        is_stale: data.is_stale,
        references_validated: data.references_validated,
        warnings: Array.isArray(data.warnings) ? data.warnings : undefined,
        invalid_spec_ids: Array.isArray(data.invalid_spec_ids) ? data.invalid_spec_ids : undefined,
      };
    } catch {
      throw new Error("Rules API returned invalid JSON.");
    }
  }

  if (lastStatus === 404) return null;
  throw new Error(`Rules API error (${lastStatus}). Tried: ${candidateUrls.join(", ")}`);
}

/**
 * Delete a (broken) rule.
 * Backend contract: DELETE /api/rules/{thread_id}/{rule_id}
 *
 * @returns { ok: true } on success.
 */
export async function deleteRule(thread_id: string, rule_id: string): Promise<{ ok: true }> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);

  const path = `/api/rules/${thread_id}/${rule_id}`;
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  let lastStatus = 0;
  let lastText = "";

  for (const url of candidateUrls) {
    const res = await fetch(url, { method: "DELETE" });
    lastStatus = res.status;
    lastText = await res.text();

    if (res.status === 404) continue;
    if (!res.ok) {
      throwIfCannotFinalize422(res.status, lastText);
      throw new Error(lastText || `Rules delete failed (${res.status})`);
    }
    return { ok: true };
  }

  if (lastStatus === 404) {
    throw new Error(
      `Rules delete failed (404). Endpoint not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }
  throw new Error(lastText || `Rules delete failed (${lastStatus})`);
}

/**
 * Generate survey rules by calling the POST generate rules endpoint.
 * Generates validation and conditional rules for the survey based on user prompt.
 *
 * This wrapper keeps the planner API contract isolated from UI components.
 *
 * @param thread_id - The unique thread identifier for the survey
 * @param options - Optional parameters for rule generation
 * @param options.user_prompt - Custom instructions for rule generation
 * @param options.expected_rules_count - Target number of rules (default: 8, min: 1, max: 50)
 * @returns Response containing generated rules and validation summary
 */
export async function generateSurveyRules(
  thread_id: string,
  options?: {
    user_prompt?: string;
    expected_rules_count?: number;
    mode?: "ai_generate" | "custom" | "none" | string;
  }
): Promise<{
  thread_id: string;
  rules: {
    survey_rules: Array<{
      meta_rule: {
        rule_id: string;
        rule_type: string;
        description_en: string;
        description_ar: string;
      };
      conditions: Array<{
        left_side: {
          type: string;
          question_id: string;
          data_type?: string;
        };
        operator: string;
        right_side?: {
          type: string;
          value: any;
          data_type?: string;
        };
      }>;
      actions: Array<{
        type: string;
        action_element: string;
        message_en?: string;
        message_ar?: string;
        sequence?: number;
        action_answer?: string;
      }>;
    }>;
  };
  critique_summary?: {
    initial_validation: {
      valid_count: number;
      invalid_count: number;
      errors_by_category?: Record<string, any>;
    };
    after_fixing: {
      valid_count: number;
      invalid_count: number;
    };
    final_rules_count: number;
  };
  survey_version?: string;
  rules_survey_version?: string;
  rules_source?: string;
  is_stale?: boolean;
  references_validated?: boolean;
  warnings?: string[];
  invalid_spec_ids?: string[];
}> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/agentic-survey/${thread_id}/rules/generate`;

  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  // Build request body - only include fields that are provided
  const requestBody: any = {};
  if (options?.user_prompt !== undefined) {
    // Include user_prompt even if it's an empty string - backend handles empty strings correctly
    requestBody.user_prompt = options.user_prompt;
    console.log("📤 Building request body with user_prompt:", {
      value: options.user_prompt,
      type: typeof options.user_prompt,
      length: typeof options.user_prompt === 'string' ? options.user_prompt.length : 'N/A'
    });
  } else {
    console.log("ℹ️ user_prompt is undefined, omitting from request body");
  }
  if (options?.expected_rules_count !== undefined) {
    requestBody.expected_rules_count = options.expected_rules_count;
  }
  if (options?.mode !== undefined) {
    requestBody.mode = options.mode;
  }
  
  console.log("📤 Final request body:", JSON.stringify(requestBody, null, 2));

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doPost(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Check if 404 response contains validation error details (backend sometimes returns 404 for validation errors)
      // If it does, handle it as a validation error instead of retrying URLs
      if (res.status === 404) {
        try {
          const errorData = text ? JSON.parse(text) : null;
          // Check if response contains validation error indicators
          if (errorData?.detail || errorData?.message || (Array.isArray(errorData?.detail) && errorData.detail.length > 0)) {
            console.log("🔍 404 response contains validation error, treating as validation error:", JSON.stringify(errorData, null, 2));
            // Handle as validation error - don't retry URLs
            // Fall through to validation error handling below
          } else {
            // True 404 - endpoint not found, try next URL
            continue;
          }
        } catch {
          // Can't parse response, assume it's a true 404 and try next URL
          continue;
        }
      }

      // Handle 422 (validation error) and 404 with validation error details
      if (res.status === 422 || res.status === 404) {
        // Parse the error response first
        let errorData: any = null;
        try {
          errorData = text ? JSON.parse(text) : null;
          console.log("🔍 422 Error Response:", JSON.stringify(errorData, null, 2));
        } catch (parseError) {
          // If parsing fails, use default error
          console.warn("⚠️ Failed to parse 422 error response:", text);
          throw new RulesGenerationValidationError("Couldn't generate valid rules. Try rephrasing your request.");
        }

        // First, try to handle as PromptValidationError (structured error with reason_code, message, suggested_prompt)
        // handlePromptValidationError will throw PromptValidationError if it matches the structure
        try {
          handlePromptValidationError(res.status, text);
          // If we get here, handlePromptValidationError didn't throw, so it's not a PromptValidationError
          console.log("ℹ️ 422 error is not a PromptValidationError, using fallback handling");
        } catch (promptError) {
          // If handlePromptValidationError threw, it's a PromptValidationError - re-throw it
          if (promptError instanceof PromptValidationError) {
            console.log("✅ Detected PromptValidationError:", {
              reasonCode: promptError.reasonCode,
              message: promptError.message,
              hasSuggestedPrompt: !!promptError.suggestedPrompt
            });
            throw promptError;
          }
          // If it's some other error from parsing, re-throw it
          throw promptError;
        }
        
        // If not a PromptValidationError, fall back to RulesGenerationValidationError
        // Extract error message from the parsed error data
        let errorMessage = "Couldn't generate valid rules. Try rephrasing your request.";
        if (errorData?.detail) {
          // Handle both string and object detail formats
          if (typeof errorData.detail === "string") {
            errorMessage = errorData.detail;
          } else if (typeof errorData.detail === "object") {
            // Try to extract a user-friendly message
            if (errorData.detail.message) {
              errorMessage = errorData.detail.message;
            } else {
              errorMessage = "Couldn't generate valid rules. Try rephrasing your request.";
            }
          }
        } else if (errorData?.message) {
          errorMessage = errorData.message;
        }
        console.log("ℹ️ Using RulesGenerationValidationError with message:", errorMessage);
        // Throw custom error that won't be logged as console error
        throw new RulesGenerationValidationError(errorMessage);
      }

      // For real server failures (500+), log as error
      if (res.status >= 500) {
        let errorMessage = `Rules generation API error (${res.status}). ${text || res.statusText}`;
        try {
          const errorData = text ? JSON.parse(text) : null;
          if (errorData?.detail) {
            if (typeof errorData.detail === "string") {
              errorMessage = errorData.detail;
            } else if (Array.isArray(errorData.detail)) {
              const errors = errorData.detail
                .map((err: any) => `${err.loc?.join(".")}: ${err.msg}`)
                .join("; ");
              errorMessage = `Validation error: ${errors}`;
            } else {
              errorMessage = JSON.stringify(errorData.detail);
            }
          } else if (errorData?.status?.message) {
            errorMessage = getText(errorData.status.message, "en");
          }
        } catch {
          // Use default error message
        }
        console.error("Rules generation API server error:", errorMessage);
        throw new Error(errorMessage);
      }

      // For other errors (400-499 except 422), handle normally
      let errorMessage = `Rules generation API error (${res.status}). ${text || res.statusText}`;
      try {
        const errorData = text ? JSON.parse(text) : null;
        if (errorData?.detail) {
          if (typeof errorData.detail === "string") {
            errorMessage = errorData.detail;
          } else if (Array.isArray(errorData.detail)) {
            const errors = errorData.detail
              .map((err: any) => `${err.loc?.join(".")}: ${err.msg}`)
              .join("; ");
            errorMessage = `Validation error: ${errors}`;
          } else {
            errorMessage = JSON.stringify(errorData.detail);
          }
        } else if (errorData?.status?.message) {
          errorMessage = errorData.status.message;
        }
      } catch {
        // Use default error message
      }
      throw new Error(errorMessage);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Rules generation API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, check if it was a validation error
  if (lastStatus === 404) {
    // Check if the last response was actually a validation error
    try {
      const errorData = lastText ? JSON.parse(lastText) : null;
      if (errorData?.detail || errorData?.message) {
        // It was a validation error, not a true 404 - this should have been handled above
        // But if we get here, re-throw with a more helpful message
        let errorMessage = "Validation error: Couldn't generate valid rules. Try rephrasing your request.";
        if (typeof errorData.detail === "string") {
          errorMessage = errorData.detail;
        } else if (Array.isArray(errorData.detail)) {
          const errors = errorData.detail
            .map((err: any) => `${err.loc?.join(".")}: ${err.msg}`)
            .join("; ");
          errorMessage = `Validation error: ${errors}`;
        } else if (errorData.detail?.message) {
          errorMessage = errorData.detail.message;
        } else if (errorData.message) {
          errorMessage = errorData.message;
        }
        throw new RulesGenerationValidationError(errorMessage);
      }
    } catch (parseError) {
      // If parsing fails or it's not a validation error, it's a true 404
    }

    // True 404 - endpoint not found
    throw new Error(
      `Rules generation API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full rules generation API response:", JSON.stringify(finalJson, null, 2));

  // Validate response structure
  if (!finalJson || typeof finalJson !== "object") {
    throw new Error("Rules generation API returned invalid response");
  }

  const response = finalJson as any;

  // Helper function to extract metadata from multiple possible locations
  const extractMetadata = (response: any, survey?: any, data?: any) => {
    const metadata: {
      survey_version?: string;
      rules_survey_version?: string;
      rules_source?: string;
      is_stale?: boolean;
      references_validated?: boolean;
      warnings?: string[];
      invalid_spec_ids?: string[];
    } = {};

    // Check multiple locations: survey.meta, data.meta, top-level meta, top-level fields
    const metaSources = [
      survey?.meta,
      data?.meta,
      response.meta,
      response,
      survey,
      data,
    ].filter(Boolean);

    for (const source of metaSources) {
      if (!source) continue;
      if (source.survey_version !== undefined && metadata.survey_version === undefined) {
        metadata.survey_version = source.survey_version;
      }
      if (source.rules_survey_version !== undefined && metadata.rules_survey_version === undefined) {
        metadata.rules_survey_version = source.rules_survey_version;
      }
      if (source.rules_source !== undefined && metadata.rules_source === undefined) {
        metadata.rules_source = source.rules_source;
      }
      if (source.is_stale !== undefined && metadata.is_stale === undefined) {
        metadata.is_stale = source.is_stale;
      }
      if (source.references_validated !== undefined && metadata.references_validated === undefined) {
        metadata.references_validated = source.references_validated;
      }
      if (source.warnings !== undefined && metadata.warnings === undefined) {
        metadata.warnings = Array.isArray(source.warnings) ? source.warnings : [];
      }
      if (source.invalid_spec_ids !== undefined && metadata.invalid_spec_ids === undefined) {
        metadata.invalid_spec_ids = Array.isArray(source.invalid_spec_ids) ? source.invalid_spec_ids : [];
      }
    }

    return metadata;
  };

  // Check for new structure: { timestamp: "...", survey: { id, rules: [...], meta: {...} } }
  if (response.survey && response.survey.rules && Array.isArray(response.survey.rules)) {
    console.log("✅ Detected new survey structure format in rules response");
    const survey = response.survey;
    const threadId = survey.id || survey.meta?.thread_id || thread_id;
    const rulesArray = survey.rules;

    // Convert new rule format to expected format
    const convertedRules = rulesArray.map((rule: any) => {
      // Extract rule type from actions in the "then" array
      const ruleType = rule.if?.then?.[0]?.type || 'unknown';
      
      // Convert conditions from "when" array to expected format
      const conditions = (rule.if?.when || []).map((cond: any) => {
        const operator = (cond.operator || '').trim();
        // Unary operators don't need a right_side (even if backend includes empty rightOperand)
        const operatorLower = operator.toLowerCase();
        const isUnaryOperator = ['is_null', 'is_not_null', 'is_empty', 'is_not_empty'].includes(operatorLower);

        const condition: any = {
          left_side: {
            type: cond.leftOperand?.type || 'question',
            question_id: cond.leftOperand?.value || '',
            data_type: cond.leftOperand?.data_type,
          },
          operator: operator, // Keep original case for display
        };

        // Only include right_side for binary operators
        // For unary operators, NEVER include right_side (even if backend includes rightOperand with empty value)
        if (isUnaryOperator) {
          // Explicitly do NOT include right_side for unary operators
          // This matches the backend display format which shows "p2_q5 Is Null" without a value
          // Ensure right_side is not set at all
          if ('right_side' in condition) {
            delete condition.right_side;
          }
        } else if (cond.rightOperand) {
          // Only include if rightOperand has a meaningful value
          const rightValue = cond.rightOperand?.value;
          if (rightValue !== undefined && rightValue !== null && rightValue !== '') {
            condition.right_side = {
              type: cond.rightOperand?.type || 'value',
              value: rightValue,
              data_type: cond.rightOperand?.data_type,
            };
          }
        }

        return condition;
      });

      // Convert actions from "then" array to expected format
      const actions = (rule.if?.then || []).map((action: any) => {
        // Handle target IDs - if it's an array, join them; otherwise use the single value
        let actionElement = '';
        if (action.target?.ids && Array.isArray(action.target.ids)) {
          actionElement = action.target.ids.join(', ');
        } else if (action.target?.ids) {
          actionElement = action.target.ids;
        } else if (action.target?.type) {
          actionElement = action.target.type;
        }

        return {
          type: action.type || '',
          action_element: actionElement,
          message_en: action.message?.en,
          message_ar: action.message?.ar,
          sequence: action.sequence,
          action_answer: action.action_answer,
        };
      });

      // Handle descriptions for both bilingual and single-language surveys
      // Backend may return description as object with en/ar keys or as a string
      let descriptionEn = '';
      let descriptionAr = '';

      if (rule.description) {
        if (typeof rule.description === 'string') {
          // Single-language survey: use the string for both
          descriptionEn = rule.description;
          descriptionAr = '';
        } else if (typeof rule.description === 'object') {
          // Bilingual survey: extract en and ar
          descriptionEn = rule.description.en || '';
          descriptionAr = rule.description.ar || '';
        }
      }

      return {
        meta_rule: {
          rule_id: rule.id || '',
          rule_type: ruleType,
          description_en: descriptionEn,
          description_ar: descriptionAr,
        },
        conditions: conditions,
        actions: actions,
      };
    });

    // Extract metadata from multiple possible locations
    const metadata = extractMetadata(response, survey, undefined);

    // Return normalized response in expected format
    const normalizedResponse = {
      thread_id: threadId,
      rules: {
        survey_rules: convertedRules,
      },
      critique_summary: undefined, // New structure doesn't include critique_summary
      ...metadata,
    };

    console.log("✅ Normalized rules generation response (new structure):", {
      thread_id: normalizedResponse.thread_id,
      rulesCount: normalizedResponse.rules.survey_rules.length,
      sampleRule: normalizedResponse.rules.survey_rules[0],
      metadata,
    });
    return normalizedResponse;
  }

  // Legacy structure handling (for backward compatibility)
  const data = response.data || response;

  // Validate required fields
  if (!data.thread_id && !response.thread_id) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  if (!data.rules && !response.rules) {
    console.error("❌ Could not find rules in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain rules");
  }

  // Extract metadata from multiple possible locations
  const metadata = extractMetadata(response, undefined, data);

  // Return normalized response
  const normalizedResponse = {
    thread_id: data.thread_id || response.thread_id || thread_id,
    rules: data.rules || response.rules,
    critique_summary: data.critique_summary || response.critique_summary,
    ...metadata,
  };

  console.log("✅ Normalized rules generation response (legacy structure):", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/** Options for the agentic update flow. Matches BE: update_instructions, confirm_deletion, confirm_destructive, meta, version. */
export type UpdateSurveyPlanOptions = {
  /** Set to true only after user confirms "delete anyway" when deletion protection blocked the update. */
  confirm_deletion?: boolean;
  /** Set to true after user confirms a destructive question-type change on a published survey. */
  confirm_destructive?: boolean;
  /** Which BE flow to run. Backend supports flow=incremental|agentic. */
  flow?: "incremental" | "agentic";
  /** Optional request metadata (e.g. run_id, trace_id) per BE doc. */
  meta?: Record<string, unknown>;
  /** Version to update. When user is editing a specific version, send this. Omitted = backend uses latest. */
  version?: number;
  /** Confirmed preferences explicitly selected for this update request only. */
  selected_memory_ids?: string[];
};

export type PendingDestructiveOperation = {
  operation?: string;
  target_spec_id?: string;
  question_position?: number | null;
  question_label?: string;
  from_type?: string;
  to_type?: string;
  removed_fields?: string[];
  affected_rules?: Array<Record<string, unknown> | string>;
};

export const CONFIRMATION_TYPE_DESTRUCTIVE_TRANSFORMATION = "destructive_question_transformation";

/**
 * Update a survey plan by calling the POST update endpoint.
 * Uses agentic flow (?flow=agentic) for the new LangGraph flow.
 * Contract: BE doc — POST .../update?flow=agentic,
 * body: update_instructions, confirm_deletion, optional meta.
 * Success: survey / rendered_pages as before.
 * Blocked deletion (referenced by rules): backend may return HTTP 409 with minimal JSON
 * (requires_confirmation, deletion_protection, message) — no survey/rules_validation; FE normalizes to blocked + requires_confirmation.
 * Legacy: HTTP 200 with blocked + requires_confirmation + deletion_protection is still supported.
 * flow=incremental remains the default when flow is omitted on the backend.
 *
 * @param thread_id - The unique thread identifier for the plan to update
 * @param update_instructions - Natural language instructions describing what to change
 * @param options - Optional: confirm_deletion when user confirmed deletion; meta for request metadata
 * @returns Full update response, or deletion-protection payload (blocked, requires_confirmation, deletion_protection, message) when user must confirm
 */
export async function updateSurveyPlan(
  thread_id: string,
  update_instructions: string,
  options?: UpdateSurveyPlanOptions,
): Promise<{
  meta?: any;
  status?: { code: string; message: string };
  thread_id?: string;
  rendered_pages?: RenderedPage[];
  error?: string | null;
  validation?: any;
  saved?: boolean;
  order_changed?: boolean;
  order_change_message?: string | null;
  rules_validation?: {
    valid_rules: Array<Record<string, unknown>>;
    broken_rules: Array<Record<string, unknown>>;
    broken_reasons: Record<string, string[]>;
    all_valid: boolean;
  };
  deletion_protection?: {
    message: string;
    affected_rules: Array<Record<string, unknown>>;
    affected_spec_ids?: string[];
    deletion_skipped?: boolean;
  };
  blocked?: boolean;
  requires_confirmation?: boolean;
  confirmation_type?: string;
  confirmation_field?: string;
  pending_operation?: PendingDestructiveOperation | null;
  message?: string;
  warning?: string;
  timestamp?: string;
}> {
  const baseUrlRaw =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;
  const baseUrl = stripTrailingAnomaly(baseUrlRaw);
  const confirm_deletion = options?.confirm_deletion ?? false;
  const confirm_destructive = options?.confirm_destructive ?? false;
  const meta = options?.meta;
  const version = options?.version;
  const selected_memory_ids = options?.selected_memory_ids ?? [];

  // IMPORTANT (per FE requirement): call exactly ONE endpoint only.
  // Do NOT try /api/survey-plan or /anomaly/* fallbacks here.
  const pathBase = `/api/upsert-survey/survey-plan/${thread_id}/update`;
  const queryParts = [`flow=agentic`];
  if (version !== undefined) queryParts.push(`version=${encodeURIComponent(String(version))}`);
  const pathWithQuery = `${pathBase}?${queryParts.join("&")}`;
  const url = joinUrl(baseUrl, pathWithQuery);

  const body: {
    update_instructions: string;
    confirm_deletion: boolean;
    confirm_destructive: boolean;
    meta?: Record<string, unknown>;
    selected_memory_ids?: string[];
  } = {
    update_instructions,
    confirm_deletion,
    confirm_destructive,
  };
  if (meta != null && typeof meta === "object") {
    body.meta = meta;
  }
  if (selected_memory_ids.length > 0) {
    body.selected_memory_ids = Array.from(new Set(selected_memory_ids)).slice(0, 6);
  }

  const doPost = async (url: string) => {
    const res = await fetch(url, {
      method: "POST",
      headers: plannerRequestHeaders({ "Content-Type": "application/json" }),
      credentials: "include",
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { res, text };
  };

  let finalJson: unknown = null;

  const { res, text } = await doPost(url);

  if (!res.ok) {
    // Blocked delete in update flow: HTTP 409 + minimal body (new contract). Resolve like success path
    // so BuilderPage can open the deletion confirmation dialog instead of treating this as a hard error.
    if (res.status === 409) {
      const blockedDeletion = normalizeUpdatePlanDeletionConflict409Response(text, thread_id);
      if (blockedDeletion) {
        return blockedDeletion;
      }
    }

    throwIfCannotFinalize422(res.status, text);
    let errorMessage = `Planner API error (${res.status}). ${text || res.statusText}`;
    try {
      const errorData = text ? JSON.parse(text) : null;
      if (typeof errorData?.detail === "string") {
        errorMessage = errorData.detail;
      } else if (errorData?.detail?.message) {
        errorMessage = errorData.detail.message;
      } else if (errorData?.status?.message) {
        errorMessage = errorData.status.message;
      }
    } catch {
      // use default
    }
    throw new Error(errorMessage);
  }

  try {
    finalJson = text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Planner API returned a non-JSON response.");
  }

  console.log("🔍 Full planner API update response:", JSON.stringify(finalJson, null, 2));

  if (!finalJson || typeof finalJson !== "object") {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;

  // 200 with warning: backend could not interpret instruction, no changes applied
  if (response.warning && response.blocked === false && response.requires_confirmation === false) {
    console.log("⚠️ Update warning: no changes were applied", response.warning);
    let renderedPages: RenderedPage[] = [];
    if (response.survey) {
      const surveyData = response.survey;
      renderedPages = convertSurveyToRenderedPages(surveyData);
    }
    return {
      warning: response.warning,
      blocked: false,
      requires_confirmation: false,
      rendered_pages: renderedPages,
      thread_id: thread_id,
      order_changed: response.order_changed === true,
      order_change_message: response.order_change_message ?? null,
      deletion_protection: response.deletion_protection ?? null,
      rules_validation: normalizeRulesValidation(response.rules_validation),
      timestamp: response.timestamp,
    };
  }

  // 200 blocked + requires confirmation: delete protection OR destructive question-type change
  if (response.blocked === true && response.requires_confirmation === true) {
    const isDestructiveTransform =
      response.confirmation_type === CONFIRMATION_TYPE_DESTRUCTIVE_TRANSFORMATION;
    console.log(
      isDestructiveTransform
        ? "⚠️ Update blocked: destructive question-type change, requires confirm_destructive"
        : "⚠️ Update blocked: deletion protection, requires confirm_deletion",
    );
    let renderedPages: RenderedPage[] = [];
    if (response.survey) {
      renderedPages = convertSurveyToRenderedPages(response.survey);
    }
    return {
      blocked: true,
      requires_confirmation: true,
      confirmation_type: response.confirmation_type ?? undefined,
      confirmation_field: response.confirmation_field ?? undefined,
      pending_operation: response.pending_operation ?? null,
      deletion_protection: response.deletion_protection ?? null,
      message:
        response.message ??
        (isDestructiveTransform
          ? "Changing this question type will remove incompatible fields. Confirmation is required to continue."
          : "Deleting these questions will break rules. Confirm to proceed."),
      rendered_pages: renderedPages.length > 0 ? renderedPages : undefined,
      order_changed: response.order_changed === true,
      order_change_message: response.order_change_message ?? null,
      rules_validation: normalizeRulesValidation(response.rules_validation),
      thread_id: thread_id,
    };
  }

  // Full success: response includes survey or rendered_pages
  if (response.survey) {
    console.log("✅ Detected new survey structure format in update response");
    const survey = response.survey;
    const threadId = survey.id || survey.meta?.thread_id || thread_id;
    
    // Convert survey structure to rendered_pages format (same as approve)
    const renderedPages = convertSurveyToRenderedPages(survey);
    
    // Verify rendered pages have options
    const totalQuestions = renderedPages.reduce((sum, page) => sum + (page.questions?.length || 0), 0);
    const questionsWithOptions = renderedPages.flatMap(page => 
      (page.questions || []).filter(q => q.options && Array.isArray(q.options) && q.options.length > 0)
    );
    console.log("📊 Update rendered pages summary:", {
      totalPages: renderedPages.length,
      totalQuestions: totalQuestions,
      questionsWithOptions: questionsWithOptions.length,
    });

    // Extract meta - can be at root level, nested in survey.meta, or both
    const rootMeta = response.meta || (response.timestamp ? { timestamp: response.timestamp } : undefined);
    const surveyMeta = survey.meta;
    const mergedMeta = surveyMeta 
      ? { ...surveyMeta, ...(rootMeta || {}) }
      : rootMeta;

    const normalizedResponse = {
      meta: mergedMeta,
      status: response.status || { code: "success", message: "Survey updated successfully" },
      thread_id: threadId,
      rendered_pages: renderedPages,
      error: null,
      validation: undefined,
      saved: undefined,
      order_changed: response.order_changed === true,
      order_change_message: response.order_change_message ?? null,
      rules_validation: normalizeRulesValidation(response.rules_validation),
      deletion_protection: response.deletion_protection ?? null,
      blocked: false,
      requires_confirmation: false,
    };

    console.log("✅ Normalized update response (new structure):", {
      pagesCount: normalizedResponse.rendered_pages.length,
      firstPageQuestionsCount: normalizedResponse.rendered_pages[0]?.questions?.length || 0,
      firstQuestionHasOptions: !!normalizedResponse.rendered_pages[0]?.questions?.[0]?.options,
      firstQuestionOptionsCount: normalizedResponse.rendered_pages[0]?.questions?.[0]?.options?.length || 0,
      order_changed: normalizedResponse.order_changed,
    });
    return normalizedResponse;
  }

  // Legacy structure handling (for backward compatibility)
  const data = response.data || response;
  const threadId = data.thread_id || response.thread_id || thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  const renderedPages = data.rendered_pages || response.rendered_pages;
  if (!renderedPages || !Array.isArray(renderedPages)) {
    console.error("❌ Could not find rendered_pages in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain rendered_pages");
  }

  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Survey updated successfully" },
    thread_id: threadId,
    rendered_pages: renderedPages,
    error: data.error || response.error || null,
    validation: data.validation || response.validation,
    saved: data.saved !== undefined ? data.saved : response.saved,
    order_changed: response.order_changed === true,
    order_change_message: response.order_change_message ?? null,
    rules_validation: normalizeRulesValidation(response.rules_validation),
    deletion_protection: response.deletion_protection ?? null,
    blocked: response.blocked === true,
    requires_confirmation: response.requires_confirmation === true,
  };

  console.log("✅ Normalized update response (legacy structure):", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

/**
 * Delete a question from a survey plan by calling the DELETE endpoint.
 * After deletion, remaining questions are automatically renumbered.
 * When user is editing a specific version, send version to load that version, delete, and save as new version.
 *
 * If the question is used in rules, the API returns 200 with blocked: true and requires_confirmation: true.
 * In that case, resend the request with confirm_deletion: true to proceed.
 *
 * @param thread_id - The unique thread identifier for the survey plan
 * @param spec_id - The spec_id of the question to delete (format: p{page}_q{question})
 * @param confirm_deletion - Set to true to confirm deletion when previously blocked by rules
 * @param version - Version to delete from. When user is editing a specific version, send this. Omitted = backend uses latest.
 * @returns Response containing updated rendered pages with remaining questions, or blocked response with deletion_protection
 */
export async function deleteQuestion(
  thread_id: string,
  spec_id: string,
  confirm_deletion?: boolean,
  version?: number,
): Promise<{
  meta?: any;
  status: { code: string; message: string };
  thread_id: string;
  rendered_pages: RenderedPage[];
  blocked?: boolean;
  requires_confirmation?: boolean;
  deletion_protection?: {
    message: string;
    affected_rules: Array<Record<string, unknown>>;
    affected_spec_ids?: string[];
  };
  message?: string;
}> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const pathBase = `/api/upsert-survey/survey-plan/${thread_id}/question/${spec_id}`;
  const queryParts: string[] = [];
  if (confirm_deletion === true) queryParts.push("confirm_deletion=true");
  if (version !== undefined) queryParts.push(`version=${version}`);
  const queryParam = queryParts.length > 0 ? `?${queryParts.join("&")}` : "";
  const path = `${pathBase}${queryParam}`;
  
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${pathBase}${queryParam}`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${pathBase}${queryParam}`),
    ]),
  );

  const doDelete = async (url: string) => {
    const res = await fetch(url, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doDelete(url);
    lastStatus = res.status;
    lastText = text;

    // Handle deletion protection with 409 Conflict.
    // Backend may return `detail` as a JSON object OR as a string like:
    // "409: {'blocked': True, 'deletion_protection': {...}}"
    // Always normalize to { blocked, requires_confirmation, deletion_protection } so the mutation
    // resolves (not throws) and BuilderPage can open the confirmation dialog.
    if (res.status === 409) {
      return normalizeDeletionConflict409Response(text, thread_id, spec_id);
    }

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      
      // Try to parse error response
      let errorMessage = `Planner API error (${res.status}). ${text || res.statusText}`;
      try {
        const errorData = text ? JSON.parse(text) : null;
        if (errorData?.detail) {
          errorMessage = errorData.detail;
        } else if (errorData?.status?.message) {
          errorMessage = errorData.status.message;
        }
      } catch {
        // Use default error message
      }
      throw new Error(errorMessage);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API delete question response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Handle deletion protection: backend returns 200 with blocked: true when question is used in rules
  if (response.blocked === true && response.requires_confirmation === true) {
    console.log("⚠️ Delete blocked: question is used in rules, requires user confirmation");
    let renderedPages: RenderedPage[] = [];
    if (response.survey) {
      renderedPages = convertSurveyToRenderedPages(response.survey);
    }
    return {
      blocked: true,
      requires_confirmation: true,
      deletion_protection: response.deletion_protection,
      message: response.message ?? "This question is referenced by rules. To delete it, confirm and resend with confirm_deletion: true.",
      thread_id: thread_id,
      status: { code: "blocked", message: response.message ?? "Deletion blocked by rules" },
      rendered_pages: renderedPages,
    };
  }

  // Extract data from either data object or root level
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id || thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract rendered_pages (optional - some APIs may not return it)
  const renderedPages = data.rendered_pages || response.rendered_pages;

  // If response has survey structure, convert it
  let finalRenderedPages = renderedPages;
  if (!finalRenderedPages && response.survey) {
    finalRenderedPages = convertSurveyToRenderedPages(response.survey);
  }

  // Return normalized response (rendered_pages is optional since we fetch from /latest anyway)
  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Question deleted successfully" },
    thread_id: threadId,
    rendered_pages: finalRenderedPages || [], // Return empty array if not present
  };

  if (!finalRenderedPages || !Array.isArray(finalRenderedPages)) {
    console.log("ℹ️ Delete API response does not contain rendered_pages - will fetch from /latest endpoint");
  } else {
    console.log("✅ Normalized delete question response:", JSON.stringify(normalizedResponse, null, 2));
  }

  return normalizedResponse;
}

/**
 * Delete a page from a survey plan by calling the DELETE endpoint.
 * After deletion, remaining pages are automatically renumbered.
 *
 * Uses page id (UUID) from the API response, not page number or index.
 *
 * @param thread_id - The unique thread identifier for the survey plan
 * @param page_id - The page id (UUID) from rendered_pages/survey.pages, e.g. "550e8400-e29b-41d4-a716-446655440000"
 * @returns Response containing updated rendered pages with remaining pages
 */
export async function deletePage(
  thread_id: string,
  page_id: string,
): Promise<{
  meta?: any;
  status: { code: string; message: string };
  thread_id: string;
  rendered_pages: RenderedPage[];
}> {
  const baseUrl =
    (import.meta as any).env?.VITE_PLANNER_API_BASE_URL ?? DEFAULT_PLANNER_API_BASE_URL;

  // Try multiple URL variants to handle different deployment configurations
  const altBaseUrl = toggleAnomalyPrefix(baseUrl);
  const path = `/api/upsert-survey/survey-plan/${thread_id}/page/${page_id}`;
  
  const candidateUrls = Array.from(
    new Set([
      joinUrl(baseUrl, path),
      joinUrl(baseUrl, `${path}/`),
      joinUrl(altBaseUrl, path),
      joinUrl(altBaseUrl, `${path}/`),
    ]),
  );

  const doDelete = async (url: string) => {
    const res = await fetch(url, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
    });
    const text = await res.text();
    return { res, text };
  };

  let lastStatus = 0;
  let lastText = "";
  let finalJson: unknown = null;

  // Try each candidate URL until one succeeds
  for (const url of candidateUrls) {
    const { res, text } = await doDelete(url);
    lastStatus = res.status;
    lastText = text;

    if (!res.ok) {
      // Only retry on 404 (wrong URL). For other errors, fail fast.
      if (res.status === 404) continue;
      
      // Try to parse error response
      let errorMessage = `Planner API error (${res.status}). ${text || res.statusText}`;
      try {
        const errorData = text ? JSON.parse(text) : null;
        if (errorData?.detail) {
          errorMessage = errorData.detail;
        } else if (errorData?.status?.message) {
          errorMessage = errorData.status.message;
        }
      } catch {
        // Use default error message
      }
      throw new Error(errorMessage);
    }

    try {
      finalJson = text ? JSON.parse(text) : null;
    } catch {
      throw new Error("Planner API returned a non-JSON response.");
    }

    // Success: stop trying other URLs.
    break;
  }

  // If we exhausted candidates without success, show what we tried.
  if (lastStatus === 404) {
    throw new Error(
      `Planner API error (404). The endpoint was not found. Tried: ${candidateUrls.join(", ")}`,
    );
  }

  // Log the full response for debugging
  console.log("🔍 Full planner API delete page response:", JSON.stringify(finalJson, null, 2));

  // Extract data from various possible response structures
  if (!finalJson || typeof finalJson !== 'object') {
    throw new Error("Planner API returned invalid response");
  }

  const response = finalJson as any;
  
  // Extract data from either data object or root level
  const data = response.data || response;
  
  // Extract thread_id
  const threadId = data.thread_id || response.thread_id || thread_id;
  if (!threadId) {
    console.error("❌ Could not find thread_id in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain thread_id");
  }

  // Extract rendered_pages
  const renderedPages = data.rendered_pages || response.rendered_pages;
  if (!renderedPages || !Array.isArray(renderedPages)) {
    console.error("❌ Could not find rendered_pages in response:", JSON.stringify(finalJson, null, 2));
    throw new Error("Response does not contain rendered_pages");
  }

  // Return normalized response
  const normalizedResponse = {
    meta: response.meta,
    status: response.status || { code: "success", message: "Page deleted successfully" },
    thread_id: threadId,
    rendered_pages: renderedPages,
  };

  console.log("✅ Normalized delete page response:", JSON.stringify(normalizedResponse, null, 2));
  return normalizedResponse;
}

