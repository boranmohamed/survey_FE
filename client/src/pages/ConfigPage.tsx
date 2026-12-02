import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { withBasePath } from "@/lib/basePath";
import { Globe, Smartphone, Link as LinkIcon, Sparkles, Wand2, Lightbulb, ArrowRight, Layout, RefreshCw, Paperclip, X, Loader2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toPlannerLanguageCode, fromPlannerLanguageCode } from "@/lib/language";
import { cn } from "@/lib/utils";
import { getText, getUserLanguagePreference, type BilingualText, type UserLanguage } from "@/lib/bilingual";
import { useToast } from "@/hooks/use-toast";
import { UpdateCannotFinalizeError } from "@/lib/updateCannotFinalizeError";
import {
  applyDocumentLocale,
  localeFromSurveyLanguage,
  resolveInitialDocumentLocale,
} from "@/lib/documentLocale";

import {
  useCreateSurvey,
  useUpdateSurvey,
  useGenerateSurveyFast,
  useRephrasePrompt,
  useCreateSurveyPlan,
  useApproveSurveyPlan,
  useRejectSurveyPlan,
  PromptValidationError,
} from "@/hooks/use-surveys";
import { SurveyPlanResponse, type PreparationActivity } from "@shared/routes";
import {
  getGenerationCapabilities,
  getSurveyPlan,
  reviseSurveyPlanStructure,
  type SurveyPlanStructureRevision,
} from "@/lib/plannerBackend";
import { BaseLink } from "@/components/BaseLink";
import { Stepper } from "@/components/Stepper";
import { HistorySidebar } from "@/components/HistorySidebar";
import { AppBrandHeader } from "@/components/AppBrandHeader";
import { ConfigAssistantPanel } from "@/components/ConfigAssistantPanel";
import { CollectionModeCard } from "@/components/CollectionModeCard";
import { CounterInput } from "@/components/CounterInput";
import { BlueprintReview } from "@/components/BlueprintReview";
import { SurveyMemorySuggestionButton } from "@/components/SurveyMemorySuggestionButton";
import { SurveyMemoryDecisionDialog } from "@/components/SurveyMemoryDecisionDialog";
import {
  generateMemoryPayload,
  MemoryDecisionRequiredError,
  type GenerateMemoryPreflight,
  type MemoryCandidate,
} from "@/lib/surveyMemory";
import { advertisesStagedReview, newGenerationRequestId } from "@/lib/generationReliability";
import {
  isStagedSurveyPlanResponse,
  mapPlanPagesToStagedSections,
  saveStagedMeta,
  stagedMetaFromPlan,
} from "@/lib/stagedReview";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";

// Form schemas
const metadataSchema = z.object({
  name: z.string().min(3, "Name must be at least 3 characters"),
  type: z.string().min(1, "Type is required"),
  language: z.enum(["English", "Arabic", "Bilingual"]),
  collectionMode: z.enum(["field", "web"]),
  nameEnglish: z.string().optional(),
  nameArabic: z.string().optional(),
}).refine((data) => {
  // If bilingual, both names are required
  // Note: 'name' field contains English name when bilingual, 'nameArabic' contains Arabic name
  if (data.language === "Bilingual") {
    return data.name && data.name.length >= 3 && data.nameArabic && data.nameArabic.length >= 3;
  }
  return true;
}, {
  message: "Both English and Arabic names are required for bilingual surveys",
  path: ["name"],
});

type Step = "metadata" | "ai-config" | "blueprint";

type MemoryContinuation = {
  preflight: GenerateMemoryPreflight;
  promptSnapshot: string;
  confirmedSuggestions: MemoryCandidate[];
  selectedMemoryIds: string[];
};

type SurveyAiModel = "gpt-5.4-mini" | "gpt-5.1-codex-mini" | "gpt-5.3-codex" | "gpt-5-mini" | "qwen3:32b" | "gpt-oss:20b";

const DEFAULT_AI_MODEL: SurveyAiModel = "gpt-oss:20b";

/**
 * Combines English and Arabic titles for bilingual surveys.
 * Format: "English/Arabic" (no spaces around slash).
 * Handles empty strings gracefully - returns only the non-empty title if one is missing.
 * 
 * @param english - English title (from 'name' field when bilingual)
 * @param arabic - Arabic title (from 'nameArabic' field when bilingual)
 * @returns Combined title in format "English/Arabic", or single title if one is empty
 */
function combineBilingualTitle(english: string, arabic: string): string {
  const englishTrimmed = english?.trim() || "";
  const arabicTrimmed = arabic?.trim() || "";
  
  // If both are provided, combine with slash
  if (englishTrimmed && arabicTrimmed) {
    return `${englishTrimmed}/${arabicTrimmed}`;
  }
  
  // If only one is provided, return that one
  if (englishTrimmed) {
    return englishTrimmed;
  }
  
  if (arabicTrimmed) {
    return arabicTrimmed;
  }
  
  // If both are empty, return empty string (validation should catch this)
  return "";
}

function getCompatiblePageTitle(page: unknown, userLang: UserLanguage): string {
  const compatiblePage = page as { title?: BilingualText; name?: BilingualText } | null;
  return getText(compatiblePage?.title ?? compatiblePage?.name, userLang);
}

function getCompatiblePlanTitle(plan: unknown, userLang: UserLanguage): string {
  const compatiblePlan = plan as {
    title?: BilingualText;
    conflict_resolution?: { resolved_title?: BilingualText };
  } | null;
  return getText(
    compatiblePlan?.title ?? compatiblePlan?.conflict_resolution?.resolved_title,
    userLang,
  );
}

export default function ConfigPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [currentStep, setCurrentStep] = useState<Step>("metadata");
  const [surveyId, setSurveyId] = useState<number | null>(null);
  const [showRephraseDialog, setShowRephraseDialog] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  
  // AI Config State
  const [aiPrompt, setAiPrompt] = useState("");
  const [numQuestions, setNumQuestions] = useState(5);
  const [numPages, setNumPages] = useState(1);
  const [selectedModel, setSelectedModel] = useState<SurveyAiModel>(DEFAULT_AI_MODEL);
  const [reviewPlan, setReviewPlan] = useState(true);
  /** Opt-in section-level staged review; only sent when true. */
  const [reviewStages, setReviewStages] = useState(false);
  const [stagedReviewAvailable, setStagedReviewAvailable] = useState(false);
  const [blueprint, setBlueprint] = useState<any>(null);
  const [reviewLocale, setReviewLocale] = useState<{ threadId: string; language: UserLanguage }>();
  const [threadId, setThreadId] = useState<string | null>(null);
  // Request-local only: never stored in the survey, history, or localStorage.
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
  const selectedMemoryIdsRef = useRef<string[]>([]);
  const plannedMemoryIdsRef = useRef<string[]>([]);
  const generateInFlightRef = useRef(false);
  const generationAttemptRef = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const [memoryPreflight, setMemoryPreflight] = useState<GenerateMemoryPreflight | null>(null);
  const [memoryPromptSnapshot, setMemoryPromptSnapshot] = useState("");
  const [memoryContinuationBusy, setMemoryContinuationBusy] = useState(false);
  const handleSelectedMemoryIdsChange = (memoryIds: string[]) => {
    const exactSelection = Array.from(new Set(memoryIds.filter(Boolean))).slice(0, 6);
    selectedMemoryIdsRef.current = exactSelection;
    setSelectedMemoryIds(exactSelection);
  };
  /**
   * Toggle behavior:
   * - ON  => use the planner API (POST to create plan, then GET to retrieve it)
   * - OFF => call the external backend endpoint (Anomaly) that you provided
   *
   * Important: We keep the textarea always editable.
   * The toggle only controls which backend we call on "Generate".
   */
  const [isPromptEnabled, setIsPromptEnabled] = useState(true);
  const [tooltipOpen, setTooltipOpen] = useState(false);

  // File upload state - stores the uploaded file and its text content
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [fileContent, setFileContent] = useState<string>("");

  // Hooks
  const createSurvey = useCreateSurvey();
  const updateSurvey = useUpdateSurvey();
  const generateSurveyFast = useGenerateSurveyFast();
  const rephrasePrompt = useRephrasePrompt();
  const createSurveyPlan = useCreateSurveyPlan();
  const approveSurveyPlan = useApproveSurveyPlan();
  const rejectSurveyPlan = useRejectSurveyPlan();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reviewThread = params.get("review");
    const reviewSurvey = Number(params.get("survey"));
    if (!reviewThread || !Number.isSafeInteger(reviewSurvey) || reviewSurvey < 1) return;
    let active = true;
    getSurveyPlan(reviewThread).then(saved => {
      if (!active || saved.approval_status === "approved") return;
      setSurveyId(reviewSurvey);
      setThreadId(reviewThread);
      setBlueprint(saved);
      setCurrentStep("blueprint");
    }).catch(() => {
      if (active) toast({ title: "Could not reopen the saved plan", variant: "destructive" });
    });
    return () => { active = false; };
  }, []);

  // Restore last document locale into the form so refresh keeps html lang/dir.
  const initialSurveyLanguage =
    resolveInitialDocumentLocale() === "ar" ? "Arabic" : "English";

  const form = useForm<z.infer<typeof metadataSchema>>({
    resolver: zodResolver(metadataSchema),
    defaultValues: {
      name: "",
      type: "",
      language: initialSurveyLanguage,
      collectionMode: "web",
      nameArabic: "",
    },
  });

  // Watch language field to conditionally show bilingual inputs
  const selectedLanguage = form.watch("language");

  // Probe backend for staged (section) review capability on AI Builder.
  useEffect(() => {
    if (currentStep !== "ai-config") return;
    let cancelled = false;
    (async () => {
      try {
        const caps = await getGenerationCapabilities();
        if (!cancelled) {
          setStagedReviewAvailable(advertisesStagedReview(caps));
        }
      } catch {
        if (!cancelled) setStagedReviewAvailable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentStep]);

  // Keep document <html lang/dir> in sync with survey language (RTL for Arabic).
  useEffect(() => {
    applyDocumentLocale(localeFromSurveyLanguage(selectedLanguage));
  }, [selectedLanguage]);

  /**
   * Handle file selection - reads the file as text and stores it
   * The file content will be sent to the backend API as text
   */
  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      setAttachedFile(null);
      setFileContent("");
      return;
    }

    // Store the file
    setAttachedFile(file);

    // Read file content as text
    try {
      const text = await file.text();
      setFileContent(text);
      console.log("File uploaded successfully:", file.name, "Size:", file.size, "bytes");
    } catch (error) {
      console.error("Error reading file:", error);
      setAttachedFile(null);
      setFileContent("");
      // You could show a toast error here if needed
    }
  };

  /**
   * Remove the attached file
   */
  const handleRemoveFile = () => {
    setAttachedFile(null);
    setFileContent("");
    // Reset the file input
    const fileInput = document.getElementById("file-upload") as HTMLInputElement;
    if (fileInput) {
      fileInput.value = "";
    }
  };

  const handleMetadataSubmit = async (values: z.infer<typeof metadataSchema>) => {
    try {
      // Prepare payload for backend
      // If bilingual, combine English and Arabic names into single 'name' field
      // Database schema only has a single 'name' field, so we combine them here
      const payload: any = { ...values };
      
      if (values.language === "Bilingual") {
        // Combine English (from 'name' field) and Arabic (from 'nameArabic' field) titles
        payload.name = combineBilingualTitle(values.name, values.nameArabic || "");
        // Remove nameArabic from payload as database doesn't have this field
        delete payload.nameArabic;
        delete payload.nameEnglish; // Also remove nameEnglish if present
      } else {
        // For non-bilingual surveys, ensure nameArabic is not sent
        delete payload.nameArabic;
        delete payload.nameEnglish;
      }
      
      // Include attached file content as text if a file was uploaded
      // The backend will receive this as a text field in the payload
      if (fileContent) {
        payload.attachedFileContent = fileContent;
        payload.attachedFileName = attachedFile?.name || "";
      }
      
      if (surveyId) {
        await updateSurvey.mutateAsync({ id: surveyId, ...payload });
      } else {
        const newSurvey = await createSurvey.mutateAsync(payload);
        setSurveyId(newSurvey.id);
      }
    } catch (error) {
      console.error("Survey creation/update failed:", error);
      return;
    }
    setCurrentStep("ai-config");
  };

  const handleGenerate = async (continuation?: MemoryContinuation) => {
    if (generateInFlightRef.current) return;
    const promptSnapshot = continuation?.promptSnapshot ?? aiPrompt.trim();
    if (!promptSnapshot || (continuation && aiPrompt.trim() !== promptSnapshot)) {
      setMemoryPreflight(null);
      return;
    }
    generateInFlightRef.current = true;
    setMemoryContinuationBusy(Boolean(continuation));
    const model = selectedModel || DEFAULT_AI_MODEL;
    const selectedMemoryIdsForRequest = continuation?.selectedMemoryIds.slice(0, 6) ?? [];
    const generationFingerprint = JSON.stringify({
      mode: isPromptEnabled ? "planner" : "fast",
      prompt: promptSnapshot,
      title: form.getValues("name"),
      titleArabic: form.getValues("nameArabic") || "",
      type: form.getValues("type"),
      language: form.getValues("language"),
      numQuestions,
      numPages,
      model,
      fileName: attachedFile?.name || "",
      fileContent,
    });
    if (!generationAttemptRef.current || generationAttemptRef.current.fingerprint !== generationFingerprint) {
      generationAttemptRef.current = {
        fingerprint: generationFingerprint,
        requestId: newGenerationRequestId(),
      };
    }
    const generationRequestId = generationAttemptRef.current.requestId;
    const memoryPayload = generateMemoryPayload(
      continuation ? {
        prompt_fingerprint: continuation.preflight.prompt_fingerprint,
        confirmed_suggestions: continuation.confirmedSuggestions,
      } : undefined,
      selectedMemoryIdsForRequest,
    );

    // Ensure we have a surveyId before generating
    // If surveyId is null, create a survey first with current form values
    let currentSurveyId = surveyId;
    
    if (!currentSurveyId) {
      try {
        const formValues = form.getValues();
        // Combine titles if bilingual before creating survey
        let surveyName = formValues.name || "Untitled Survey";
        if (formValues.language === "Bilingual") {
          surveyName = combineBilingualTitle(formValues.name, formValues.nameArabic || "");
        }
        const newSurvey = await createSurvey.mutateAsync({
          name: surveyName,
          language: formValues.language,
          collectionMode: formValues.collectionMode
        });
        currentSurveyId = newSurvey.id;
        setSurveyId(currentSurveyId);
      } catch (error) {
        // If database is not configured, use a temporary ID for frontend-only flow
        currentSurveyId = Date.now();
        setSurveyId(currentSurveyId);
        console.warn("Survey creation failed, continuing in frontend-only mode:", error);
      }
    }

    try {
      const formValues = form.getValues();
      
      if (isPromptEnabled) {
        // Toggle ON: Use planner API (POST then GET)
        // Important: planner backend expects strict language codes: "en" | "ar" | "both".
        // The UI stores labels like "English" | "Arabic" | "Bilingual".
        // We normalize here to keep the backend contract clean and predictable.
        const plannerLanguage = toPlannerLanguageCode(formValues.language);
        // Combine titles if bilingual before sending to planner backend
        let surveyTitle = formValues.name;
        if (formValues.language === "Bilingual") {
          surveyTitle = combineBilingualTitle(formValues.name, formValues.nameArabic || "");
        }
        // Build the request object with optional file attachment fields
        const createRequest: any = {
          prompt: promptSnapshot,
          title: surveyTitle,
          type: formValues.type,
          language: plannerLanguage,
          ...memoryPayload,
          generation_request_id: generationRequestId,
          review_plan: reviewPlan,
        };
        // Opt-in only: omit review_stages for the legacy approve→generate flow.
        if (reviewStages) {
          createRequest.review_stages = true;
          createRequest.review_plan = true;
        }

        createRequest.model = model;
        
        // Include file content and name if a file was uploaded
        // The backend expects these fields as text (not multipart/form-data)
        if (fileContent && attachedFile) {
          createRequest.attachedFileContent = fileContent;
          createRequest.attachedFileName = attachedFile.name;
          console.log("📎 Including file attachment in plan request:", attachedFile.name, `(${(attachedFile.size / 1024).toFixed(2)} KB)`);
        }

        // Step 1: Create the plan and get thread_id
        console.log("🔵 Creating survey plan with planner API...");
        let createResponse;
        plannedMemoryIdsRef.current = selectedMemoryIdsForRequest;
        try {
          createResponse = await createSurveyPlan.mutateAsync(createRequest);
          setMemoryPreflight(null);
        } catch (error) {
          // Check if this is a prompt validation error with a suggested prompt
          if (error instanceof PromptValidationError && error.suggestedPrompt) {
            // Update the prompt input with the suggested prompt
            setAiPrompt(error.suggestedPrompt);
            // The error toast is already shown by the hook's onError handler
            console.log("📝 Updated prompt with suggestion:", error.suggestedPrompt);
          }
          // Re-throw the error so it's handled by the hook's onError
          throw error;
        }
        const newThreadId = createResponse.thread_id;
        // Defensive check: backend contract should always return a thread_id,
        // but the shared type marks it as optional for backward compatibility.
        // Failing early here avoids passing an undefined thread_id downstream.
        if (!newThreadId) {
          throw new Error("Planner API did not return a thread_id. Please try again.");
        }
        console.log("✅ Plan created, thread_id:", newThreadId);

        // Prefer the plan already returned by create (avoids a second download that
        // can hang the UI on large census payloads). Fall back to GET when absent.
        setThreadId(newThreadId);
        const embeddedPlan = (createResponse as SurveyPlanResponse).plan;
        const planResponse =
          embeddedPlan?.pages && Array.isArray(embeddedPlan.pages) && embeddedPlan.pages.length > 0
            ? (createResponse as SurveyPlanResponse)
            : await getSurveyPlan(newThreadId);
        console.log("📋 Using plan from", embeddedPlan?.pages?.length ? "create response" : "GET", {
          pages: planResponse?.plan?.pages?.length,
          approval_status: planResponse?.approval_status,
        });

        // Validate that plan has the expected structure
        if (!planResponse || !planResponse.plan || !planResponse.plan.pages || !Array.isArray(planResponse.plan.pages) || planResponse.plan.pages.length === 0) {
          console.error("❌ Invalid plan structure received:", planResponse);
          throw new Error("The generated plan does not have the expected structure. Please try again.");
        }

        generationAttemptRef.current = null;

        if (planResponse.plan?.review_stages === true) {
          setReviewStages(true);
          setReviewPlan(true);
        }

        if (reviewPlan || reviewStages || planResponse.plan?.review_stages === true) {
          // Store the full planner response
          console.log("✅ Setting blueprint and moving to review step");
          console.log("📋 Blueprint data:", planResponse);
          setBlueprint(planResponse);
          setCurrentStep("blueprint");
          console.log("✅ Step changed to blueprint");
        } else {
          // Direct save and proceed
          // Transform planner response to sections format for backward compatibility
          // Handle both section_brief (new format) and question_specs (legacy format)
          const userLang = getUserLanguagePreference(planResponse.plan.language || "en");
          const transformedPlan = {
            sections: planResponse.plan.pages.map((page, idx) => {
              // If page has section_brief, create placeholder questions based on the brief
              // Otherwise, use question_specs (legacy format)
              if (page.section_brief) {
                // For section_brief format, create a placeholder structure
                // The actual questions will be generated later during approval
                const questionCount = page.section_brief.question_count || 0;
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: Array.from({ length: questionCount }, (_, qIdx) => ({
                    text: `Question ${qIdx + 1} (to be generated)`,
                    type: 'text', // Default type, will be determined during generation
                    // Include section_brief metadata for later use
                    section_brief: page.section_brief,
                  })),
                };
              } else if (page.question_specs && page.question_specs.length > 0) {
                // Legacy format: use question_specs
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: page.question_specs.map((spec) => ({
                    text: spec.intent ?? "",
                    type: spec.question_type,
                    options: spec.options_hint && spec.options_hint.length > 0 ? spec.options_hint : undefined,
                  })),
                };
              } else {
                // No section_brief or question_specs - create empty section
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: [],
                };
              }
            }),
            suggestedName: getCompatiblePlanTitle(planResponse.plan, userLang),
          };

          try {
            await updateSurvey.mutateAsync({ 
              id: currentSurveyId, 
              structure: transformedPlan 
            });
          } catch (updateError) {
            console.warn("Survey update failed, continuing in frontend-only mode:", updateError);
          }
          // Store structure in localStorage as fallback for mock mode
          if (currentSurveyId) {
            try {
              localStorage.setItem(`survey_${currentSurveyId}_structure`, JSON.stringify(transformedPlan));
              // Store thread_id for later use in BuilderPage
              if (newThreadId) {
                localStorage.setItem(`survey_${currentSurveyId}_thread_id`, newThreadId);
              }
            } catch (e) {
              console.warn("Failed to save to localStorage:", e);
            }
          }
          setLocation(withBasePath(`/builder/${currentSurveyId}`));
        }
      } else {
        // Toggle OFF: Use existing external backend (Anomaly)
        // Combine titles if bilingual before sending to external backend
        let surveyTitle = formValues.name;
        if (formValues.language === "Bilingual") {
          surveyTitle = combineBilingualTitle(formValues.name, formValues.nameArabic || "");
        }
        const request = {
          prompt: promptSnapshot,
          numQuestions,
          numPages,
          language: formValues.language,
          // Include title and type for external backend (required fields)
          title: surveyTitle,
          type: formValues.type,
          // Include model if selected
          model,
          ...memoryPayload,
          generation_request_id: generationRequestId,
        } as const;

        let plan;
        try {
          plan = await generateSurveyFast.mutateAsync(request);
          setMemoryPreflight(null);
        } catch (error) {
          // Check if this is a prompt validation error with a suggested prompt
          if (error instanceof PromptValidationError && error.suggestedPrompt) {
            // Update the prompt input with the suggested prompt
            setAiPrompt(error.suggestedPrompt);
            // The error toast is already shown by the hook's onError handler
            console.log("📝 Updated prompt with suggestion:", error.suggestedPrompt);
          }
          // Re-throw the error so it's handled by the hook's onError
          throw error;
        }

        console.log("📋 Received plan from backend:", plan);
        console.log("📋 Plan sections:", plan?.sections);
        console.log("📋 Plan sections length:", plan?.sections?.length);

        // Validate that plan has the expected structure
        if (!plan || !plan.sections || !Array.isArray(plan.sections) || plan.sections.length === 0) {
          console.error("❌ Invalid plan structure received:", plan);
          throw new Error("The generated plan does not have the expected structure. Please try again.");
        }

        generationAttemptRef.current = null;

        // Extract thread_id from the plan response (stored by postSurveyPlanFast for fast mode)
        // The Anomaly backend returns survey.id which is the thread_id
        const fastModeThreadId = (plan as any).thread_id;
        if (fastModeThreadId) {
          console.log("✅ Extracted thread_id from fast mode response:", fastModeThreadId);
          // Store thread_id for later use in BuilderPage (for delete/edit features)
          if (currentSurveyId) {
            try {
              localStorage.setItem(`survey_${currentSurveyId}_thread_id`, fastModeThreadId);
              console.log("✅ Stored thread_id in localStorage:", fastModeThreadId);
            } catch (e) {
              console.warn("Failed to save thread_id to localStorage:", e);
            }
          }
        } else {
          console.warn("⚠️ No thread_id found in fast mode response - delete/edit features will not be available");
        }

        // Fast mode (toggle OFF): Always skip blueprint review and go directly to builder
        // Blueprint review is only available when toggle is ON (planner API mode)
        // Direct save and proceed to builder
        try {
          await updateSurvey.mutateAsync({ 
            id: currentSurveyId, 
            structure: plan 
          });
        } catch (updateError) {
          // If update fails, continue anyway in frontend-only mode
          console.warn("Survey update failed, continuing in frontend-only mode:", updateError);
        }
        // Store structure in localStorage as fallback for mock mode
        if (currentSurveyId) {
          try {
            localStorage.setItem(`survey_${currentSurveyId}_structure`, JSON.stringify(plan));
          } catch (e) {
            console.warn("Failed to save to localStorage:", e);
          }
        }
        setLocation(withBasePath(`/builder/${currentSurveyId}`));
      }
    } catch (err) {
      if (err instanceof MemoryDecisionRequiredError) {
        if (aiPrompt.trim() === promptSnapshot) {
          setMemoryPromptSnapshot(promptSnapshot);
          setMemoryPreflight(err.preflight);
        }
        return;
      }
      // Error handled by hook toast
      console.error("❌ Error in handleGenerate:", err);
    } finally {
      generateInFlightRef.current = false;
      setMemoryContinuationBusy(false);
    }
  };

  const languageHintForVoice = selectedLanguage === "Arabic" ? "ar" : selectedLanguage === "Bilingual" ? "both" : "en";

  /**
   * Handle the rephrase button click - opens dialog and triggers API call
   */
  const handleRephraseClick = async () => {
    if (!aiPrompt.trim()) {
      // Show error if prompt is empty
      return;
    }
    // Open dialog first
    setShowRephraseDialog(true);
    // Trigger the API call
    try {
      await rephrasePrompt.mutateAsync({
        prompt: aiPrompt,
        language: form.getValues("language")
      });
    } catch (error) {
      // Error is handled by the hook's onError handler
      console.error("Rephrase failed:", error);
    }
  };

  /**
   * Apply the rewritten prompt to the textarea
   */
  const handleApplyRephrase = () => {
    if (rephrasePrompt.data?.rewritten_prompt || rephrasePrompt.data?.rephrased) {
      // Use rewritten_prompt if available, otherwise fall back to rephrased for compatibility
      setAiPrompt(rephrasePrompt.data.rewritten_prompt || rephrasePrompt.data.rephrased);
      setShowRephraseDialog(false);
    }
  };

  /**
   * Type guard to check if plan is from planner API
   */
  const isPlannerResponse = (plan: any): plan is SurveyPlanResponse => {
    return plan && 'plan' in plan && 'approval_status' in plan && 'thread_id' in plan;
  };

  const handleBlueprintRevision = async (revision: SurveyPlanStructureRevision) => {
    if (!threadId) throw new Error("This plan cannot be edited until it has a thread ID.");
    const revised = await reviseSurveyPlanStructure(threadId, {
      ...revision,
      expected_version: blueprint && isPlannerResponse(blueprint) ? blueprint.version ?? blueprint.plan?.version : undefined,
    });
    if (surveyId) {
      const url = new URL(window.location.href);
      url.searchParams.set("review", threadId);
      url.searchParams.set("survey", String(surveyId));
      window.history.replaceState(window.history.state, "", url);
    }
    setBlueprint(revised);
    toast({
      title: "Plan updated",
      description: "Review the saved plan version and approve it to generate questions.",
    });
  };

  const handleBlueprintApprove = async (confirmBilingual = false, preparationActivity?: PreparationActivity) => {
    if (!surveyId || !blueprint) return;

    // Check if blueprint is from planner API (has thread_id)
    if (isPlannerResponse(blueprint) && threadId) {
      const stagedDraft =
        isStagedSurveyPlanResponse(blueprint) ||
        reviewStages ||
        (blueprint as any)?.plan?.review_stages === true;

      try {
        // Call approve API endpoint (structure stage for staged drafts)
        console.log(
          stagedDraft
            ? "🔵 Approving survey plan structure (staged)..."
            : "🔵 Approving survey plan with planner API...",
          threadId,
        );
        const approvedPlan = await approveSurveyPlan.mutateAsync({
          thread_id: threadId,
          confirm_bilingual: confirmBilingual,
          preparation_activity: preparationActivity,
          expected_version: blueprint.version ?? blueprint.plan?.version,
          selected_model: selectedModel || DEFAULT_AI_MODEL,
          selected_memory_ids: [...plannedMemoryIdsRef.current],
          ...(stagedDraft ? { approve_stage: "structure" as const } : {}),
        });
        plannedMemoryIdsRef.current = [];
        handleSelectedMemoryIdsChange([]);
        console.log("✅ Plan approved, received response:", approvedPlan);

        // Builder reads the planner identity once on mount. Publish it before
        // routing, including when the metadata save below is asynchronous.
        localStorage.setItem(`survey_${surveyId}_thread_id`, threadId);

        if (stagedDraft || approvedPlan.plan?.review_stages === true) {
          const plan = approvedPlan.plan;
          const userLang = getUserLanguagePreference(plan?.language || "en");
          const transformedPlan = {
            sections: mapPlanPagesToStagedSections(plan?.pages || [], userLang),
            suggestedName: getCompatiblePlanTitle(plan, userLang),
            review_stages: true,
            generation_stage: plan?.generation_stage,
            module_approvals: plan?.module_approvals,
          };
          if (plan) saveStagedMeta(surveyId, stagedMetaFromPlan(plan));
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(transformedPlan));
          await updateSurvey.mutateAsync({
            id: surveyId,
            structure: transformedPlan,
            language: fromPlannerLanguageCode(plan?.language || ""),
          });
          setLocation(withBasePath(`/builder/${surveyId}`));
          return;
        }

        // Navigate immediately after API returns 200 (success)
        // This happens before data processing to provide instant feedback
        setLocation(withBasePath(`/builder/${surveyId}`));

        // Process and save data in the background (non-blocking)
        // This ensures navigation happens immediately while data is saved
        (async () => {
          try {
            // Update blueprint state with approved plan (includes generated_questions)
            setBlueprint(approvedPlan);

            // The new API response structure already contains all the questions in generated_questions.rendered_pages.
            // We do NOT call generate-questions-stream; only generate-questions is used (e.g. from Rules page).

            // Transform to sections format for backward compatibility
            // Priority order:
            // 1. rendered_pages from generate-validate-fix (validated and fixed questions with full metadata)
            // 2. generated_questions from approved plan (actual questions generated during approval)
            // 3. Original plan structure (only has intent and options_hint)
            
            // Helper to convert generated_questions to sections format
            // Backend returns: { generated_questions: { rendered_pages: [...] } }
            const convertGeneratedQuestionsToSections = (generatedQuestions: any, userLang: "en" | "ar"): { sections: any[], suggestedName: string } | null => {
              if (!generatedQuestions || typeof generatedQuestions !== 'object') return null;
              
              try {
                // Check if generated_questions has rendered_pages array (new format)
                if (generatedQuestions.rendered_pages && Array.isArray(generatedQuestions.rendered_pages)) {
                  const sections = generatedQuestions.rendered_pages.map((page: any, idx: number) => {
                    const pageName = getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`;
                    const questions = Array.isArray(page.questions) ? page.questions : [];
                    
                    return {
                      title: pageName,
                      questions: questions.map((q: any) => ({
                        // Preserve bilingual structure if it's an object, otherwise use as string
                        text: q.question_text || q.text || q.intent || '',
                        type: q.question_type || q.type || 'text',
                        // Always include options if they exist (even if empty array)
                        // Options can be strings or bilingual objects {en: "...", ar: "..."}
                        options: (q.options && Array.isArray(q.options)) ? q.options : undefined,
                        required: q.required !== undefined ? q.required : undefined,
                        spec_id: q.spec_id || undefined,
                        scale: q.scale || undefined,
                        validation: q.validation || undefined,
                        skip_logic: q.skip_logic || undefined,
                      })),
                    };
                  });
                  
                  return { sections, suggestedName: getCompatiblePlanTitle(approvedPlan.plan, userLang) };
                }
                
                // Fallback: try treating generated_questions as a record (old format)
                // where keys are page IDs and values are page objects with questions
                const pages = Object.values(generatedQuestions) as any[];
                if (Array.isArray(pages) && pages.length > 0 && pages[0]?.questions) {
                  const sections = pages.map((page: any, idx: number) => {
                    const pageName = getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`;
                    const questions = Array.isArray(page.questions) ? page.questions : [];
                    
                    return {
                      title: pageName,
                      questions: questions.map((q: any) => ({
                        text: q.question_text || q.text || q.intent || '',
                        type: q.question_type || q.type || 'text',
                        // Always include options if they exist (even if empty array)
                        options: (q.options && Array.isArray(q.options)) ? q.options : undefined,
                        required: q.required !== undefined ? q.required : undefined,
                        spec_id: q.spec_id || undefined,
                        scale: q.scale || undefined,
                        validation: q.validation || undefined,
                        skip_logic: q.skip_logic || undefined,
                      })),
                    };
                  });
                  
                  return { sections, suggestedName: getCompatiblePlanTitle(approvedPlan.plan, userLang) };
                }
                
                return null;
              } catch (error) {
                console.warn("Failed to convert generated_questions to sections:", error);
                return null;
              }
            };
            
            const userLang = getUserLanguagePreference(approvedPlan.plan?.language || "en");

            // Helper: safely format question text for debug logging, whether it's
            // a plain string or a bilingual object { en, ar }.
            const formatQuestionTextForLog = (text: any): string => {
              if (typeof text === "string") {
                return text.substring(0, 50);
              }

              if (text && typeof text === "object") {
                // Prefer English side when available; falls back to combined string.
                try {
                  const en = (text as any).en as string | undefined;
                  const ar = (text as any).ar as string | undefined;
                  const combined = en && ar ? `${en} / ${ar}` : en || ar || "";
                  return combined.substring(0, 50);
                } catch {
                  return String(text).substring(0, 50);
                }
              }

              return String(text ?? "").substring(0, 50);
            };
            let transformedPlan;
            // Priority order:
            // 1. generated_questions from approved plan (actual questions generated during approval)
            // 2. Original plan structure (only has intent and options_hint)
            if (approvedPlan.generated_questions) {
          // Use generated_questions from approved plan (actual questions generated during approval)
          const converted = convertGeneratedQuestionsToSections(approvedPlan.generated_questions, userLang);
          if (converted) {
            transformedPlan = converted;
            console.log("✅ Using generated_questions from approved plan");
            // Debug: Check if options are present
            const questionsWithOptions = transformedPlan.sections.flatMap(s => 
              s.questions.filter((q: any) => q.options && q.options.length > 0)
            );
            console.log(`📊 Found ${questionsWithOptions.length} questions with options out of ${transformedPlan.sections.reduce((sum, s) => sum + s.questions.length, 0)} total questions`);
            if (questionsWithOptions.length > 0) {
              const sample = questionsWithOptions[0];
              console.log("📋 Sample question with options:", {
                text: formatQuestionTextForLog(sample.text),
                type: sample.type,
                optionsCount: sample.options?.length,
                options: sample.options?.slice(0, 3),
              });
            }
          } else {
            // Fallback to original plan structure
            // Handle both section_brief and question_specs formats
            transformedPlan = {
              sections: (approvedPlan.plan?.pages || []).map((page, idx) => {
                if (page.section_brief) {
                  // For section_brief format, create placeholder structure
                  const questionCount = page.section_brief.question_count || 0;
                  return {
                    title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                    questions: Array.from({ length: questionCount }, (_, qIdx) => ({
                      text: `Question ${qIdx + 1} (to be generated)`,
                      type: 'text',
                      section_brief: page.section_brief,
                    })),
                  };
                } else if (page.question_specs && page.question_specs.length > 0) {
                  return {
                    title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                    questions: page.question_specs.map((spec) => ({
                      text: spec.intent ?? "",
                      type: spec.question_type,
                      options: spec.options_hint && spec.options_hint.length > 0 ? spec.options_hint : undefined,
                    })),
                  };
                } else {
                  return {
                    title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                    questions: [],
                  };
                }
              }),
              suggestedName: getCompatiblePlanTitle(approvedPlan.plan, userLang),
            };
          }
        } else {
          // Fallback to original plan structure (only has intent and options_hint)
          // Handle both section_brief and question_specs formats
          transformedPlan = {
            sections: (approvedPlan.plan?.pages || []).map((page, idx) => {
              if (page.section_brief) {
                // For section_brief format, create placeholder structure
                const questionCount = page.section_brief.question_count || 0;
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: Array.from({ length: questionCount }, (_, qIdx) => ({
                    text: `Question ${qIdx + 1} (to be generated)`,
                    type: 'text',
                    section_brief: page.section_brief,
                  })),
                };
              } else if (page.question_specs && page.question_specs.length > 0) {
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: page.question_specs.map((spec) => ({
                    text: spec.intent ?? "",
                    type: spec.question_type,
                    options: spec.options_hint && spec.options_hint.length > 0 ? spec.options_hint : undefined,
                  })),
                };
              } else {
                return {
                  title: getCompatiblePageTitle(page, userLang) || `Section ${idx + 1}`,
                  questions: [],
                };
              }
            }),
            suggestedName: getCompatiblePlanTitle(approvedPlan.plan, userLang),
          };
        }

        // Debug: Log the transformed plan before saving
        const questionsWithOptions = transformedPlan.sections.flatMap(s => 
          s.questions.filter((q: any) => q.options && Array.isArray(q.options) && q.options.length > 0)
        );
        console.log("💾 About to save structure:", {
          sectionsCount: transformedPlan.sections.length,
          totalQuestions: transformedPlan.sections.reduce((sum, s) => sum + s.questions.length, 0),
          questionsWithOptionsCount: questionsWithOptions.length,
          sampleQuestion: questionsWithOptions[0] ? {
            text: formatQuestionTextForLog(questionsWithOptions[0].text),
            type: questionsWithOptions[0].type,
            optionsCount: questionsWithOptions[0].options?.length,
            options: questionsWithOptions[0].options,
          } : null,
        });

        // Save to survey structure
        try {
          // Debug: Log the structure before saving to verify bilingual format
          console.log("🔍 Structure before saving:", {
            firstQuestionText: transformedPlan.sections[0]?.questions[0]?.text,
            firstQuestionTextType: typeof transformedPlan.sections[0]?.questions[0]?.text,
            firstQuestionIsBilingual: typeof transformedPlan.sections[0]?.questions[0]?.text === 'object' && transformedPlan.sections[0]?.questions[0]?.text !== null && 'en' in transformedPlan.sections[0]?.questions[0]?.text,
            firstOption: transformedPlan.sections[0]?.questions[0]?.options?.[0],
            firstOptionType: typeof transformedPlan.sections[0]?.questions[0]?.options?.[0],
            firstOptionIsBilingual: typeof transformedPlan.sections[0]?.questions[0]?.options?.[0] === 'object' && transformedPlan.sections[0]?.questions[0]?.options?.[0] !== null && 'en' in transformedPlan.sections[0]?.questions[0]?.options?.[0],
          });
          
          // Sync survey language with planner language so BuilderPage can correctly
          // detect bilingual surveys via the `language` field.
          const plannerLang = approvedPlan.plan?.language;
          const surveyLanguage = fromPlannerLanguageCode(plannerLang || "");

          await updateSurvey.mutateAsync({ 
            id: surveyId, 
            structure: transformedPlan,
            language: surveyLanguage,
          });
          console.log("✅ Survey structure saved successfully");
        } catch (updateError) {
          console.warn("Survey update failed, continuing in frontend-only mode:", updateError);
        }

        // Store structure in localStorage as fallback for mock mode
        try {
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(transformedPlan));
          console.log("✅ Survey structure saved to localStorage");
          
          // Debug: Verify what was saved
          const savedStructure = JSON.parse(localStorage.getItem(`survey_${surveyId}_structure`) || '{}');
          console.log("🔍 Structure after saving (from localStorage):", {
            firstQuestionText: savedStructure.sections?.[0]?.questions?.[0]?.text,
            firstQuestionTextType: typeof savedStructure.sections?.[0]?.questions?.[0]?.text,
            firstQuestionIsBilingual: typeof savedStructure.sections?.[0]?.questions?.[0]?.text === 'object' && savedStructure.sections?.[0]?.questions?.[0]?.text !== null && 'en' in savedStructure.sections?.[0]?.questions?.[0]?.text,
          });
          // Store thread_id for later use in BuilderPage
          if (threadId) {
            localStorage.setItem(`survey_${surveyId}_thread_id`, threadId);
          }
        } catch (e) {
          console.warn("Failed to save to localStorage:", e);
        }

            // Navigation already happened above, so we just need to save the data
            // This code runs in the background after navigation
          } catch (backgroundError) {
            console.error("❌ Error processing approved plan data:", backgroundError);
            // Don't show error to user since they've already navigated
          }
        })();
      } catch (error) {
        if (error instanceof UpdateCannotFinalizeError) {
          toast({
            title: "Fix broken rules first",
            description: error.message,
            variant: "destructive",
          });
          // Route user to Rules UI so they can delete broken rules.
          setLocation(withBasePath(`/survey/${surveyId}/rules`));
          return;
        }
        // Error is handled by the hook's onError handler (toast notification)
        console.error("❌ Error approving plan:", error);
        // Don't navigate on error - let user see the error and try again
      }
    } else {
      // Legacy mode: handle non-planner plans
      try {
        await updateSurvey.mutateAsync({ 
          id: surveyId, 
          structure: blueprint 
        });
      } catch (updateError) {
        console.warn("Survey update failed, continuing in frontend-only mode:", updateError);
      }
      // Store structure in localStorage as fallback for mock mode
      if (surveyId) {
        try {
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(blueprint));
          // Store thread_id for later use in BuilderPage (if available from rejected plan)
          if (threadId) {
            localStorage.setItem(`survey_${surveyId}_thread_id`, threadId);
          }
        } catch (e) {
          console.warn("Failed to save to localStorage:", e);
        }
      }
      setLocation(withBasePath(`/builder/${surveyId}`));
    }
  };

  const handleBlueprintReject = async (feedback: string, coverage_revision?: import("@/lib/plannerBackend").CoverageRevisionRequest) => {
    if (!threadId) {
      console.error("❌ Cannot reject plan: threadId is missing");
      return;
    }

    try {
      // Call reject API endpoint
      const rejectedPlan = await rejectSurveyPlan.mutateAsync({ thread_id: threadId, feedback, coverage_revision });

      // Update blueprint state with regenerated plan
      setBlueprint(rejectedPlan);

      // The plan will be automatically refreshed in the UI since we updated the blueprint state
      // The approval_status should now be "awaiting_approval" if regeneration was successful
    } catch (error: any) {
      // Check for MAX_PLAN_ATTEMPTS_REACHED error
      if (error.message && error.message.includes("Maximum attempts")) {
        // Error toast is already shown by the hook
        // Keep the current plan visible so user can see it
        console.error("❌ Max attempts reached, cannot regenerate plan");
      } else {
        // Other errors are handled by the hook's onError handler
        console.error("❌ Error rejecting plan:", error);
      }
    }
  };

  const activeReviewPlan = currentStep === "blueprint" && isPlannerResponse(blueprint) ? blueprint.plan : undefined;
  const reviewLanguage = activeReviewPlan ? getUserLanguagePreference(activeReviewPlan.language ?? "en",
    reviewLocale && reviewLocale.threadId === threadId ? reviewLocale.language
      : activeReviewPlan.language === "both" && (
        activeReviewPlan.conflict_resolution?.language_conflict?.settings_language === "ar" ||
        /[\u0621-\u064a]/.test(aiPrompt) || document.documentElement.lang === "ar"
      ) ? "ar" : undefined) : undefined;
  const arabicReview = reviewLanguage === "ar";
  const wizardSteps = [
    { id: "config", label: arabicReview ? "الإعداد" : "Configuration", isCompleted: currentStep !== "metadata", isActive: currentStep === "metadata" },
    { id: "ai", label: arabicReview ? "منشئ الاستمارة" : "AI Builder", isCompleted: currentStep === "blueprint", isActive: currentStep === "ai-config" },
    { id: "blueprint", label: arabicReview ? "مراجعة الخطة" : "Review Plan", isCompleted: false, isActive: currentStep === "blueprint" },
    { id: "editor", label: arabicReview ? "المحرر المرئي" : "Visual Editor", isCompleted: false, isActive: false },
    { id: "publish", label: arabicReview ? "النشر" : "Publish", isCompleted: false, isActive: false },
  ];

  const wizardShellClass = "wizard-container";

  return (
    <div className="page-shell flex-col">
      <div className={cn("flex-1 flex flex-col min-w-0 transition-all duration-300", isSidebarOpen ? "pr-80" : "pr-12")}>
        <header className="app-header">
          <div className={cn(wizardShellClass, currentStep === "blueprint" ? "py-2" : "py-4")}>
            <AppBrandHeader />
          </div>
          <div className={cn(wizardShellClass, "border-t border-border/60", currentStep === "blueprint" ? "pb-3" : "pb-5")}>
            <Stepper steps={wizardSteps} language={reviewLanguage} />
          </div>
        </header>

        <main className={cn("flex-1", currentStep === "blueprint" ? "py-4" : "py-6 md:py-8", wizardShellClass)}>
          <AnimatePresence mode="wait">
            
            {/* STEP 1: METADATA */}
            {currentStep === "metadata" && (
              <motion.div
                key="metadata"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="grid grid-cols-1 lg:grid-cols-[1fr_minmax(260px,320px)] gap-8 items-start"
              >
                <Form {...form}>
                  <form
                    onSubmit={form.handleSubmit(handleMetadataSubmit)}
                    className="surface-panel p-6 md:p-8 space-y-6"
                  >
                    <div className="pb-2 border-b border-border/80">
                      <h1 className="text-2xl md:text-3xl font-display font-bold text-foreground mb-2">
                        Let&apos;s start with the basics
                      </h1>
                      <p className="text-muted-foreground">
                        Configure your survey details to get started.
                      </p>
                    </div>
                    
                    {/* Survey Name */}
                    <FormField
                      control={form.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-sm font-semibold text-foreground">Survey Name</FormLabel>
                          <FormControl>
                            <Input 
                              placeholder={selectedLanguage === "Bilingual" ? "Survey Name in English*" : "e.g. Employee Satisfaction Survey Q3"} 
                              className="input-field h-12"
                              {...field} 
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Arabic Name Field - Only show when Bilingual is selected */}
                    {selectedLanguage === "Bilingual" && (
                      <FormField
                        control={form.control}
                        name="nameArabic"
                        render={({ field }) => (
                          <FormItem>
                            <FormControl>
                              <Input 
                                placeholder="Survey Name in Arabic*" 
                                className="input-field h-12"
                                {...field} 
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}

                    {/* Survey Type */}
                    <FormField
                      control={form.control}
                      name="type"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-sm font-semibold text-foreground">Survey Type</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value} value={field.value}>
                            <FormControl>
                              <SelectTrigger className="input-field h-12">
                                <SelectValue placeholder="Select a survey type" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="general">General</SelectItem>
                              <SelectItem value="population">Population</SelectItem>
                              <SelectItem value="labor">Labor</SelectItem>
                              <SelectItem value="education">Education</SelectItem>
                              <SelectItem value="health">Health</SelectItem>
                              <SelectItem value="income_and_consumption">Income and Consumption</SelectItem>
                              <SelectItem value="social">Social</SelectItem>
                              <SelectItem value="justice_and_crime">Justice and Crime</SelectItem>
                              <SelectItem value="culture">Culture</SelectItem>
                              <SelectItem value="political_and_other_community_activities">Political and Other Community Activities</SelectItem>
                              <SelectItem value="economic">Economic</SelectItem>
                              <SelectItem value="business">Business</SelectItem>
                              <SelectItem value="agriculture">Agriculture</SelectItem>
                              <SelectItem value="energy">Energy</SelectItem>
                              <SelectItem value="transport">Transport</SelectItem>
                              <SelectItem value="tourism">Tourism</SelectItem>
                              <SelectItem value="financial_and_banking">Financial and Banking</SelectItem>
                              <SelectItem value="government">Government</SelectItem>
                              <SelectItem value="prices">Prices</SelectItem>
                              <SelectItem value="technology_and_science">Technology and Science</SelectItem>
                              <SelectItem value="environment">Environment</SelectItem>
                              <SelectItem value="regional">Regional</SelectItem>
                              <SelectItem value="multi_domain">Multi Domain</SelectItem>
                              <SelectItem value="happiness">Happiness</SelectItem>
                              <SelectItem value="online_research">Online Research</SelectItem>
                              <SelectItem value="human_resources">Human Resources</SelectItem>
                              <SelectItem value="events">Events</SelectItem>
                              <SelectItem value="community">Community</SelectItem>
                              <SelectItem value="demographics">Demographics</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Language Selection */}
                    <FormField
                      control={form.control}
                      name="language"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-sm font-semibold text-foreground flex items-center gap-2">
                            <Globe className="w-4 h-4 text-primary" /> Survey Language
                          </FormLabel>
                          <Select onValueChange={field.onChange} value={field.value}>
                            <FormControl>
                              <SelectTrigger className="input-field h-12 w-full">
                                <SelectValue placeholder="Select a language" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="English">English</SelectItem>
                              <SelectItem value="Arabic">Arabic</SelectItem>
                              <SelectItem value="Bilingual">Bilingual</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {/* Collection Mode */}
                    <FormField
                      control={form.control}
                      name="collectionMode"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-sm font-semibold text-foreground mb-3 block">
                            Collection Mode
                          </FormLabel>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <CollectionModeCard
                              icon={Smartphone}
                              title="Field Survey"
                              description="Optimized for tablets and offline data collection by field agents."
                              selected={field.value === "field"}
                              onClick={() => field.onChange("field")}
                            />
                            <CollectionModeCard
                              icon={LinkIcon}
                              title="Web Link"
                              description="Standard web survey distributed via email, social media, or QR code."
                              selected={field.value === "web"}
                              onClick={() => field.onChange("web")}
                            />
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-foreground flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-primary" /> AI Model
                      </label>
                      <Select
                        value={selectedModel}
                        onValueChange={(value) => setSelectedModel(value as SurveyAiModel)}
                      >
                        <SelectTrigger className="input-field h-12 w-full max-w-xl">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="gpt-oss:20b">gpt-oss:20b</SelectItem>
                          <SelectItem value="qwen3:32b">qwen3:32b</SelectItem>
                          <SelectItem value="gpt-5.4-mini">gpt-5.4-mini</SelectItem>
                          <SelectItem value="gpt-5-mini">gpt-5-mini</SelectItem>
                          <SelectItem value="gpt-5.1-codex-mini">gpt-5.1-codex-mini</SelectItem>
                          <SelectItem value="gpt-5.3-codex">gpt-5.3-codex</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-sm text-muted-foreground">
                        Default: {DEFAULT_AI_MODEL}. Used when generating your survey plan.
                      </p>
                    </div>

                    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-border">
                      <Button type="button" variant="outline" className="btn-secondary" asChild>
                        <BaseLink href="/">Back</BaseLink>
                      </Button>
                      <Button
                        type="submit"
                        className="btn-primary h-12 px-8"
                        disabled={createSurvey.isPending || updateSurvey.isPending}
                      >
                        {(createSurvey.isPending || updateSurvey.isPending) ? (
                          <>
                            <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                            Saving...
                          </>
                        ) : (
                          <>
                            Save &amp; Continue
                            <ArrowRight className="ml-2 w-5 h-5" />
                          </>
                        )}
                      </Button>
                    </div>
                  </form>
                </Form>
                <ConfigAssistantPanel />
              </motion.div>
            )}

            {/* STEP 2: AI CONFIGURATION */}
            {currentStep === "ai-config" && (
              <motion.div
                key="ai-config"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="w-full space-y-6"
              >
                <div className="surface-panel p-6 md:p-8 border-l-4 border-l-primary">
                  <h2 className="text-2xl md:text-3xl font-display font-bold text-foreground mb-2 flex items-center gap-3">
                    <Wand2 className="w-7 h-7 text-primary" />
                    AI Survey Architect
                  </h2>
                  <p className="text-muted-foreground">
                    Describe your goals and we will build a professional survey structure for you.
                  </p>
                </div>

                <div className="surface-panel p-6 md:p-8 space-y-6">
                  {/* Example Prompts */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {[
                      "Employee engagement survey for tech startup",
                      "Post-event feedback for a medical conference",
                      "Product market fit for new coffee brand"
                    ].map((example) => (
                      <div 
                        key={example}
                        onClick={() => setAiPrompt(example)}
                        className="bg-card p-3 rounded-xl border border-dashed border-border hover:border-primary/50 cursor-pointer text-sm text-muted-foreground hover:text-primary hover:bg-brand-mint/30 transition-colors flex items-center gap-2"
                      >
                        <Lightbulb className="w-4 h-4 flex-shrink-0" />
                        {example}
                      </div>
                    ))}
                  </div>

                  {/* Prompt Input */}
                  <div className="space-y-3">
                    <label className="text-lg font-semibold text-foreground">
                      Prompt Description
                    </label>
                    {/* Textarea container with toggle inside */}
                    <div className="relative">
                      <Textarea 
                        placeholder="e.g. Create a customer satisfaction survey for a luxury hotel chain focusing on check-in experience, room cleanliness, and dining options." 
                        className="min-h-[160px] text-base p-5 rounded-xl border-border bg-card shadow-sm resize-none focus:ring-2 focus:ring-primary/25"
                        value={aiPrompt}
                        onChange={(e) => {
                          setAiPrompt(e.target.value);
                          setMemoryPreflight(null);
                        }}
                      />
                      {/* Prompt actions stay below the text area so they cannot cover its content. */}
                      {!showRephraseDialog && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <VoiceInputButton
                              languageHint={languageHintForVoice}
                              disabled={!isPromptEnabled}
                              onTranscript={(t) =>
                                setAiPrompt((prev) => (prev?.trim() ? `${prev.trim()}\n${t}` : t))
                              }
                            />
                            <SurveyMemorySuggestionButton
                              selectedIds={selectedMemoryIds}
                              onSelectedIdsChange={handleSelectedMemoryIdsChange}
                            />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (!isPromptEnabled || !aiPrompt.trim() || rephrasePrompt.isPending) {
                                  return;
                                }
                                handleRephraseClick();
                              }}
                              disabled={!isPromptEnabled || !aiPrompt.trim() || rephrasePrompt.isPending}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-primary hover:bg-primary/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
                              aria-label="Smart Rephrase"
                              title="Click to rephrase prompt"
                            >
                              {rephrasePrompt.isPending ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Sparkles className="w-4 h-4" />
                              )}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <Tooltip 
                              open={tooltipOpen} 
                              onOpenChange={setTooltipOpen}
                              delayDuration={200}
                            >
                              <TooltipTrigger 
                                asChild
                                onMouseEnter={() => setTooltipOpen(true)}
                                onMouseLeave={() => {
                                  setTimeout(() => setTooltipOpen(false), 1000);
                                }}
                              >
                                <span className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
                                  <Switch
                                    checked={isPromptEnabled}
                                    onCheckedChange={setIsPromptEnabled}
                                    id="prompt-toggle"
                                    aria-label="Planner mode"
                                  />
                                  <span className="text-xs font-medium text-muted-foreground">
                                    {isPromptEnabled ? "Planner mode" : "Fast mode"}
                                  </span>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent 
                                side="top" 
                                sideOffset={8}
                                className="z-50 border border-border bg-brand-navy text-white shadow-lg"
                                onMouseEnter={() => setTooltipOpen(true)}
                                onMouseLeave={() => {
                                  setTimeout(() => setTooltipOpen(false), 1000);
                                }}
                              >
                                <p className="font-semibold text-sm">{isPromptEnabled ? "planner mode" : "fast mode"}</p>
                              </TooltipContent>
                            </Tooltip>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                // Call the same handleGenerate function that the Generate button uses
                                handleGenerate();
                              }}
                              disabled={
                                (isPromptEnabled ? createSurveyPlan.isPending : generateSurveyFast.isPending) ||
                                !aiPrompt.trim().length
                              }
                              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                              aria-label="Generate"
                              title="Generate survey"
                            >
                              {(isPromptEnabled ? createSurveyPlan.isPending : generateSurveyFast.isPending) ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  Generating...
                                </>
                              ) : (
                                <>
                                  <Wand2 className="w-4 h-4" />
                                  Generate
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    
                    {/* Review settings — plan review + optional section (staged) review */}
                    {isPromptEnabled && (
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-border bg-card/70 px-4 py-3">
                        <label
                          htmlFor="review-plan-toggle"
                          className="flex items-center gap-2.5 cursor-pointer select-none"
                        >
                          <Switch
                            id="review-plan-toggle"
                            checked={reviewPlan || reviewStages}
                            onCheckedChange={(checked) => {
                              setReviewPlan(checked);
                              if (!checked) setReviewStages(false);
                            }}
                            disabled={reviewStages}
                          />
                          <span className="text-sm font-medium text-foreground">
                            Review plan
                          </span>
                        </label>
                        {(stagedReviewAvailable || reviewStages) && (
                          <label
                            htmlFor="review-stages-toggle"
                            className="flex items-center gap-2.5 cursor-pointer select-none"
                          >
                            <Switch
                              id="review-stages-toggle"
                              checked={reviewStages}
                              onCheckedChange={(checked) => {
                                setReviewStages(checked);
                                if (checked) setReviewPlan(true);
                              }}
                            />
                            <span className="text-sm font-medium text-foreground">
                              Review by section
                            </span>
                          </label>
                        )}
                      </div>
                    )}

                    {/* Attach File - File upload field */}
                    <div className="space-y-2">
                      <label className="text-lg font-semibold text-foreground flex items-center gap-2">
                        <Paperclip className="w-5 h-5 text-primary" /> Attach File
                      </label>
                      <div className="space-y-3">
                        {/* File input */}
                        <div className="flex items-center gap-3">
                          <label
                            htmlFor="file-upload"
                            className="flex items-center gap-2 px-4 py-2 border border-border rounded-xl bg-card hover:bg-brand-mint/40 hover:border-primary/50 cursor-pointer transition-colors text-sm font-medium"
                          >
                            <Paperclip className="w-4 h-4" />
                            Choose File
                          </label>
                          <Input
                            id="file-upload"
                            type="file"
                            onChange={handleFileChange}
                            className="hidden"
                            accept="*/*"
                          />
                          {attachedFile && (
                            <div className="flex items-center gap-2 flex-1">
                              <span className="text-sm text-muted-foreground flex items-center gap-2">
                                <Paperclip className="w-4 h-4" />
                                {attachedFile.name}
                                <span className="text-xs text-muted-foreground">
                                  ({(attachedFile.size / 1024).toFixed(2)} KB)
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={handleRemoveFile}
                                className="p-1 hover:bg-destructive/10 rounded-md transition-colors"
                                aria-label="Remove file"
                              >
                                <X className="w-4 h-4 text-destructive" />
                              </button>
                            </div>
                          )}
                        </div>
                        {/* Helper text */}
                        <p className="text-sm text-muted-foreground">
                          Upload a file to include its content with your survey. The file will be read as text and sent to the backend.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Generate Button - Now positioned below the textarea */}
                  {/* COMMENTED OUT: Generate button */}
                  {/* <div className="relative z-10">
                    <Button 
                      className="w-full btn-primary py-3 text-base shadow-md shadow-primary/20 cursor-pointer relative z-10" 
                      onClick={handleGenerate}
                      disabled={
                        (isPromptEnabled ? createSurveyPlan.isPending : generateSurveyFast.isPending) ||
                        !aiPrompt.trim().length
                      }
                      type="button"
                    >
                      {(isPromptEnabled ? createSurveyPlan.isPending : generateSurveyFast.isPending) ? (
                        <>Generating <span className="animate-pulse">...</span></>
                      ) : (
                        <>Generate <Wand2 className="ml-2 w-4 h-4" /></>
                      )}
                    </Button>
                  </div> */}

                  <div className="flex justify-start pt-2 border-t border-border">
                    <Button
                      type="button"
                      variant="outline"
                      className="btn-secondary"
                      onClick={() => setCurrentStep("metadata")}
                    >
                      Back
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}

            {/* STEP 3: BLUEPRINT REVIEW */}
            {currentStep === "blueprint" && blueprint && (
              <BlueprintReview
                key={threadId ?? "legacy-plan"}
                plan={blueprint}
                reviewLanguage={reviewLanguage}
                onReviewLanguageChange={language => {
                  if (threadId) setReviewLocale({ threadId, language });
                }}
                onApprove={handleBlueprintApprove}
                onReviseStructure={handleBlueprintRevision}
                prompt={aiPrompt}
                onRetry={() => setCurrentStep("ai-config")}
                onReject={isPlannerResponse(blueprint) && threadId ? handleBlueprintReject : undefined}
                threadId={threadId || undefined}
                isRejecting={rejectSurveyPlan.isPending}
                isApproving={approveSurveyPlan.isPending}
                attachedFile={attachedFile}
              />
            )}

          </AnimatePresence>
        </main>

      </div>

      <HistorySidebar isOpen={isSidebarOpen} onToggle={() => setIsSidebarOpen(!isSidebarOpen)} />

      <SurveyMemoryDecisionDialog
        preflight={memoryPreflight}
        busy={memoryContinuationBusy}
        onCancel={() => {
          setMemoryPreflight(null);
          handleSelectedMemoryIdsChange([]);
        }}
        onContinue={async (confirmedSuggestions, selectedMemoryIdsForRequest) => {
          if (!memoryPreflight) return;
          handleSelectedMemoryIdsChange(selectedMemoryIdsForRequest);
          await handleGenerate({
            preflight: memoryPreflight,
            promptSnapshot: memoryPromptSnapshot,
            confirmedSuggestions,
            selectedMemoryIds: selectedMemoryIdsForRequest,
          });
        }}
      />

      {/* Rephrase Dialog - Shows original vs rewritten prompt with notes */}
      <Dialog open={showRephraseDialog} onOpenChange={setShowRephraseDialog}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Smart Rephrase</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {/* Original Prompt Section - Always show */}
            <div className="p-4 bg-muted/50 rounded-lg">
              <p className="text-sm text-muted-foreground mb-2 font-semibold">Original Prompt:</p>
              <p className="text-base">{aiPrompt || "No prompt entered yet."}</p>
            </div>
            
            {/* Loading State */}
            {rephrasePrompt.isPending ? (
              <div className="flex flex-col items-center justify-center p-8 text-primary">
                <RefreshCw className="w-6 h-6 animate-spin mb-2" />
                <p>Rephrasing your prompt...</p>
              </div>
            ) : rephrasePrompt.data ? (
              <>
                {/* Rewritten Prompt Section - Only show when data is available */}
                <div className="p-4 bg-primary/5 border border-primary/20 rounded-lg">
                  <div className="flex justify-between items-center mb-2">
                    <p className="text-sm text-primary font-bold">Rewritten Prompt:</p>
                    <Badge variant="outline" className="text-primary border-primary">AI Enhanced</Badge>
                  </div>
                  <p className="text-base">
                    {rephrasePrompt.data.rewritten_prompt || rephrasePrompt.data.rephrased || aiPrompt}
                  </p>
                </div>
                
                {/* Rewrite Notes Section - Only show if notes are available */}
                {rephrasePrompt.data.rewrite_notes && Array.isArray(rephrasePrompt.data.rewrite_notes) && rephrasePrompt.data.rewrite_notes.length > 0 && (
                  <div className="info-banner">
                    <p className="text-sm text-blue-900 font-semibold mb-2">Improvements Made:</p>
                    <ul className="list-disc list-inside space-y-1">
                      {rephrasePrompt.data.rewrite_notes.map((note: string, index: number) => (
                        <li key={index} className="text-sm text-blue-800">{note}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowRephraseDialog(false)}>Cancel</Button>
            <Button 
              onClick={handleApplyRephrase} 
              disabled={rephrasePrompt.isPending || !rephrasePrompt.data}
              className="btn-primary"
            >
              {rephrasePrompt.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Applying...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 mr-2" />
                  Use Version
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
