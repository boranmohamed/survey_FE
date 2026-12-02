import { z } from 'zod';
import { insertSurveySchema, surveys, generateSurveySchema, generationMemoryDecisionSchema } from './schema';

// ============================================
// SHARED ERROR SCHEMAS
// ============================================
export const errorSchemas = {
  validation: z.object({
    message: z.string(),
    field: z.string().optional(),
  }),
  notFound: z.object({
    message: z.string(),
  }),
  internal: z.object({
    message: z.string(),
  }),
};

// ============================================
// PLANNER API TYPES (must be defined before api object)
// ============================================

/**
 * Survey tone enum for plan metadata
 */
export enum SurveyTone {
  CONVERSATIONAL = "conversational",
  PROFESSIONAL = "professional",
  ACADEMIC = "academic",
  FRIENDLY = "friendly",
  EMPATHETIC = "empathetic"
}

/**
 * Planner API types matching the backend SurveyPlanResponseDTO structure.
 * These types represent the full response from the planner API including
 * metadata, approval status, and the complete plan structure.
 */

// Bilingual text schema - supports both string (backward compatible) and bilingual object
// When language is "en", fields are strings. When "ar" or "both", fields are bilingual objects.
// Both 'en' and 'ar' are optional, but at least one must be present
export const bilingualTextSchema = z.union([
  z.string(),
  z.object({
    en: z.string().optional(),
    ar: z.string().optional(),
  }).refine(
    (obj) => obj.en !== undefined || obj.ar !== undefined,
    { message: "Title object must have at least 'en' or 'ar'" }
  ),
]);

// Question specification from planner API
export const planQuestionSpecSchema = z.object({
  spec_id: z.string(),
  question_type: z.string(),
  language: z.string().optional(),
  intent: bilingualTextSchema.optional(),
  required: z.boolean().optional(),
  options_hint: z.array(z.string()).default([]),
  source_question: z.object({
    sheet: z.string().optional(),
    rows: z.array(z.number()).optional(),
  }).passthrough().nullable().optional(),
  entity_level: z.string().optional(),
  universe: z.record(z.unknown()).nullable().optional(),
});

/** Per-module approval entry for staged (review_stages) plans — server-owned. */
export const moduleApprovalEntrySchema = z.object({
  status: z.enum(["pending", "approved", "invalidated"]),
  version: z.number().optional(),
  content_fingerprint: z.string().nullable().optional(),
  approved_at: z.string().optional(),
  invalidated_at: z.string().optional(),
  invalidation_reason: z.string().optional(),
  previous_fingerprint: z.string().nullable().optional(),
});

export const generationStageSchema = z.enum([
  "structure",
  "structure_approved",
  "detail",
  "detail_approved",
  "rules_design",
  "design_complete",
]);

// Section brief schema - new format for page-level planning guidance
// Used when planner provides high-level guidance instead of detailed question specs
export const sectionBriefSchema = z.object({
  question_count: z.number().optional(), // Expected number of questions for this section
  summary: bilingualTextSchema.optional(), // Brief summary of what this section should cover (can be bilingual)
  topics: z.array(bilingualTextSchema).optional(), // Topics to cover in this section (can be bilingual)
  audience: bilingualTextSchema.optional(), // Who the section's collection applies to, only when supplied by the plan
  guidance: z.array(bilingualTextSchema).optional(), // Guidance for question generation (can be bilingual)
  must_include: z.array(bilingualTextSchema).optional(), // Topics/questions that must be included (can be bilingual)
  avoid: z.array(bilingualTextSchema).optional(), // Topics/questions to avoid (can be bilingual)
});

// Page structure from planner API
// Supports both formats: question_specs (detailed) and section_brief (high-level guidance)
export const planPageSchema = z.object({
  id: z.string().optional(),
  name: bilingualTextSchema.optional(), // Page name (can be bilingual)
  title: bilingualTextSchema.optional(), // Backend census plans often use title
  entity_level: z.string().optional(), // Module id for staged review (e.g. building)
  legacy_specs_inferred: z.boolean().optional(),
  question_specs: z.array(planQuestionSpecSchema).optional(), // Detailed question specifications (legacy format)
  section_brief: sectionBriefSchema.optional(), // High-level section guidance (new format)
  question_types_used: bilingualTextSchema.optional(),
});

// Plan rationale schema - explains the planning decisions
// The summary field provides a brief explanation of the overall plan approach
// Note: summary is optional to handle cases where older plans may not have it
export const planRationaleSchema = z.object({
  summary: bilingualTextSchema.optional(), // Brief explanation of overall plan approach (can be bilingual)
  rationale: bilingualTextSchema.optional(), // Alternative field name - backend may use rationale instead of summary
  page_and_count_reasoning: z.array(bilingualTextSchema).optional(), // Reasoning for page count decisions (can be bilingual)
  question_style_guidance: z.array(bilingualTextSchema).optional(), // Guidance for question style (can be bilingual)
  assumptions: z.array(bilingualTextSchema).optional(), // Assumptions made during planning (can be bilingual)
  contextual_insights: z.object({
    title: bilingualTextSchema.optional(), // Contextual insights about the survey title (can be bilingual)
    type: bilingualTextSchema.optional(), // Contextual insights about the survey type (can be bilingual)
    language: bilingualTextSchema.optional(), // Contextual insights about the survey language (can be bilingual)
  }).optional(), // Additional contextual insights about the survey
  question_type_reasoning: z.array(z.any()).optional(), // Reasoning for question type choices - can be string or { question_type: string; why: string }
});

const workloadCount = z.number().int().nonnegative().safe();
export const preparationWorkloadSchema = z.object({
  sections: workloadCount,
  planned_fields: workloadCount,
  requirements: workloadCount,
  indicators: workloadCount.optional().default(0),
  review_findings: workloadCount.optional().default(0),
  entity_levels: workloadCount,
  cross_entity_links: workloadCount,
  planned_rules: workloadCount,
  option_fields: workloadCount,
  option_entries: workloadCount,
  ai_drafts: workloadCount,
  workbook_fields: workloadCount,
  document_fields: workloadCount,
  template_fields: workloadCount,
  placeholders: workloadCount,
  unattributed_fields: workloadCount,
  workbook_translation: z.boolean(),
  attachment_used: z.boolean(),
});

const preparationRange = z.object({ low: workloadCount.min(1), high: workloadCount.min(1) })
  .refine(({ low, high }) => high >= low);
export const preparationEffortSchema = z.object({
  source: z.string().trim().min(1),
  basis: z.enum(["cohort", "tasks"]),
  traditional: preparationRange,
  assisted: preparationRange,
});
export const preparationActivitySchema = z.object({
  session_id: z.string().uuid(),
  review_ms: workloadCount,
  editing_ms: workloadCount,
  approval_ms: workloadCount,
});
export type PreparationActivity = z.infer<typeof preparationActivitySchema>;

export const fieldworkLevels = ["building", "dwelling", "household", "person", "interview"] as const;
const fieldworkLevel = z.enum(fieldworkLevels);
const effort = z.object({ low: workloadCount, high: workloadCount });
const fieldworkReference = z.object({ id: z.string(), label: bilingualTextSchema });
const operatingInput = z.object({
  value: z.number().positive(),
  source: z.enum(["request", "organization"]),
});
export const fieldworkProfileSchema = z.object({
  id: z.string(),
  label: bilingualTextSchema,
  unit: z.enum(["interview", "dwelling"]).optional(),
  seconds: z.record(fieldworkLevel, effort),
  skipped: z.array(z.string()),
  unresolved: z.array(z.string()),
});
export const fieldworkTimingSchema = z.object({
  model: z.literal("fieldwork-v1"),
  plan_version: z.number().int(),
  complete: z.boolean(),
  levels: z.array(fieldworkLevel),
  repeated_people: z.boolean(),
  conditional_runtime: z.boolean(),
  has_original_prompt: z.boolean().optional(),
  profiles: z.array(fieldworkProfileSchema),
  requirements: z.object({
    interviews: operatingInput.optional(),
    researchers: operatingInput.optional(),
    daily_hours: operatingInput.optional(),
    working_days: operatingInput.optional(),
    household_size: operatingInput.optional(),
  }),
  opportunities: z.record(z.array(fieldworkReference)),
  complexity: z.record(z.array(fieldworkReference)),
});
export type FieldworkTiming = z.infer<typeof fieldworkTimingSchema>;

// Plan structure from planner API
export const planSchema = z.object({
  type: z.string(),
  language: z.string(),
  conflict_resolution: z.object({
    resolved_title: bilingualTextSchema.optional(), // Resolved title after conflict resolution (can be bilingual)
    resolution_summary: z.array(bilingualTextSchema).optional(), // Summary of resolution (can be bilingual)
    conflicts_detected: z.boolean().optional(),
    requires_proceed_confirmation: z.boolean().optional(),
    language_conflict: z.object({
      detected: z.boolean().optional(),
      brief_requests: z.string().optional(),
      settings_language: z.string().optional(),
      plan_language: z.string().optional(),
      source_excerpt: z.string().optional(),
      choices: z.array(z.object({
        id: z.string(),
        label: bilingualTextSchema.optional(),
      }).passthrough()).optional(),
      resolution: z.string().nullable().optional(),
    }).passthrough().nullable().optional(),
  }).passthrough().optional(),
  pages: z.array(planPageSchema),
  preparation_workload: preparationWorkloadSchema.optional().catch(undefined),
  preparation_effort: preparationEffortSchema.optional().catch(undefined),
  fieldwork_timing: fieldworkTimingSchema.optional().catch(undefined),
  milestones: z.array(bilingualTextSchema).optional(), // Explicit survey follow-up or timing milestones, when present
  estimated_question_count: z.number().optional(),
  version: z.number().optional(),
  created_at: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  user_requested_number_of_questions: z.number().nullable().optional(),
  user_requested_number_of_pages: z.number().nullable().optional(),
  suggested_number_of_questions: z.number().nullable().optional(),
  suggested_number_of_pages: z.number().nullable().optional(),
  final_number_of_questions: z.number().nullable().optional(),
  final_number_of_pages: z.number().nullable().optional(),
  limits: z.record(z.any()).optional(),
  distribution: z.record(z.any()).optional(),
  // Plan rationale - optional for backward compatibility with older plans
  plan_rationale: planRationaleSchema.nullable().optional(),
  // Simple rationale string - backend may return this instead of plan_rationale object
  rationale: z.string().nullable().optional(),
  // Writer brief - optional guidance for question generation
  writer_brief: z.object({
    survey_goal: bilingualTextSchema.optional(),
    target_audience: bilingualTextSchema.nullable().optional(),
    structure_map: z.array(z.object({
      section_name: bilingualTextSchema,
      why_included: bilingualTextSchema,
      related_pages: z.array(bilingualTextSchema),
      guidance: z.array(bilingualTextSchema),
    })).optional(),
    global_rules: z.array(bilingualTextSchema).optional(),
  }).optional(),
  // New plan metadata fields
  primary_objective: bilingualTextSchema,
  target_audience: bilingualTextSchema,
  language_profile: bilingualTextSchema,
  tone: z.union([z.nativeEnum(SurveyTone), bilingualTextSchema]),
  estimated_completion_time: bilingualTextSchema,
  // These can be plain strings (English-only) or bilingual objects (ar/both).
  output_indicators: z.array(bilingualTextSchema),
  inclusion_checklist: z.array(bilingualTextSchema),
  // Milestone A staged review (server-owned when present)
  review_stages: z.boolean().optional(),
  generation_stage: generationStageSchema.optional(),
  approval_status: z.enum(["awaiting_approval", "approved", "rejected"]).optional(),
  module_approvals: z.record(moduleApprovalEntrySchema).optional(),
  capability_flags: z.record(z.any()).optional(),
  requirement_trace: z.array(z.string()).optional(),
  rule_planning: z.record(z.any()).nullable().optional(),
  open_decisions: z.array(z.any()).optional(),
  protected_question_ids: z.array(z.string()).optional(),
  requirement_coverage: z.array(z.object({
    id: z.string(),
    label: bilingualTextSchema.optional(),
    status: z.string().optional(),
    kind: z.string().optional(),
    source_excerpt: z.string().optional(),
    plan_refs: z.array(z.any()).optional(),
    judge_notes: z.string().nullable().optional(),
    retry_attempted: z.boolean().optional(),
    implementation_status: z.string().optional(),
  }).passthrough()).optional(),
});

// Meta information from API response
export const metaSchema = z.object({
  run_id: z.string().optional(),
  timestamp: z.string().optional(),
  trace_id: z.string().optional(),
  model_info: z.record(z.any()).optional(),
});

// Status information from API response
export const statusSchema = z.object({
  code: z.string(),
  message: bilingualTextSchema.nullable(), // Status message (can be bilingual)
});

// Full planner API response
// The API wraps the response in a standard format with a 'data' field
export const surveyPlanResponseSchema = z.object({
  meta: metaSchema.optional(),
  status: statusSchema,
  data: z.object({
    thread_id: z.string(),
    plan: planSchema,
    approval_status: z.enum(["awaiting_approval", "approved", "rejected"]),
    attempt: z.number(),
    version: z.number(),
    generated_questions: z.record(z.any()).optional(),
    rationale: z.string().optional(), // Simple rationale string from backend
  }).optional(),
  // Also support direct fields at root level for backward compatibility
  thread_id: z.string().optional(),
  plan: planSchema.optional(),
  approval_status: z.enum(["awaiting_approval", "approved", "rejected"]).optional(),
  attempt: z.number().optional(),
  version: z.number().optional(),
  generated_questions: z.record(z.any()).optional(),
});

// Request schema for creating a survey plan
export const createSurveyPlanRequestSchema = z.object({
  srv_id: z.number().int().positive().optional(),
  user_id: z.number().int().positive().optional(),
  prompt: z.string().min(10),
  title: z.string(),
  type: z.string(),
  language: z.string(),
  numQuestions: z.number().min(1).max(20).optional(),
  numPages: z.number().min(1).max(5).optional(),
  // Optional file attachment fields - sent as text content and file name
  attachedFileContent: z.string().optional(),
  attachedFileName: z.string().optional(),
  model: z.enum(["gpt-5.4-mini", "gpt-5-mini", "gpt-5.1-codex-mini", "gpt-5.3-codex", "qwen3:32b", "gpt-oss:20b"]).optional(), // LLM model selection
  selected_memory_ids: z.array(z.string().uuid()).max(6).optional(),
  memory_preflight: z.boolean().optional(),
  memory_decision: generationMemoryDecisionSchema.optional(),
  generation_request_id: z.string().uuid().optional(),
  /** When true, show plan on Review Plan step before generation (legacy + staged). */
  review_plan: z.boolean().optional(),
  /**
   * Opt-in staged (section) review. Send only when true; omit for legacy approve→generate.
   */
  review_stages: z.boolean().optional(),
});

/** Approve request options for staged structure/module approval. */
export const approveSurveyPlanOptionsSchema = z.object({
  preparation_activity: preparationActivitySchema.optional(),
  expected_version: z.number().int().positive().optional(),
  confirm_bilingual: z.boolean().optional(),
  selected_model: z.enum(["gpt-5.4-mini", "gpt-5-mini", "gpt-5.1-codex-mini", "gpt-5.3-codex", "qwen3:32b", "gpt-oss:20b"]).optional(),
  selected_memory_ids: z.array(z.string()).optional(),
  approve_stage: z.enum(["structure", "module", "detail"]).optional(),
  module_id: z.string().optional(),
  expected_content_fingerprint: z.string().optional(),
});

/** Generate-questions options for module-scoped generation. */
export const generateQuestionsOptionsSchema = z.object({
  selected_memory_ids: z.array(z.string()).optional(),
  module_id: z.string().optional(),
  generation_scope: z.enum(["full", "module"]).optional(),
  force_regenerate: z.boolean().optional(),
});

/** Additive generation-capabilities survey_design flags (Milestone A). */
export const generationCapabilitiesSchema = z.object({
  generation_idempotency: z.string().optional(),
  same_key_retry: z.boolean().optional(),
  application_deadline_seconds: z.number().optional(),
  survey_design: z
    .object({
      staged_review: z.boolean().optional(),
      module_level_approval: z.boolean().optional(),
      census_metadata_v1: z.boolean().optional(),
      option_id_code_separated: z.boolean().optional(),
    })
    .optional(),
  collection_runtime: z.record(z.any()).optional(),
});

// Response schema for creating a survey plan (returns thread_id)
// The API wraps the response in a standard format with a 'data' field
export const createSurveyPlanResponseSchema = z.object({
  meta: metaSchema.optional(),
  status: statusSchema,
  data: z.object({
    thread_id: z.string(),
    message: z.string().optional(),
  }).optional(),
  // Also support direct thread_id at root level for backward compatibility
  thread_id: z.string().optional(),
  message: z.string().optional(),
});

// Rendered question schema for generate-validate-fix response
export const renderedOptionSchema = z.union([
  z.string(),
  z.object({ label: bilingualTextSchema }).passthrough(),
  z.object({ en: z.string().optional(), ar: z.string().optional() }).passthrough()
    .refine(value => value.en !== undefined || value.ar !== undefined),
]);

export const renderedQuestionSchema = z.object({
  spec_id: z.string(),
  question_type: z.string(),
  question_text: bilingualTextSchema, // Question text (can be bilingual)
  required: z.boolean(),
  options: z.array(renderedOptionSchema), // Keep option identity/code as well as labels.
  scale: z.record(z.any()).nullable().optional(),
  validation: z.record(z.any()).nullable().optional(),
  skip_logic: z.record(z.any()).nullable().optional(),
});

// Rendered page schema for generate-validate-fix response
// Backend uses title (language-key object); name is deprecated but still returned for backward compat
export const renderedPageSchema = z.object({
  id: z.string().optional(),
  entity_level: z.string().optional(),
  name: bilingualTextSchema.optional(), // Page name (can be bilingual)
  title: bilingualTextSchema.optional(), // Title (backend may use this instead of name)
  questions: z.array(renderedQuestionSchema),
});

// Validation result schema
export const validationResultSchema = z.object({
  passed: z.boolean(),
  issue_count: z.number(),
  issues: z.array(z.any()).optional(),
});

// ============================================
// VERSION TIMELINE TYPES
// ============================================
/**
 * Single version item in the survey version timeline.
 * Matches backend response shape for GET /api/upsert-survey/survey-plan/{thread_id}/versions
 */
export const surveyVersionTimelineItemSchema = z.object({
  version: z.number(),
  saved_at: z.string(),
  is_active: z.boolean(),
  has_plan: z.boolean(),
  has_questions: z.boolean(),
});

/**
 * Full version timeline response from the backend.
 * GET /api/upsert-survey/survey-plan/{thread_id}/versions
 */
export const surveyVersionTimelineResponseSchema = z.object({
  meta: metaSchema.optional(),
  status: statusSchema.optional(),
  thread_id: z.string().optional(),
  active_version: z.number(),
  timeline: z.array(surveyVersionTimelineItemSchema),
});

// Response schema for generate-validate-fix endpoint
export const generateValidateFixResponseSchema = z.object({
  meta: metaSchema.optional(),
  status: statusSchema,
  thread_id: z.string(),
  rendered_pages: z.array(renderedPageSchema),
  error: z.string().nullable().optional(),
  validation: validationResultSchema.nullable().optional(),
  saved: z.boolean().optional(),
});

// ============================================
// API CONTRACT
// ============================================
export const api = {
  surveys: {
    list: {
      method: 'GET' as const,
      path: '/api/surveys',
      responses: {
        200: z.array(z.custom<typeof surveys.$inferSelect>()),
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/surveys/:id',
      responses: {
        200: z.custom<typeof surveys.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/surveys',
      input: insertSurveySchema,
      responses: {
        201: z.custom<typeof surveys.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
    update: {
      method: 'PUT' as const,
      path: '/api/surveys/:id',
      input: insertSurveySchema.partial().extend({
        structure: z.custom<any>().optional()
      }),
      responses: {
        200: z.custom<typeof surveys.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/surveys/:id',
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
  },
  ai: {
    generate: {
      method: 'POST' as const,
      path: '/api/ai/generate',
      input: generateSurveySchema,
      responses: {
        200: z.object({
          sections: z.array(z.object({
            title: bilingualTextSchema, // Section/page title (can be bilingual)
            questions: z.array(z.object({
              text: bilingualTextSchema, // Question text (can be bilingual)
              // Accept any question type string (scale, radio, checkbox, star_rating, text_area, etc.)
              // This matches what the backend returns and what the database schema stores
              type: z.string(),
              options: z.array(bilingualTextSchema).optional(), // Options array (can be bilingual)
              // Metadata fields from planner API (optional to maintain backward compatibility)
              spec_id: z.string().optional(),
              required: z.boolean().optional(),
              validation: z.record(z.any()).optional(),
              skip_logic: z.record(z.any()).optional(),
              scale: z.record(z.any()).optional()
            }))
          })),
          suggestedName: bilingualTextSchema.optional() // Survey name suggestion (can be bilingual)
        }),
        400: errorSchemas.validation,
        500: errorSchemas.internal
      }
    },
    rephrase: {
      method: 'POST' as const,
      path: '/api/ai/rephrase',
      input: z.object({
        prompt: z.string(),
        language: z.string()
      }),
      responses: {
        200: z.object({
          rephrased: z.string(),
          original: z.string()
        }),
        500: errorSchemas.internal
      }
    }
  },
  planner: {
    create: {
      method: 'POST' as const,
      path: '/api/upsert-survey/survey-plan',
      input: createSurveyPlanRequestSchema,
      responses: {
        200: createSurveyPlanResponseSchema,
        400: errorSchemas.validation,
        500: errorSchemas.internal
      }
    },
    get: {
      method: 'GET' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id',
      responses: {
        200: surveyPlanResponseSchema,
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    },
    getLatest: {
      method: 'GET' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id/latest',
      responses: {
        200: surveyPlanResponseSchema,
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    },
    getSurvey: {
      method: 'GET' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id/survey',
      responses: {
        200: surveyPlanResponseSchema,
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    },
    getVersions: {
      method: 'GET' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id/versions',
      responses: {
        200: surveyVersionTimelineResponseSchema,
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    },
    revert: {
      method: 'POST' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id/revert',
      responses: {
        200: surveyPlanResponseSchema,
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    },
    surveyHistory: {
      method: 'GET' as const,
      path: '/api/upsert-survey/survey-plan/:thread_id/survey-history',
      responses: {
        200: z.object({
          thread_id: z.string(),
          active_version: z.number(),
          history: z.array(z.object({
            action: z.string(),
            timestamp: z.string(),
            is_active: z.boolean().optional(),
            version: z.number().optional(),
          })),
        }),
        404: errorSchemas.notFound,
        500: errorSchemas.internal
      }
    }
  }
};

// ============================================
// API BASE URL CONFIGURATION
// ============================================
export const DEFAULT_API_BASE_URL = 'http://192.168.2.6:9092';

/**
 * Get the API base URL from environment variable or use default.
 * Set via VITE_API_BASE_URL or VITE_ANOMALY_API_BASE_URL at build time.
 */
export function getApiBaseUrl(): string {
  if (import.meta.env?.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL;
  }
  if (import.meta.env?.VITE_ANOMALY_API_BASE_URL) {
    return import.meta.env.VITE_ANOMALY_API_BASE_URL;
  }
  return DEFAULT_API_BASE_URL;
}

// ============================================
// HELPER FUNCTIONS
// ============================================
export function buildUrl(path: string, params?: Record<string, string | number>): string {
  let url = path;
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (url.includes(`:${key}`)) {
        url = url.replace(`:${key}`, String(value));
      }
    });
  }
  // Prepend API base URL if path starts with /api
  if (url.startsWith('/api')) {
    const baseUrl = getApiBaseUrl();
    // Remove trailing slash from baseUrl if present
    const cleanBaseUrl = baseUrl.replace(/\/$/, '');
    return `${cleanBaseUrl}${url}`;
  }
  return url;
}

// ============================================
// PLANNER API TYPE EXPORTS
// ============================================

// Type exports
export type PlanQuestionSpec = z.infer<typeof planQuestionSpecSchema>;
export type SectionBrief = z.infer<typeof sectionBriefSchema>;
export type PlanPage = z.infer<typeof planPageSchema>;
export type PlanRationale = z.infer<typeof planRationaleSchema>;
export type ModuleApprovalEntry = z.infer<typeof moduleApprovalEntrySchema>;
export type GenerationStage = z.infer<typeof generationStageSchema>;
export type Plan = z.infer<typeof planSchema> & {
  readonly total_pages: number;
  readonly total_questions: number;
};
export type SurveyPlanResponse = z.infer<typeof surveyPlanResponseSchema>;
export type CreateSurveyPlanRequest = z.infer<typeof createSurveyPlanRequestSchema>;
export type CreateSurveyPlanResponse = z.infer<typeof createSurveyPlanResponseSchema>;
export type ApproveSurveyPlanOptions = z.infer<typeof approveSurveyPlanOptionsSchema>;
export type GenerateQuestionsOptions = z.infer<typeof generateQuestionsOptionsSchema>;
export type GenerationCapabilities = z.infer<typeof generationCapabilitiesSchema>;
export type RenderedQuestion = z.infer<typeof renderedQuestionSchema>;
export type RenderedPage = z.infer<typeof renderedPageSchema>;
export type ValidationResult = z.infer<typeof validationResultSchema>;
export type GenerateValidateFixResponse = z.infer<typeof generateValidateFixResponseSchema>;
export type SurveyVersionTimelineItem = z.infer<typeof surveyVersionTimelineItemSchema>;
export type SurveyVersionTimelineResponse = z.infer<typeof surveyVersionTimelineResponseSchema>;

/** Revert API response when backend returns minimal format (no full survey) */
export interface RevertSurveyVersionResponse {
  thread_id: string;
  target_version: number;
  new_version: number;
}

// ============================================
// TYPE HELPERS
// ============================================
export type SurveyResponse = z.infer<typeof api.surveys.get.responses[200]>;
export type GenerateSurveyResponse = z.infer<typeof api.ai.generate.responses[200]>;
