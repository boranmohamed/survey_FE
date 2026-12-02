import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useCallback, useRef, useEffect } from "react";
import {
  api,
  type CreateSurveyPlanRequest,
  type SurveyPlanResponse,
  type ApproveSurveyPlanOptions,
  type GenerateQuestionsOptions,
} from "@shared/routes";
import {
  type CreateSurveyRequest,
  type UpdateSurveyRequest,
  type GenerateSurveyRequest,
} from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { postSurveyPlanFast } from "@/lib/anomalyBackend";
import {
  createSurveyPlan,
  getSurveyPlan,
  getSurveyVersions,
  getSurveyWithQuestions,
  revertSurveyVersion,
  getSurveyHistory,
  getSurveyRules,
  approveSurveyPlan,
  rejectSurveyPlan,
  updateSurveyPlan,
  generateSurveyRules,
  generateQuestions,
  deleteRule,
  deleteQuestion,
  deletePage,
} from "@/lib/plannerBackend";
import { toPlannerLanguageCode } from "@/lib/language";
import { PromptValidationError } from "@/lib/promptValidationError";
import { RulesGenerationValidationError } from "@/lib/rulesGenerationError";
import { UpdateCannotFinalizeError } from "@/lib/updateCannotFinalizeError";
import { StagedReviewConflictError } from "@/lib/stagedReviewError";
import { getText } from "@/lib/bilingual";
import { MemoryDecisionRequiredError } from "@/lib/surveyMemory";

import { listSurveyDrafts, getSurveyDraft, createSurveyDraft, updateSurveyDraft } from "@/lib/surveyDrafts";

// Export PromptValidationError for use in UI components
export { PromptValidationError } from "@/lib/promptValidationError";

// ============================================
// SURVEY HOOKS
// ============================================

export function useSurveys() {
  return useQuery({
    queryKey: [api.surveys.list.path],
    queryFn: async () => {
      return listSurveyDrafts();
    },
  });
}

// Draft CRUD is browser-local; generated plans and edits use the Python backend.
export function useSurvey(id: number | null) {
  return useQuery({
    queryKey: [api.surveys.get.path, id], enabled: !!id,
    queryFn: async () => {
      if (!id) throw new Error("ID required");
      return getSurveyDraft(id);
    },
  });
}

export function useCreateSurvey() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (data: CreateSurveyRequest) => {
      return createSurveyDraft(data);
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [api.surveys.list.path] }); },
    onError: (error) => { toast({ title: "Survey not saved", description: error.message, variant: "destructive" }); },
  });
}

export function useUpdateSurvey() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ id, ...updates }: { id: number } & UpdateSurveyRequest) => {
      return updateSurveyDraft(id, updates);
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [api.surveys.list.path] });
      queryClient.invalidateQueries({ queryKey: [api.surveys.get.path, data.id] });
    },
    onError: (error) => { toast({ title: "Changes not saved", description: error.message, variant: "destructive" }); },
  });
}

// ============================================
// AI GENERATION HOOKS
// ============================================

export function useGenerateSurvey() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (data: GenerateSurveyRequest) => {
      const res = await fetch(api.ai.generate.path, {
        method: api.ai.generate.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data), credentials: "include",
      });
      if (!res.ok) throw new Error("AI generation failed. Please retry.");
      return api.ai.generate.responses[200].parse(await res.json());
    },
    onError: (error) => {
      toast({ title: "Generation failed", description: error.message, variant: "destructive" });
    },
  });
}

/**
 * Generate a survey plan using the external Anomaly backend (fast endpoint).
 *
 * This hook is intentionally strict:
 * - It does NOT fall back to mock data.
 * - If the backend is down / CORS blocked / response shape is different, we show a toast.
 *
 * Reason: When the user explicitly chooses the external backend, failures should be visible.
 */
export function useGenerateSurveyFast() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (data: GenerateSurveyRequest) => postSurveyPlanFast(data),
    onError: (error) => {
      if (error instanceof MemoryDecisionRequiredError) return;
      // Check if this is a prompt validation error
      if (error instanceof PromptValidationError) {
        // Show the user-friendly validation message
        toast({ 
          title: "Invalid prompt", 
          description: error.message, 
          variant: "destructive" 
        });
      } else {
        // Provide more detailed error messages for other errors
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the external backend. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        toast({ 
          title: "Generation failed", 
          description: message, 
          variant: "destructive" 
        });
      }
    },
  });
}

/**
 * Create a survey plan using the planner API.
 * 
 * This hook calls POST /api/upsert-survey/survey-plan to create a plan
 * and returns a thread_id that can be used to retrieve the plan later.
 */
export function useCreateSurveyPlan() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (data: CreateSurveyPlanRequest) => {
      try {
        return await createSurveyPlan(data);
      } catch (error) {
        if (error instanceof MemoryDecisionRequiredError) throw error;
        // Preserve PromptValidationError so UI components can access suggested_prompt
        if (error instanceof PromptValidationError) {
          throw error;
        }
        
        // Provide detailed error messages for other errors
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onError: (error) => {
      if (error instanceof MemoryDecisionRequiredError) return;
      // Check if this is a prompt validation error
      if (error instanceof PromptValidationError) {
        // Show the user-friendly validation message
        toast({
          title: "Invalid prompt",
          description: error.message,
          variant: "destructive"
        });
      } else {
        // Handle other errors normally
        const errorMessage = error instanceof Error ? error.message : "Failed to create survey plan. Please try again.";
        toast({
          title: "Plan creation failed",
          description: errorMessage,
          variant: "destructive"
        });
      }
    },
  });
}

/**
 * Retrieve a survey plan by thread_id using the planner API.
 * 
 * This hook calls GET /api/upsert-survey/survey-plan/{thread_id} to retrieve
 * the full plan with all metadata including approval_status, attempt, version, etc.
 * 
 * @param thread_id - The thread identifier for the plan (null to disable query)
 */
export function useGetSurveyPlan(thread_id: string | null) {
  const { toast } = useToast();

  return useQuery({
    queryKey: [api.planner.get.path, thread_id],
    enabled: !!thread_id,
    queryFn: async () => {
      if (!thread_id) throw new Error("Thread ID required");
      try {
        return await getSurveyPlan(thread_id);
      } catch (error) {
        // Provide detailed error messages
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message =
            "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    // Retry configuration - retry up to 3 times with exponential backoff
    retry: 3,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
  });
}

/**
 * Fetch the version timeline for a survey.
 * GET /api/upsert-survey/survey-plan/{thread_id}/versions
 *
 * @param thread_id - The thread identifier (null to disable query)
 */
export function useSurveyVersions(thread_id: string | null) {
  return useQuery({
    queryKey: ["/api/upsert-survey/survey-plan", thread_id, "versions"],
    enabled: !!thread_id,
    queryFn: async () => {
      if (!thread_id) throw new Error("Thread ID required");
      return await getSurveyVersions(thread_id);
    },
    retry: 1,
  });
}

/**
 * Revert survey to a previous version.
 * POST /api/upsert-survey/survey-plan/{thread_id}/revert?version=N
 * Creates a new version based on the specified version. Older versions remain in history.
 *
 * @returns Mutation that accepts { thread_id: string; version: number }
 */
export function useRevertSurveyVersion() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ thread_id, version }: { thread_id: string; version: number }) => {
      return await revertSurveyVersion(thread_id, version);
    },
    onSuccess: (_, variables) => {
      // Invalidate versions timeline and survey so UI refreshes with new active version
      queryClient.invalidateQueries({
        queryKey: ["/api/upsert-survey/survey-plan", variables.thread_id, "versions"],
      });
      queryClient.invalidateQueries({
        queryKey: ["/api/upsert-survey/survey-plan", variables.thread_id, "survey"],
      });
    },
  });
}

/**
 * Fetch survey action history (created, approved, updated, reverted).
 * GET /api/upsert-survey/survey-plan/{thread_id}/survey-history
 *
 * @param thread_id - The thread identifier (null to disable query)
 */
export function useSurveyHistory(thread_id: string | null) {
  return useQuery({
    queryKey: ["/api/upsert-survey/survey-plan", thread_id, "survey-history"],
    enabled: !!thread_id,
    queryFn: async () => {
      if (!thread_id) throw new Error("Thread ID required");
      return await getSurveyHistory(thread_id);
    },
    retry: 1,
  });
}

/**
 * Fetch survey with plan and questions by thread_id.
 * When version is undefined, returns latest active version.
 * When version is provided, returns that historical version.
 * GET /api/upsert-survey/survey-plan/{thread_id}/survey?version=N
 *
 * @param thread_id - The thread identifier (null to disable query)
 * @param version - Optional version number for historical view
 */
export function useSurveyWithQuestions(thread_id: string | null, version?: number) {
  return useQuery({
    queryKey: ["/api/upsert-survey/survey-plan", thread_id, "survey", version],
    enabled: !!thread_id,
    queryFn: async () => {
      if (!thread_id) throw new Error("Thread ID required");
      return await getSurveyWithQuestions(thread_id, version);
    },
    retry: 1,
  });
}

/**
 * Get saved rules for a survey/thread.
 * GET /api/agentic-survey/{thread_id}/rules
 * Returns null when 404 (rules not found); use for display without loading full plan/questions.
 *
 * @param thread_id - Survey/thread ID (null to disable query)
 */
export function useGetSurveyRules(thread_id: string | null) {
  return useQuery({
    queryKey: ["/api/agentic-survey", thread_id, "rules"],
    enabled: !!thread_id,
    queryFn: async () => {
      if (!thread_id) throw new Error("Thread ID required");
      return await getSurveyRules(thread_id);
    },
    retry: false,
  });
}

/**
 * Delete a saved rule.
 * Backend: DELETE /api/rules/{thread_id}/{rule_id}
 */
export function useDeleteRule() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ thread_id, rule_id }: { thread_id: string; rule_id: string }) => {
      return await deleteRule(thread_id, rule_id);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["/api/agentic-survey", variables.thread_id, "rules"],
      });
      toast({
        title: "Rule deleted",
        description: "The rule was removed successfully.",
        variant: "default",
      });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      toast({
        title: "Delete failed",
        description: message || "Failed to delete rule. Please try again.",
        variant: "destructive",
      });
    },
  });
}

/**
 * Base URL for the Smart Rephrase paraphrase API.
 * Override with VITE_PARAPHRASE_API_URL in client/.env if needed.
 */
const PARAPHRASE_API_BASE =
  (import.meta as any).env?.VITE_PARAPHRASE_API_URL ?? "http://192.168.2.30:8008";
const PARAPHRASE_REWRITE_URL = `${PARAPHRASE_API_BASE}/api/paraphrase/rewrite`;

/**
 * Rephrase a prompt using the external paraphrase API.
 *
 * Calls POST /api/paraphrase/rewrite on the paraphrase service directly
 * (no longer uses localhost:5000 proxy). Request format:
 * { prompt, language, style: "paraphrase_semantic", debug: false }
 */
export function useRephrasePrompt() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (data: { prompt: string; language: string }) => {
      // Normalize language: "English" -> "en", "Arabic" -> "ar", "Bilingual" -> "both"
      const languageCode = toPlannerLanguageCode(data.language);

      // Request body per paraphrase API spec
      const requestBody = {
        prompt: data.prompt,
        language: languageCode,
        style: "paraphrase_semantic" as const,
        debug: false,
      };

      try {
        const res = await fetch(PARAPHRASE_REWRITE_URL, {
          method: "POST",
          headers: {
            accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
        });

        if (!res.ok) {
          let errorMessage = "Rephrasing failed";
          try {
            const errorData = await res.json();
            errorMessage =
              errorData.message ||
              errorData.detail ||
              errorData.status?.message ||
              errorMessage;
          } catch {
            errorMessage = res.statusText || errorMessage;
          }
          throw new Error(errorMessage);
        }

        const responseData = await res.json();

        // Map paraphrase API response to our component format.
        // API may return: rewritten, rewritten_prompt, original, rewrite_notes, etc.
        const rewritten =
          responseData.rewritten ??
          responseData.rewritten_prompt ??
          responseData.result ??
          data.prompt;

        return {
          original: responseData.original ?? responseData.original_prompt ?? data.prompt,
          rephrased: rewritten,
          rewritten_prompt: rewritten,
          rewrite_notes: Array.isArray(responseData.rewrite_notes)
            ? responseData.rewrite_notes
            : responseData.rewrite_notes
              ? [String(responseData.rewrite_notes)]
              : [],
          status: responseData.status,
          meta: responseData.meta,
        };
      } catch (error) {
        console.error("Rephrase API error:", error);
        throw error;
      }
    },
    onError: (error) => {
      // Show user-friendly error message
      const errorMessage = error instanceof Error ? error.message : "Failed to rephrase prompt. Please try again.";
      toast({
        title: "Rephrase failed",
        description: errorMessage,
        variant: "destructive"
      });
    }
  });
}

/**
 * Approve a survey plan using the planner API.
 * 
 * This hook calls POST /api/upsert-survey/survey-plan/{thread_id}/approve
 * which sets the approval status to "approved", records the action in history,
 * and automatically generates questions using the Question Writer agent.
 * 
 * @param options - Optional configuration
 * @param options.showSuccessToast - Whether to show success toast (default: false, since navigation typically happens)
 * @returns Mutation hook that approves a plan and returns the approved plan with generated questions
 */
export function useApproveSurveyPlan(options?: { showSuccessToast?: boolean }) {
  const { toast } = useToast();
  const showToast = options?.showSuccessToast ?? false;

  return useMutation({
    mutationFn: async ({
      thread_id,
      selected_memory_ids = [],
      selected_model,
      approve_stage,
      confirm_bilingual,
      module_id,
      expected_content_fingerprint,
      expected_version,
      preparation_activity,
    }: {
      thread_id: string;
    } & ApproveSurveyPlanOptions) => {
      try {
        return await approveSurveyPlan(thread_id, {
          selected_memory_ids,
          selected_model,
          approve_stage,
          confirm_bilingual,
          module_id,
          expected_content_fingerprint,
          expected_version,
          preparation_activity,
        });
      } catch (error) {
        // Preserve structured errors so pages can refresh / route appropriately.
        if (error instanceof UpdateCannotFinalizeError) {
          throw error;
        }
        if (error instanceof StagedReviewConflictError) {
          throw error;
        }
        // Provide detailed error messages
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onSuccess: (data, variables) => {
      // Only show toast if explicitly requested (for cases where navigation doesn't happen)
      if (showToast) {
        const isStructure = variables.approve_stage === "structure";
        const isModule = variables.approve_stage === "module";
        // Count questions from generated_questions.rendered_pages (new format)
        // or fallback to treating generated_questions as a record (old format)
        let totalQuestions = 0;
        if (data.generated_questions) {
          if (data.generated_questions.rendered_pages && Array.isArray(data.generated_questions.rendered_pages)) {
            // New format: generated_questions.rendered_pages
            totalQuestions = data.generated_questions.rendered_pages.reduce((acc: number, page: any) => {
              return acc + (Array.isArray(page.questions) ? page.questions.length : 0);
            }, 0);
          } else {
            // Old format: generated_questions as a record
            totalQuestions = Object.values(data.generated_questions).reduce((acc: number, page: any) => {
              return acc + (Array.isArray(page.questions) ? page.questions.length : 0);
            }, 0);
          }
        }

        const statusMessage = data.status?.message
          ? getText(data.status.message, "en")
          : isStructure
            ? "Structure approved. Generate questions per section in the Builder."
            : isModule
              ? "Section approved."
              : totalQuestions > 0
                ? `Survey plan approved and ${totalQuestions} question${totalQuestions !== 1 ? "s" : ""} generated successfully`
                : "Survey plan approved successfully";

        toast({
          title: isStructure ? "Structure approved" : isModule ? "Section approved" : "Plan approved",
          description: statusMessage,
          variant: "default",
        });
      }
    },
    onError: (error) => {
      if (error instanceof StagedReviewConflictError && error.isStaleModuleApproval) {
        toast({
          title: "Section changed",
          description: "This section was updated. Refresh and review it again before approving.",
          variant: "destructive",
        });
        return;
      }
      const errorMessage = error instanceof Error ? error.message : "Failed to approve survey plan. Please try again.";
      toast({
        title: "Approval failed",
        description: errorMessage,
        variant: "destructive"
      });
    },
  });
}

/**
 * Reject a survey plan using the planner API.
 * 
 * This hook calls POST /api/upsert-survey/survey-plan/{thread_id}/reject
 * which sets the approval status to "rejected" and optionally regenerates the plan
 * with feedback. The first plan starts at attempt 0, and users can reject up to 3 times
 * (attempts 0, 1, 2). If attempt >= 3, returns MAX_PLAN_ATTEMPTS_REACHED error.
 * 
 * @returns Mutation hook that rejects a plan and returns the rejected/regenerated plan
 */
export function useRejectSurveyPlan() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ thread_id, feedback, coverage_revision }: {
      thread_id: string; feedback: string; coverage_revision?: import("@/lib/plannerBackend").CoverageRevisionRequest;
    }) => {
      try {
        return await rejectSurveyPlan(thread_id, feedback, coverage_revision);
      } catch (error: any) {
        // Check for MAX_PLAN_ATTEMPTS_REACHED error
        if (error.errorCode === 'MAX_PLAN_ATTEMPTS_REACHED') {
          // Re-throw with a user-friendly message
          throw new Error(
            `Maximum attempts (${error.maxAttempts}) reached. Cannot regenerate plan. Please create a new plan.`
          );
        }
        
        // Provide detailed error messages for other errors
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onSuccess: (data) => {
      const statusMessage = data.status?.message 
        ? getText(data.status.message, "en")
        : "Survey plan rejected and regenerated successfully";
      toast({
        title: "Plan rejected",
        description: statusMessage,
        variant: "default"
      });
    },
    onError: (error) => {
      const errorMessage = error instanceof Error ? error.message : "Failed to reject survey plan. Please try again.";
      toast({
        title: "Rejection failed",
        description: errorMessage,
        variant: "destructive"
      });
    },
  });
}

/**
 * Update a survey plan using the planner API.
 * 
 * This hook calls POST /api/upsert-survey/survey-plan/{thread_id}/update to update
 * a survey plan from natural language instructions and returns rendered questions.
 * When a delete is blocked by rules, the API may return HTTP 409; plannerBackend normalizes
 * that to { blocked, requires_confirmation, deletion_protection } so the UI can show confirmation.
 * 
 * @returns Mutation hook for updating survey plans
 */
export function useUpdateSurveyPlan() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({
      thread_id,
      update_instructions,
      confirm_deletion,
      confirm_destructive,
      version,
      selected_memory_ids,
    }: {
      thread_id: string;
      update_instructions: string;
      confirm_deletion?: boolean;
      confirm_destructive?: boolean;
      version?: number;
      selected_memory_ids?: string[];
    }) => {
      try {
        return await updateSurveyPlan(thread_id, update_instructions, {
          confirm_deletion,
          confirm_destructive,
          version,
          selected_memory_ids,
        });
      } catch (error) {
        // Preserve structured 422 error so the editor can guide the user to Rules UI.
        if (error instanceof UpdateCannotFinalizeError) {
          throw error;
        }
        // Provide detailed error messages
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onSuccess: (data) => {
      // Handle warning response: backend could not interpret instruction, no changes applied
      if (data.warning && data.blocked === false && data.requires_confirmation === false) {
        toast({
          title: "No changes applied",
          description: data.warning,
          variant: "default"
        });
        return;
      }

      // Handle rules validation warnings: show if any rules are broken
      if (data.rules_validation && !data.rules_validation.all_valid) {
        const brokenCount = data.rules_validation.broken_rules?.length || 0;
        if (brokenCount > 0) {
          toast({
            title: "Some rules are broken",
            description: `${brokenCount} rule${brokenCount !== 1 ? 's' : ''} ${brokenCount !== 1 ? 'are' : 'is'} broken after this change. Check the rules page for details.`,
            variant: "default"
          });
        }
      }

      // Handle order change message
      if (data.order_changed && data.order_change_message) {
        toast({
          title: "Question order changed",
          description: data.order_change_message,
          variant: "default"
        });
      }
    },
    onError: (error) => {
      // UpdateCannotFinalizeError is handled in BuilderPage with Rules UI guidance
      if (error instanceof UpdateCannotFinalizeError) return;
      const errorMessage = error instanceof Error ? error.message : "Failed to update survey plan. Please try again.";
      toast({
        title: "Update failed",
        description: errorMessage,
        variant: "destructive"
      });
    },
  });
}

/**
 * Generate survey rules using the agentic survey API.
 * 
 * This hook calls POST /api/agentic-survey/{thread_id}/rules/generate to generate
 * validation and conditional rules for the survey based on user prompt.
 * 
 * @returns Mutation hook for generating survey rules
 */
export function useGenerateSurveyRules() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ 
      thread_id, 
      user_prompt, 
      expected_rules_count,
      mode
    }: { 
      thread_id: string; 
      user_prompt?: string; 
      expected_rules_count?: number;
      mode?: string;
    }) => {
      try {
        return await generateSurveyRules(thread_id, {
          user_prompt,
          expected_rules_count,
          mode,
        });
      } catch (error) {
        // Preserve PromptValidationError so UI components can access suggested_prompt
        if (error instanceof PromptValidationError) {
          throw error;
        }
        
        // Preserve RulesGenerationValidationError - don't wrap it
        if (error instanceof RulesGenerationValidationError) {
          throw error;
        }
        
        // Provide detailed error messages for other errors
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the rules generation API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onSuccess: (data) => {
      const rulesCount = data.rules?.survey_rules?.length || 0;
      toast({
        title: "Rules generated successfully",
        description: `Generated ${rulesCount} rule${rulesCount !== 1 ? 's' : ''} for your survey.`,
        variant: "default"
      });
      queryClient.invalidateQueries({ queryKey: ["/api/agentic-survey"] });
    },
    onError: (error) => {
      // Check if this is a prompt validation error
      if (error instanceof PromptValidationError) {
        // Show the user-friendly validation message
        // Note: The UI component will automatically update the input field with suggested_prompt if available
        const description = error.suggestedPrompt 
          ? `${error.message} A suggested prompt has been filled in for you.`
          : error.message;
        toast({
          title: "Invalid prompt",
          description: description,
          variant: "destructive"
        });
      } else if (error instanceof RulesGenerationValidationError) {
        // Handle 422 validation error - show user-friendly message, don't log as console error
        toast({
          title: "Couldn't generate valid rules",
          description: error.message || "Try rephrasing your request.",
          variant: "destructive"
        });
      } else {
        // Handle other errors normally (including 500+ server errors which are already logged)
        const errorMessage = error instanceof Error ? error.message : "Failed to generate survey rules. Please try again.";
        toast({
          title: "Rules generation failed",
          description: errorMessage,
          variant: "destructive"
        });
      }
    },
  });
}

/**
 * Generate survey questions using the planner API.
 * 
 * This hook calls POST /api/upsert-survey/survey-plan/{thread_id}/generate-questions
 * to generate questions from an approved survey plan.
 * 
 * @returns Mutation hook for generating survey questions
 */
export function useGenerateQuestions() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (
      args: string | ({ thread_id: string } & GenerateQuestionsOptions),
    ) => {
      const thread_id = typeof args === "string" ? args : args.thread_id;
      const options: GenerateQuestionsOptions =
        typeof args === "string"
          ? {}
          : {
              selected_memory_ids: args.selected_memory_ids,
              module_id: args.module_id,
              generation_scope: args.generation_scope,
              force_regenerate: args.force_regenerate,
            };
      try {
        return await generateQuestions(thread_id, options);
      } catch (error) {
        // Preserve structured errors so the UI can refresh / focus Rules UI.
        if (error instanceof UpdateCannotFinalizeError) {
          throw error;
        }
        if (error instanceof StagedReviewConflictError) {
          throw error;
        }
        // Provide detailed error messages
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message = "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onError: (error) => {
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to generate survey questions. Please try again.";
      toast({
        title: "Question generation failed",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });
}

/**
 * Generate survey questions (non-streaming).
 * Uses POST /api/upsert-survey/survey-plan/{thread_id}/generate-questions only.
 * We do NOT call generate-questions-stream; this hook keeps the same interface for GenerationProgress.
 *
 * @param thread_id - The thread identifier for the approved plan
 * @returns Object with start, cancel, isStreaming, progress, currentMessage, stage, error, result
 */
export function useGenerateQuestionsStream(thread_id: string) {
  const [isStreaming, setIsStreaming] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentMessage, setCurrentMessage] = useState("");
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const cancelledRef = useRef(false);

  const start = useCallback(() => {
    cancelledRef.current = false;
    setIsStreaming(true);
    setProgress(10);
    setCurrentMessage("Generating questions...");
    setStage("generation");
    setError(null);
    setResult(null);

    generateQuestions(thread_id)
      .then((finalResult) => {
        if (cancelledRef.current) return;
        setProgress(100);
        setCurrentMessage("Generation complete!");
        setStage("complete");
        setIsStreaming(false);
        setResult(finalResult);
      })
      .catch((err) => {
        if (cancelledRef.current) return;
        const errMessage = err instanceof Error ? err.message : String(err);
        setError(errMessage);
        setIsStreaming(false);
        setCurrentMessage(`Error: ${errMessage}`);
        setStage("error");
      });
  }, [thread_id]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    setIsStreaming(false);
    setCurrentMessage("Cancelled");
    setStage("cancelled");
  }, []);

  return { start, cancel, isStreaming, progress, currentMessage, stage, error, result };
}

/**
 * Delete a question from a survey plan using the planner API.
 *
 * This hook calls DELETE /api/upsert-survey/survey-plan/{thread_id}/question/{spec_id}
 * to delete a question from the survey plan. After deletion, remaining questions are
 * automatically renumbered.
 *
 * If the question is used in rules, the API returns 200 with blocked: true and requires_confirmation: true.
 * In that case, resend the request with confirm_deletion: true to proceed.
 *
 * @returns Mutation hook for deleting questions
 */
export function useDeleteQuestion() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({
      thread_id,
      spec_id,
      confirm_deletion,
      version,
    }: {
      thread_id: string;
      spec_id: string;
      confirm_deletion?: boolean;
      version?: number;
    }) => {
      try {
        // Call planner backend to delete a specific question by spec_id.
        return await deleteQuestion(thread_id, spec_id, confirm_deletion, version);
      } catch (error) {
        // Provide detailed error messages.
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message =
            "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    // Caller (e.g. BuilderPage) is responsible for handling both success
    // and deletion protection cases (blocked + requires_confirmation).
    onSuccess: () => {},
    onError: (error) => {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      // If backend returned a 409-style message (deletion protection),
      // do not show a destructive toast. The BuilderPage will instead
      // show a confirmation dialog explaining the impact.
      if (typeof errorMessage === "string" && errorMessage.trim().startsWith("409:")) {
        console.warn("Delete question blocked by rules (409). Suppressing error toast so UI can show confirmation dialog instead.");
        return;
      }

      toast({
        title: "Delete failed",
        description: errorMessage || "Failed to delete question. Please try again.",
        variant: "destructive",
      });
    },
  });
}

/**
 * Delete a page from a survey plan using the planner API.
 *
 * Uses page id (UUID) from the API response - NOT page number or index.
 * Calls DELETE /api/upsert-survey/survey-plan/{thread_id}/page/{page_id}
 *
 * @returns Mutation hook for deleting pages
 */
export function useDeletePage() {
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({
      thread_id,
      page_id,
    }: {
      thread_id: string;
      page_id: string;
    }) => {
      try {
        return await deletePage(thread_id, page_id);
      } catch (error) {
        // Provide detailed error messages.
        let message = "An unknown error occurred";
        if (error instanceof TypeError && error.message.includes("fetch")) {
          message =
            "Failed to fetch: Could not reach the planner API. Check if the backend is running and the URL is correct.";
        } else if (error instanceof Error) {
          message = error.message;
        } else {
          message = String(error);
        }
        throw new Error(message);
      }
    },
    onError: (error) => {
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to delete page. Please try again.";
      toast({
        title: "Delete failed",
        description: errorMessage,
        variant: "destructive",
      });
    },
  });
}
