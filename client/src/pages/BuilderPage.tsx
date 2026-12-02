import { useState, useEffect, useRef, useCallback } from "react";
import { RespondentPreview } from "@/components/RespondentPreview";
import { useRoute, useLocation } from "wouter";
import { ArrowLeft, Trash2, ArrowRight, History, MessageSquareText, Loader2, Sparkles, Check } from "lucide-react";
import { BaseLink } from "@/components/BaseLink";
import { withBasePath } from "@/lib/basePath";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { HistorySidebar } from "@/components/HistorySidebar";
import { VersionTimelinePanel } from "@/components/VersionTimelinePanel";
import { StoredUpdatePromptDialog } from "@/components/StoredUpdatePromptDialog";
import { QuestionCard } from "@/components/QuestionCard";
import {
  applyDocumentLocale,
  localeFromSurveyLanguage,
  resolveInitialDocumentLocale,
} from "@/lib/documentLocale";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useSurvey,
  useUpdateSurvey,
  useUpdateSurveyPlan,
  useDeleteQuestion,
  useDeletePage,
  useSurveyVersions,
  useSurveyWithQuestions,
  useRevertSurveyVersion,
  useApproveSurveyPlan,
  useGenerateQuestions,
} from "@/hooks/use-surveys";
import {
  getSurveyPlan,
  getSurveyWithQuestions,
  CONFIRMATION_TYPE_DESTRUCTIVE_TRANSFORMATION,
  type PendingDestructiveOperation,
} from "@/lib/plannerBackend";
import { convertSurveyResponseToStructure } from "@/lib/surveyStructureConverter";
import { UpdateCannotFinalizeError } from "@/lib/updateCannotFinalizeError";
import { StagedReviewConflictError } from "@/lib/stagedReviewError";
import {
  loadStagedMeta,
  moduleActionScope,
  moduleApprovalForSection,
  moduleStatusLabel,
  saveStagedMeta,
  stagedMetaFromPlan,
  mergeStagedStructure,
  type StagedPlanFields,
} from "@/lib/stagedReview";
import type { ModuleApprovalEntry } from "@shared/routes";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbSeparator,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { getText, getTextArray, getUserLanguagePreference, getBothLanguages, getBothLanguagesArray, shouldUseBilingual, isBilingualContent } from "@/lib/bilingual";
import { VoiceInputButton } from "@/components/VoiceInputButton";

/**
 * BuilderPage - Visual editor for survey structure
 * 
 * Displays generated survey questions with interactive components.
 * Shows questions grouped by sections/pages with tabbed page navigation.
 */
export default function BuilderPage() {
  const [, params] = useRoute("/survey_builder/builder/:id");
  const [, setLocation] = useLocation();
  const surveyId = params?.id ? Number(params.id) : null;
  
  // ALWAYS log when component renders - this will help verify console is working
  console.log("🚀 BuilderPage rendered", { surveyId, timestamp: new Date().toISOString() });
  const { toast } = useToast();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isVersionPanelOpen, setIsVersionPanelOpen] = useState(false);
  const [activePageTab, setActivePageTab] = useState("0");

  // Version history: selectedVersion undefined => viewing active/latest; number => viewing historical
  const [selectedVersion, setSelectedVersion] = useState<number | undefined>(() => {
    if (typeof window === "undefined") return undefined;
    const v = new URLSearchParams(window.location.search).get("version");
    return v ? parseInt(v, 10) : undefined;
  });
  const [threadId, setThreadId] = useState<string | null>(null);

  // Sync selectedVersion with URL for refresh/share/back-forward
  const updateVersionInUrl = useCallback((v: number | undefined) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (v !== undefined) {
      url.searchParams.set("version", String(v));
    } else {
      url.searchParams.delete("version");
    }
    window.history.replaceState({}, "", url.toString());
  }, []);

  // Listen for popstate (back/forward) to sync selectedVersion from URL
  useEffect(() => {
    const handlePopState = () => {
      const v = new URLSearchParams(window.location.search).get("version");
      setSelectedVersion(v ? parseInt(v, 10) : undefined);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // State for delete confirmation dialog - stores page id (for API) and section index (for display/fallback)
  const [pageToDelete, setPageToDelete] = useState<{ pageId?: string; sectionIdx: number } | null>(null);
  // Local state for structure to enable immediate UI updates
  const [localStructure, setLocalStructure] = useState<any>(null);
  // Ref to track previous structure to avoid unnecessary updates
  const prevStructureRef = useRef<string>("");
  // Ref to track if we've manually updated the structure (to prevent overwriting)
  const manualUpdateRef = useRef<boolean>(false);
  // Guard against double-submit (Enter repeat / rapid clicks)
  const submitEditInFlightRef = useRef<boolean>(false);
  // State for edit input value
  const [editInputValue, setEditInputValue] = useState<string>("");
  // Update-request selection only; intentionally not persisted with the survey.
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
  // State to track if thread_id is available (for enabling/disabling edit feature)
  const [hasThreadId, setHasThreadId] = useState<boolean>(false);
  // State to track which question is being deleted (by spec_id)
  const [deletingSpecId, setDeletingSpecId] = useState<string | null>(null);
  // State for question-level deletion protection when a single question is used in rules
  const [pendingQuestionDelete, setPendingQuestionDelete] = useState<{
    threadId: string;
    specId: string;
    version?: number;
    message: string;
    affected_spec_ids: string[];
    affected_rules: Array<Record<string, unknown>>;
  } | null>(null);
  // Deletion protection: when update is blocked, store pending request for "Delete anyway" retry
  const [pendingDeletionConfirm, setPendingDeletionConfirm] = useState<{
    threadId: string;
    update_instructions: string;
    message: string;
    affected_spec_ids: string[];
    affected_rules: Array<Record<string, unknown>>;
    version?: number;
    selected_memory_ids: string[];
  } | null>(null);
  // Destructive question-type change: published survey conversion requires confirm_destructive
  const [pendingConversionConfirm, setPendingConversionConfirm] = useState<{
    threadId: string;
    update_instructions: string;
    message: string;
    pending_operation: PendingDestructiveOperation | null;
    version?: number;
    selected_memory_ids: string[];
  } | null>(null);
  /** Version to revert to - when set, show confirmation dialog */
  const [pendingRevertVersion, setPendingRevertVersion] = useState<number | null>(null);
  /** Header "View stored prompt" dialog: which planner version to fetch (null = closed) */
  const [headerStoredPromptVersion, setHeaderStoredPromptVersion] = useState<number | null>(null);

  // Staged (section) review — server-owned module_approvals synced from GET plan
  const [isStagedReview, setIsStagedReview] = useState(false);
  const [reviewModeLoaded, setReviewModeLoaded] = useState(false);
  const [stagedPlan, setStagedPlan] = useState<StagedPlanFields | null>(null);
  const [moduleApprovals, setModuleApprovals] = useState<Record<string, ModuleApprovalEntry>>({});
  const [generatingModuleId, setGeneratingModuleId] = useState<string | null>(null);
  const [approvingModuleId, setApprovingModuleId] = useState<string | null>(null);

  const queryClient = useQueryClient();

  // Fetch survey data
  const { data: survey, isLoading } = useSurvey(surveyId);
  const updateSurvey = useUpdateSurvey();
  const updateSurveyPlan = useUpdateSurveyPlan();
  const deleteQuestion = useDeleteQuestion();
  const deletePageMutation = useDeletePage();
  const revertVersionMutation = useRevertSurveyVersion();
  const approveSurveyPlan = useApproveSurveyPlan({ showSuccessToast: true });
  const generateQuestions = useGenerateQuestions();

  // Version timeline and survey-with-questions (when threadId exists)
  const { data: versionsData, isLoading: versionsLoading, error: versionsError } = useSurveyVersions(threadId);
  const historyEntry = versionsData?.timeline.find(item => item.version === selectedVersion);
  const isViewingHistorical = selectedVersion !== undefined && selectedVersion !== versionsData?.active_version;
  const isHistoricalDraft = isViewingHistorical && historyEntry?.has_plan && !historyEntry.has_questions;
  const { data: historicalPlan, isPending: historicalPlanLoading } = useQuery({
    queryKey: ["/api/upsert-survey/survey-plan", threadId, "historical-plan", selectedVersion],
    enabled: Boolean(threadId) && Boolean(isHistoricalDraft),
    queryFn: () => getSurveyPlan(threadId!, selectedVersion),
  });
  const { data: surveyApiData, isLoading: surveyApiLoading } =
    useSurveyWithQuestions(isHistoricalDraft ? null : threadId, selectedVersion);
  
  // Debug: Log survey data when it loads
  useEffect(() => {
    if (survey) {
      console.log("🔍 Survey loaded in BuilderPage:", {
        id: survey.id,
        name: survey.name,
        language: survey.language,
        hasStructure: !!survey.structure,
        structureType: typeof survey.structure,
        structureSectionsCount: survey.structure?.sections?.length || 0,
      });
    }
  }, [survey]);

  // Load threadId from localStorage when surveyId changes
  useEffect(() => {
    let tid: string | null = null;
    setReviewModeLoaded(false);
    if (surveyId) {
      try {
        tid = localStorage.getItem(`survey_${surveyId}_thread_id`);
        if (!tid) tid = localStorage.getItem("current_thread_id");
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
      const cached = loadStagedMeta(surveyId);
      if (cached?.review_stages) {
        setIsStagedReview(true);
        if (cached.module_approvals) setModuleApprovals(cached.module_approvals);
      }
    }
    setThreadId(tid);
    setHasThreadId(!!tid);
    setSelectedMemoryIds([]);
  }, [surveyId]);

  /** Refresh server-owned staged review fields from GET plan; optionally stamp entity_level on sections. */
  const refreshStagedPlan = useCallback(
    async (opts?: { mergeEntityLevels?: boolean }) => {
      if (!threadId) return null;
      try {
        const planResponse = await getSurveyPlan(threadId);
        const plan = planResponse.plan;
        setReviewModeLoaded(true);
        if (!plan?.review_stages) {
          setIsStagedReview(false);
          return planResponse;
        }
        setIsStagedReview(true);
        setStagedPlan(plan);
        const approvals = plan.module_approvals ?? {};
        setModuleApprovals(approvals);
        if (surveyId) {
          saveStagedMeta(surveyId, stagedMetaFromPlan(plan));
        }
        if (opts?.mergeEntityLevels !== false) {
          setLocalStructure((prev: any) => {
            if (!prev?.sections || !plan.pages) {
              if (!prev) return prev;
              return {
                ...prev,
                review_stages: true,
                generation_stage: plan.generation_stage,
                module_approvals: approvals,
              };
            }
            const pages = plan.pages;
            const nextSections = prev.sections.map((section: any, idx: number) => {
              const page =
                pages.find((p: any) => p.id && section.id && p.id === section.id) ||
                pages.find(
                  (p: any) =>
                    p.entity_level &&
                    section.entity_level &&
                    p.entity_level === section.entity_level,
                ) ||
                pages[idx];
              if (!page) return section;
              return {
                ...section,
                id: section.id ?? page.id,
                entity_level: section.entity_level ?? page.entity_level,
              };
            });
            const next = {
              ...prev,
              sections: nextSections,
              review_stages: true,
              generation_stage: plan.generation_stage,
              module_approvals: approvals,
            };
            if (surveyId) {
              try {
                localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(next));
              } catch {
                /* ignore */
              }
            }
            return next;
          });
        }
        return planResponse;
      } catch (e) {
        console.warn("Failed to refresh staged plan:", e);
        return null;
      }
    },
    [threadId, surveyId],
  );

  // Sync staged module approvals when Builder opens with a planner thread
  useEffect(() => {
    if (!threadId) return;
    void refreshStagedPlan();
  }, [threadId, refreshStagedPlan]);

  // Apply API survey data to localStructure when it arrives (from useSurveyWithQuestions)
  // Stored-update prompt API needs a concrete version: URL/history selection, else active from timeline
  const promptVersionForCurrentView =
    selectedVersion ?? versionsData?.active_version ?? null;
  const canOpenStoredPromptFromHeader =
    Boolean(threadId) &&
    promptVersionForCurrentView != null &&
    (selectedVersion != null || versionsData != null);
  useEffect(() => {
    if (!threadId || !surveyApiData || isViewingHistorical) return;

    const updatedStructure = convertSurveyResponseToStructure(surveyApiData);
    if (!updatedStructure?.sections) return;

    manualUpdateRef.current = true;
    setLocalStructure(updatedStructure);
    prevStructureRef.current = JSON.stringify(updatedStructure);

    if (survey?.id) {
      updateSurvey.mutateAsync({ id: survey.id, structure: updatedStructure }).catch((e) =>
        console.warn("Failed to update survey structure:", e)
      );
    }
    if (surveyId) {
      localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
    }

    setTimeout(() => {
      manualUpdateRef.current = false;
    }, 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, surveyApiData, isViewingHistorical, survey?.id, surveyId]);

  // Extract survey structure - check both API response and localStorage fallback
  // Use local structure if available, otherwise use survey structure
  useEffect(() => {
    // Don't overwrite if we've manually updated the structure
    if (manualUpdateRef.current) {
      console.log("⏭️ Skipping structure sync - manual update in progress");
      return;
    }

    let structure = survey?.structure;
    if (!structure && surveyId) {
      // Fallback to localStorage for mock mode
      try {
        const stored = localStorage.getItem(`survey_${surveyId}_structure`);
        if (stored) {
          structure = JSON.parse(stored);
        }
      } catch (e) {
        console.warn("Failed to read from localStorage:", e);
      }
    }
    // Only update local structure if it's different from the previous one
    // This prevents overwriting local changes with stale API data
    if (structure) {
      // Debug: Log the structure format when loading
      if (structure.sections && structure.sections[0]?.questions?.[0]) {
        console.log("🔍 Structure loaded in BuilderPage:", {
          firstQuestionText: structure.sections[0].questions[0].text,
          firstQuestionTextType: typeof structure.sections[0].questions[0].text,
          firstQuestionIsBilingual: typeof structure.sections[0].questions[0].text === 'object' && structure.sections[0].questions[0].text !== null && 'en' in structure.sections[0].questions[0].text,
          firstOption: structure.sections[0].questions[0].options?.[0],
          firstOptionType: typeof structure.sections[0].questions[0].options?.[0],
          firstOptionIsBilingual: typeof structure.sections[0].questions[0].options?.[0] === 'object' && structure.sections[0].questions[0].options?.[0] !== null && 'en' in structure.sections[0].questions[0].options?.[0],
        });
      }
      const structureStr = JSON.stringify(structure);
      if (structureStr !== prevStructureRef.current) {
        console.log("🔄 Syncing structure from survey data");
        prevStructureRef.current = structureStr;
        setLocalStructure(structure);
      }
    }
  }, [survey?.structure, surveyId]);

  // Use local structure if available, otherwise fallback to survey structure
  const rawStructure = isViewingHistorical
    ? surveyApiData && convertSurveyResponseToStructure(surveyApiData)
    : localStructure || survey?.structure;
  const structure = !isViewingHistorical && isStagedReview && stagedPlan
    ? mergeStagedStructure(rawStructure, stagedPlan)
    : rawStructure;
  const sections = structure?.sections || [];

  // Treat structure.review_stages as staged even before GET plan returns
  useEffect(() => {
    if (!isViewingHistorical && structure?.review_stages === true) {
      setIsStagedReview(true);
      if (structure.module_approvals && typeof structure.module_approvals === "object") {
        setModuleApprovals(structure.module_approvals);
      }
    }
  }, [isViewingHistorical, structure?.review_stages, structure?.module_approvals]);

  // Keep active page tab in range when pages are added/removed
  useEffect(() => {
    if (sections.length === 0) return;
    const idx = parseInt(activePageTab, 10);
    if (Number.isNaN(idx) || idx < 0 || idx >= sections.length) {
      setActivePageTab(String(Math.max(0, sections.length - 1)));
    }
  }, [sections.length, activePageTab]);

  // Get user language preference from survey language
  const userLang = getUserLanguagePreference(survey?.language || "English");
  const languageHintForVoice = survey?.language === "Arabic" ? "ar" : survey?.language === "Bilingual" ? "both" : "en";

  // Keep document direction aligned with survey language on builder route.
  useEffect(() => {
    if (survey?.language) {
      applyDocumentLocale(localeFromSurveyLanguage(survey.language));
      return;
    }
    applyDocumentLocale(resolveInitialDocumentLocale(), { persist: false });
  }, [survey?.language]);
  
  // Check if survey is bilingual - check both the language field AND the actual content
  // This handles cases where survey language is "English" but content is actually bilingual
  const surveyLanguageBilingual = shouldUseBilingual(survey?.language || "English");
  // Also check if the content itself is bilingual (even if survey language says "English")
  const firstQuestionText = sections.length > 0 && sections[0]?.questions?.[0]?.text;
  const contentIsBilingual = firstQuestionText ? isBilingualContent(firstQuestionText) : false;
  const isBilingual = surveyLanguageBilingual || contentIsBilingual;
  
  // Debug: Log bilingual detection
  console.log("🔍 Bilingual detection:", {
    surveyLanguage: survey?.language,
    surveyLanguageBilingual,
    firstQuestionText: typeof firstQuestionText === 'string' 
      ? firstQuestionText.substring(0, 100)
      : (typeof firstQuestionText === 'object' && firstQuestionText !== null && 'en' in firstQuestionText)
        ? `${firstQuestionText.en} / ${firstQuestionText.ar}`.substring(0, 100)
        : String(firstQuestionText || ''),
    contentIsBilingual,
    isBilingual,
  });
  
  // Debug: Log survey language and bilingual status
  if (survey) {
    console.log("🔍 Survey language check:", {
      surveyLanguage: survey.language,
      isBilingual: isBilingual,
      userLang: userLang,
      hasStructure: !!structure,
      sectionsCount: structure?.sections?.length || 0,
    });
  }

  // Calculate total questions across all sections
  const totalQuestions = sections.reduce((sum: number, section: any) => sum + section.questions.length, 0);

  const mapRenderedQuestions = (questions: any[]) =>
    (Array.isArray(questions) ? questions : []).map((q: any) => ({
      text: q.question_text || q.text || q.intent || "",
      type: q.question_type || q.type || "text",
      options: Array.isArray(q.options) ? q.options : undefined,
      required: q.required,
      spec_id: q.spec_id,
      scale: q.scale,
      validation: q.validation,
      skip_logic: q.skip_logic,
    }));

  /** Generate questions for one staged module/section. */
  const handleGenerateSection = async (section: any, sectionIdx: number) => {
    const moduleId = section?.entity_level;
    if (!threadId || !moduleId) {
      toast({
        title: "Cannot generate",
        description: "This section is missing a server module id. Refresh the plan and try again.",
        variant: "destructive",
      });
      return;
    }
    setGeneratingModuleId(moduleId);
    try {
      const approval = moduleApprovalForSection(moduleApprovals, moduleId);
      const force = approval?.status === "approved";
      const result = await generateQuestions.mutateAsync({
        thread_id: threadId,
        module_id: moduleId,
        generation_scope: "module",
        ...(force ? { force_regenerate: true } : {}),
      });
      const rendered = result.rendered_pages || [];
      const match =
        rendered.find((p: any) => p.entity_level === moduleId) ||
        rendered.find((p: any) => p.id && section.id && p.id === section.id) ||
        rendered[0];
      if (!match) {
        toast({
          title: "No questions returned",
          description: "The generate call succeeded but returned no pages for this section.",
          variant: "destructive",
        });
        return;
      }
      manualUpdateRef.current = true;
      setLocalStructure((prev: any) => {
        const base = prev || structure;
        if (!base?.sections) return prev;
        const nextSections = base.sections.map((s: any, idx: number) => {
          if (idx !== sectionIdx) return s;
          return {
            ...s,
            id: s.id ?? match.id,
            entity_level: s.entity_level ?? moduleId,
            title: match.title ?? match.name ?? s.title,
            questions: mapRenderedQuestions(match.questions),
          };
        });
        const next = {
          ...base,
          sections: nextSections,
          review_stages: true,
        };
        if (surveyId) {
          try {
            localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(next));
          } catch {
            /* ignore */
          }
        }
        if (survey?.id) {
          updateSurvey.mutateAsync({ id: survey.id, structure: next }).catch(() => {});
        }
        return next;
      });
      setTimeout(() => {
        manualUpdateRef.current = false;
      }, 1000);
      await refreshStagedPlan({ mergeEntityLevels: true });
      toast({
        title: "Questions generated",
        description: `Section “${getText(section.title, userLang) || moduleId}” is ready to review.`,
      });
    } catch (error) {
      if (error instanceof StagedReviewConflictError) {
        await refreshStagedPlan();
        toast({
          title: "Generate blocked",
          description: error.message,
          variant: "destructive",
        });
        return;
      }
      // Hook already toasts generic failures
    } finally {
      setGeneratingModuleId(null);
    }
  };

  /** Approve one staged module/section with optional fingerprint concurrency check. */
  const handleApproveSection = async (section: any) => {
    const moduleId = section?.entity_level;
    if (!threadId || !moduleId) {
      toast({
        title: "Cannot approve",
        description: "This section is missing a server module id. Refresh the plan and try again.",
        variant: "destructive",
      });
      return;
    }
    const approval = moduleApprovalForSection(moduleApprovals, moduleId);
    setApprovingModuleId(moduleId);
    try {
      await approveSurveyPlan.mutateAsync({
        thread_id: threadId,
        approve_stage: "module",
        module_id: moduleId,
        ...(approval?.content_fingerprint
          ? { expected_content_fingerprint: approval.content_fingerprint }
          : {}),
      });
      await refreshStagedPlan();
    } catch (error) {
      // Hook toasts; always refresh so invalidated / stale status is visible.
      if (error instanceof StagedReviewConflictError) {
        await refreshStagedPlan();
        if (error.isStaleModuleApproval) {
          // Approval metadata and the visible content must refresh together.
          // Never approve the old text again with a newly fetched fingerprint.
          const latest = await getSurveyWithQuestions(threadId);
          const refreshed = convertSurveyResponseToStructure(latest);
          if (refreshed) setLocalStructure(refreshed);
          toast({
            title: "Section changed",
            description: "The latest saved questions have been loaded. Review them before approving again.",
            variant: "destructive",
          });
        }
      }
    } finally {
      setApprovingModuleId(null);
    }
  };

  /**
   * Handle page deletion - calls the delete page API
   * Deletes a page from the survey plan and updates the structure
   */
  const handleDeletePage = async () => {
    if (pageToDelete === null || !surveyId || !structure) return;

    const sectionIdx = pageToDelete.sectionIdx;

    // Get thread_id from localStorage (stored when survey is generated)
    let threadId: string | null = null;
    if (surveyId) {
      try {
        const storedThreadId = localStorage.getItem(`survey_${surveyId}_thread_id`);
        if (storedThreadId) {
          threadId = storedThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    // If not found in survey-specific storage, try general storage
    if (!threadId) {
      try {
        const generalThreadId = localStorage.getItem("current_thread_id");
        if (generalThreadId) {
          threadId = generalThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    // If thread_id is available and we have page id, use the planner API
    // API requires page id (UUID), not page number - use id from rendered_pages/survey.pages
    if (threadId && pageToDelete.pageId) {
      try {
        const result = await deletePageMutation.mutateAsync({
          thread_id: threadId,
          page_id: pageToDelete.pageId,
        });

        // After successful deletion, fetch the latest survey data from the API
        console.log("🔄 Fetching latest survey data after page deletion...");
        let latestResponse: any = null;
        try {
          latestResponse = await getSurveyWithQuestions(threadId, undefined);
        } catch (error) {
          console.warn("⚠️ Failed to fetch latest survey data:", error);
          // Continue with fallback to delete API response
        }

        if (latestResponse && latestResponse.survey?.pages) {
          // Convert survey.pages format to structure (preserve page id for delete API)
          const updatedStructure = {
            sections: latestResponse.survey.pages.map((page: any) => {
              const pageName = page.title ?? page.name ?? page.id;
              const pageTitle = typeof pageName === 'object' && pageName !== null && ('en' in pageName || 'ar' in pageName)
                ? pageName
                : typeof pageName === 'string' ? pageName : 'Untitled Page';

              const questions = (page.controls || []).map((control: any) => {
                const label = control.label || {};
                let questionText: string | { en: string; ar: string };

                if (typeof label === 'string') {
                  questionText = label;
                } else if (typeof label === 'object' && label !== null) {
                  // Check if it's bilingual (has both en and ar)
                  if ('en' in label && 'ar' in label && label.en && label.ar) {
                    // Full bilingual object
                    questionText = { en: label.en, ar: label.ar };
                  } else if ('en' in label && label.en) {
                    // English-only object - convert to string
                    questionText = label.en;
                  } else if ('ar' in label && label.ar) {
                    // Arabic-only
                    questionText = label.ar;
                  } else {
                    questionText = '';
                  }
                } else {
                  questionText = '';
                }

                const questionType = control.type || 'text';

                let options: any[] | undefined = undefined;
                if (control.settings?.props?.options && Array.isArray(control.settings.props.options)) {
                  options = control.settings.props.options.map((opt: any) => {
                    const optLabel = opt.label || opt.text || '';

                    if (typeof optLabel === 'string') {
                      return optLabel;
                    } else if (typeof optLabel === 'object' && optLabel !== null) {
                      // Check if it's bilingual (has both en and ar)
                      if ('en' in optLabel && 'ar' in optLabel && optLabel.en && optLabel.ar) {
                        // Full bilingual object
                        return { en: optLabel.en, ar: optLabel.ar };
                      } else if ('en' in optLabel && optLabel.en) {
                        // English-only - convert to string
                        return optLabel.en;
                      } else if ('ar' in optLabel && optLabel.ar) {
                        // Arabic-only
                        return optLabel.ar;
                      }
                    }
                    return String(optLabel || '');
                  });
                }

                let scale: any = undefined;
                if (control.settings?.props?.scale) {
                  scale = {
                    min: control.settings.props.scale.min,
                    max: control.settings.props.scale.max,
                    labels: control.settings.props.scale.labels ? {
                      min: control.settings.props.scale.labels.min,
                      max: control.settings.props.scale.labels.max,
                    } : undefined,
                  };
                }

                const validation = control.settings?.validations || {};

                return {
                  text: questionText,
                  type: questionType,
                  options: options,
                  spec_id: control.id || control.spec_id,
                  required: validation.required || false,
                  validation: validation,
                  skip_logic: control.skip_logic,
                  scale: scale,
                };
              });

              return {
                id: page.id,
                title: pageTitle,
                questions: questions,
              };
            }),
          };

          // Mark that we're doing a manual update to prevent useEffect from overwriting
          manualUpdateRef.current = true;

          // Update local structure immediately for responsive UI
          setLocalStructure(updatedStructure);
          prevStructureRef.current = JSON.stringify(updatedStructure);

          // Update via API if available
          if (survey?.id) {
            await updateSurvey.mutateAsync({
              id: survey.id,
              structure: updatedStructure,
            });
          }

          // Also update localStorage as fallback
          if (surveyId) {
            localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
          }

          // Reset manual update flag after a short delay
          setTimeout(() => {
            manualUpdateRef.current = false;
          }, 1000);
        } else if (result.rendered_pages) {
          // Fallback: Use the delete API response if latest fetch fails
          console.log("⚠️ Using delete API response as fallback");
          const updatedStructure = {
            sections: result.rendered_pages.map((page: any) => ({
              id: page.id,
              title: page.title ?? page.name,
              questions: page.questions.map((q: any) => ({
                text: q.question_text,
                type: q.question_type,
                options: q.options || [],
                spec_id: q.spec_id,
                required: q.required,
                validation: q.validation,
                skip_logic: q.skip_logic,
                scale: q.scale,
              })),
            })),
          };

          setLocalStructure(updatedStructure);
          prevStructureRef.current = JSON.stringify(updatedStructure);

          if (survey?.id) {
            await updateSurvey.mutateAsync({
              id: survey.id,
              structure: updatedStructure,
            });
          }

          if (surveyId) {
            localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
          }
        } else {
          // If both latest fetch and delete response don't have data, just show success
          // The page will reload on next visit and fetch the latest data
          console.log("ℹ️ No structure data available from API - survey will reload on next visit");
        }

        // Show success message
        toast({
          title: "Page deleted",
          description: getText(result.status?.message as any, userLang) || `Page ${sectionIdx + 1} has been deleted successfully.`,
        });

        // Close dialog
        setPageToDelete(null);
      } catch (error) {
        // Error handling is done by the hook, but we can add additional logging
        console.error("Failed to delete page:", error);
        // Close dialog even on error
        setPageToDelete(null);
      }
    } else if (threadId && !pageToDelete.pageId) {
      // Have thread_id but no page id - need to refresh to get ids from API
      toast({
        title: "Cannot delete",
        description: "Page id not available. Please refresh the page and try again.",
        variant: "destructive",
      });
      setPageToDelete(null);
    } else {
      // Fallback to local deletion if thread_id or page_id is not available
      // Create new sections array without the deleted page (use section index)
      const newSections = sections.filter((_: any, idx: number) => idx !== sectionIdx);
      
      // Create updated structure
      const updatedStructure = {
        ...structure,
        sections: newSections
      };

      // Update local state immediately for responsive UI
      setLocalStructure(updatedStructure);
      // Update ref to prevent overwriting with stale API data
      prevStructureRef.current = JSON.stringify(updatedStructure);

      try {
        // Update via API if available
        if (survey?.id) {
          await updateSurvey.mutateAsync({
            id: survey.id,
            structure: updatedStructure
          });
        }

        // Also update localStorage as fallback
        if (surveyId) {
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
        }

        toast({
          title: "Page deleted",
          description: `Page ${sectionIdx + 1} has been removed from the survey.`,
        });

        // Close dialog
        setPageToDelete(null);
      } catch (error) {
        console.error("Failed to delete page:", error);
        // Revert local state on error
        setLocalStructure(structure);
        toast({
          title: "Error",
          description: "Failed to delete page. Please try again.",
          variant: "destructive",
        });
      }
    }
  };

  /**
   * Handle question deletion - calls the delete question API.
   * Deletes a question from the survey plan and updates the structure.
   * When backend reports deletion protection (question used in rules),
   * we show a confirmation dialog and, on confirm, retry with confirm_deletion=true.
   */
  const handleDeleteQuestion = async (spec_id: string, forceDelete: boolean = false) => {
    if (!spec_id) {
      toast({
        title: "Error",
        description: "Question spec_id is required for deletion.",
        variant: "destructive",
      });
      return;
    }

    // Set the deleting spec_id to show loader only on this question
    setDeletingSpecId(spec_id);

    // Get thread_id from localStorage (stored when survey is generated)
    let threadId: string | null = null;
    if (surveyId) {
      try {
        const storedThreadId = localStorage.getItem(`survey_${surveyId}_thread_id`);
        if (storedThreadId) {
          threadId = storedThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    // If not found in survey-specific storage, try general storage
    if (!threadId) {
      try {
        const generalThreadId = localStorage.getItem("current_thread_id");
        if (generalThreadId) {
          threadId = generalThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    if (!threadId) {
      setDeletingSpecId(null); // Clear deleting state on error
      toast({
        title: "Delete not available",
        description: "This survey was generated using fast mode (without planner API). The delete feature only works for surveys generated with the planner API (toggle ON in config page).",
        variant: "destructive",
      });
      return;
    }

    try {
      // Call the delete API.
      // Safe default: do not send confirm_deletion unless user explicitly confirmed.
      const result = await deleteQuestion.mutateAsync({
        thread_id: threadId,
        spec_id,
        confirm_deletion: forceDelete ? true : undefined,
        version: selectedVersion,
      });

      // Deletion protection: question is referenced by rules, user must confirm and retry.
      if (result.blocked === true && result.requires_confirmation === true) {
        const protectionMessage =
          getText((result.deletion_protection?.message ?? result.message) as any, userLang) ||
          "This question is used in rules. Confirm deletion to proceed.";

        setPendingQuestionDelete({
          threadId,
          specId: spec_id,
          version: selectedVersion,
          message: protectionMessage,
          affected_spec_ids: result.deletion_protection?.affected_spec_ids ?? [spec_id],
          affected_rules: result.deletion_protection?.affected_rules ?? [],
        });
        setDeletingSpecId(null);
        return;
      }

      // After successful deletion, fetch the latest survey data from the API
      console.log("🔄 Fetching latest survey data after deletion...");
      let latestResponse: any = null;
      try {
        latestResponse = await getSurveyWithQuestions(threadId, undefined);
      } catch (error) {
        console.warn("⚠️ Failed to fetch latest survey data:", error);
        // Continue with fallback to delete API response
      }

      if (latestResponse && latestResponse.survey?.pages) {
        // Convert survey.pages format to structure
        const updatedStructure = {
          sections: latestResponse.survey.pages.map((page: any) => {
            const pageName = page.name || page.title || page.id;
            const pageTitle = typeof pageName === 'object' && pageName !== null && ('en' in pageName || 'ar' in pageName)
              ? pageName
              : typeof pageName === 'string' ? pageName : 'Untitled Page';

            const questions = (page.controls || []).map((control: any) => {
              const label = control.label || {};
              let questionText: string | { en: string; ar: string };

              if (typeof label === 'string') {
                // Simple string label
                questionText = label;
              } else if (typeof label === 'object' && label !== null) {
                // Check if it's bilingual (has both en and ar)
                if ('en' in label && 'ar' in label && label.en && label.ar) {
                  // Full bilingual object
                  questionText = { en: label.en, ar: label.ar };
                } else if ('en' in label && label.en) {
                  // English-only object - convert to string for non-bilingual surveys
                  questionText = label.en;
                } else if ('ar' in label && label.ar) {
                  // Arabic-only (unlikely but handle it)
                  questionText = label.ar;
                } else {
                  questionText = '';
                }
              } else {
                questionText = '';
              }

              const questionType = control.type || 'text';

              let options: any[] | undefined = undefined;
              if (control.settings?.props?.options && Array.isArray(control.settings.props.options)) {
                options = control.settings.props.options.map((opt: any) => {
                  const optLabel = opt.label || opt.text || '';

                  if (typeof optLabel === 'string') {
                    return optLabel;
                  } else if (typeof optLabel === 'object' && optLabel !== null) {
                    // Check if it's bilingual (has both en and ar)
                    if ('en' in optLabel && 'ar' in optLabel && optLabel.en && optLabel.ar) {
                      // Full bilingual object
                      return { en: optLabel.en, ar: optLabel.ar };
                    } else if ('en' in optLabel && optLabel.en) {
                      // English-only - convert to string
                      return optLabel.en;
                    } else if ('ar' in optLabel && optLabel.ar) {
                      // Arabic-only
                      return optLabel.ar;
                    }
                  }
                  return String(optLabel || '');
                });
              }

              let scale: any = undefined;
              if (control.settings?.props?.scale) {
                scale = {
                  min: control.settings.props.scale.min,
                  max: control.settings.props.scale.max,
                  labels: control.settings.props.scale.labels ? {
                    min: control.settings.props.scale.labels.min,
                    max: control.settings.props.scale.labels.max,
                  } : undefined,
                };
              }

              const validation = control.settings?.validations || {};

              return {
                text: questionText,
                type: questionType,
                options: options,
                spec_id: control.id || control.spec_id,
                required: validation.required || false,
                validation: validation,
                skip_logic: control.skip_logic,
                scale: scale,
              };
            });

            return {
              id: page.id,
              title: pageTitle,
              questions: questions,
            };
          }),
        };

        // Mark that we're doing a manual update to prevent useEffect from overwriting
        manualUpdateRef.current = true;

        // Update local structure immediately for responsive UI
        setLocalStructure(updatedStructure);
        prevStructureRef.current = JSON.stringify(updatedStructure);

        // Update via API if available
        if (survey?.id) {
          await updateSurvey.mutateAsync({
            id: survey.id,
            structure: updatedStructure,
          });
        }

        // Also update localStorage as fallback
        if (surveyId) {
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
        }

        // Reset manual update flag after a short delay
        setTimeout(() => {
          manualUpdateRef.current = false;
        }, 1000);
      } else if (result.rendered_pages) {
        // Fallback: Use the delete API response if latest fetch fails
        console.log("⚠️ Using delete API response as fallback");
        const updatedStructure = {
          sections: result.rendered_pages.map((page: any) => ({
            id: page.id,
            title: page.name,
            questions: page.questions.map((q: any) => ({
              text: q.question_text,
              type: q.question_type,
              options: q.options || [],
              spec_id: q.spec_id,
              required: q.required,
              validation: q.validation,
              skip_logic: q.skip_logic,
              scale: q.scale,
            })),
          })),
        };

        setLocalStructure(updatedStructure);
        prevStructureRef.current = JSON.stringify(updatedStructure);

        if (survey?.id) {
          await updateSurvey.mutateAsync({
            id: survey.id,
            structure: updatedStructure,
          });
        }

        if (surveyId) {
          localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
        }
      } else {
        // If both latest fetch and delete response don't have data, just show success
        // The page will reload on next visit and fetch the latest data
        console.log("ℹ️ No structure data available from API - survey will reload on next visit");
      }

      // Delete creates a new version; refresh version timeline so Version History shows the new version
      queryClient.invalidateQueries({
        queryKey: ["/api/upsert-survey/survey-plan", threadId, "versions"],
      });
      queryClient.invalidateQueries({
        queryKey: ["/api/upsert-survey/survey-plan", threadId, "survey-history"],
      });

      // When deleting from a historical version, backend creates new version; switch to active view
      if (selectedVersion !== undefined) {
        setSelectedVersion(undefined);
        updateVersionInUrl(undefined);
      }

      // Show success message
      toast({
        title: "Question deleted",
        description: getText(result.status?.message as any, userLang) || "Question has been deleted successfully.",
      });

      // Clear deleting state after successful deletion
      setDeletingSpecId(null);
    } catch (error) {
      console.error("Failed to delete question:", error);
      setDeletingSpecId(null);
    }
  };

  /**
   * Handle submit edit - calls the update survey plan API
   * Updates the survey plan based on natural language instructions
   */
  const handleSubmitEdit = async () => {
    // Prevent multiple concurrent update calls even if UI state lags.
    if (submitEditInFlightRef.current || updateSurveyPlan.isPending) return;

    if (!editInputValue.trim()) {
      toast({
        title: "Empty input",
        description: "Please enter some text before submitting.",
        variant: "destructive",
      });
      return;
    }

    // Get thread_id from localStorage (stored when survey is generated)
    // Check both survey-specific and general thread_id storage
    let threadId: string | null = null;
    if (surveyId) {
      try {
        const storedThreadId = localStorage.getItem(`survey_${surveyId}_thread_id`);
        if (storedThreadId) {
          threadId = storedThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    // If not found in survey-specific storage, try general storage
    if (!threadId) {
      try {
        const generalThreadId = localStorage.getItem("current_thread_id");
        if (generalThreadId) {
          threadId = generalThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }

    if (!threadId) {
      toast({
        title: "Update not available",
        description: "This survey was generated using fast mode (without planner API). The edit feature only works for surveys generated with the planner API (toggle ON in config page). Please regenerate the survey with the planner API enabled to use this feature.",
        variant: "destructive",
      });
      return;
    }

    try {
      submitEditInFlightRef.current = true;
      const result = await updateSurveyPlan.mutateAsync({
        thread_id: threadId,
        update_instructions: editInputValue.trim(),
        confirm_deletion: false,
        confirm_destructive: false,
        version: selectedVersion,
        selected_memory_ids: selectedMemoryIds,
      });

      // Destructive question-type transformation: show confirm dialog, retry with confirm_destructive only
      if (
        result.blocked === true &&
        result.requires_confirmation === true &&
        result.confirmation_type === CONFIRMATION_TYPE_DESTRUCTIVE_TRANSFORMATION
      ) {
        setPendingConversionConfirm({
          threadId,
          update_instructions: editInputValue.trim(),
          message:
            getText((result.message as any), userLang) ||
            "Changing this question type will remove incompatible fields such as its existing options. Confirmation is required to continue.",
          pending_operation: result.pending_operation ?? null,
          version: selectedVersion,
          selected_memory_ids: [...selectedMemoryIds],
        });
        return;
      }

      // Deletion protection: backend did not apply update; show confirm dialog and retry with confirm_deletion: true on "Delete anyway"
      if (result.blocked === true && result.requires_confirmation === true && result.deletion_protection) {
        setPendingDeletionConfirm({
          threadId,
          update_instructions: editInputValue.trim(),
          message:
            getText((result.message ?? result.deletion_protection.message) as any, userLang) ||
            "Deleting these questions will break rules. Confirm to proceed.",
          affected_spec_ids: result.deletion_protection.affected_spec_ids ?? [],
          affected_rules: result.deletion_protection.affected_rules ?? [],
          version: selectedVersion,
          selected_memory_ids: [...selectedMemoryIds],
        });
        return;
      }

      // Full success: we have rendered_pages
      if (!result.rendered_pages || !Array.isArray(result.rendered_pages)) {
        console.warn("Update returned 200 but no rendered_pages; skipping structure update.");
        return;
      }

      console.log("✅ Update API response received:", {
        renderedPagesCount: result.rendered_pages.length,
        firstPageQuestionsCount: result.rendered_pages[0]?.questions?.length || 0,
        firstQuestionHasOptions: !!result.rendered_pages[0]?.questions?.[0]?.options,
        firstQuestionOptionsCount: result.rendered_pages[0]?.questions?.[0]?.options?.length || 0,
      });

      const prevSections = (localStructure || structure)?.sections || [];
      const updatedStructure = {
        ...(isStagedReview || structure?.review_stages
          ? {
              review_stages: true,
              module_approvals: moduleApprovals,
              generation_stage: structure?.generation_stage,
            }
          : {}),
        sections: result.rendered_pages.map((page: any, idx: number) => {
          const prev =
            prevSections.find((s: any) => s.id && page.id && s.id === page.id) ||
            prevSections.find(
              (s: any) =>
                s.entity_level &&
                page.entity_level &&
                s.entity_level === page.entity_level,
            ) ||
            prevSections[idx];
          return {
            id: page.id ?? prev?.id,
            entity_level: page.entity_level ?? prev?.entity_level,
            title: page.title ?? page.name ?? prev?.title,
            questions: page.questions.map((q: any) => ({
              text: q.question_text,
              type: q.question_type,
              options: q.options || [],
              spec_id: q.spec_id,
              required: q.required,
              validation: q.validation,
              skip_logic: q.skip_logic,
              scale: q.scale,
            })),
          };
        }),
      };

      const questionsWithOptions = updatedStructure.sections.flatMap((s: any) =>
        s.questions.filter((q: any) => q.options && Array.isArray(q.options) && q.options.length > 0)
      );
      console.log("📊 Updated structure:", {
        sectionsCount: updatedStructure.sections.length,
        totalQuestions: updatedStructure.sections.reduce((sum: number, s: any) => sum + s.questions.length, 0),
        questionsWithOptionsCount: questionsWithOptions.length,
      });

      manualUpdateRef.current = true;
      setLocalStructure(updatedStructure);
      prevStructureRef.current = JSON.stringify(updatedStructure);

      if (survey?.id) {
        await updateSurvey.mutateAsync({
          id: survey.id,
          structure: updatedStructure,
        });
      }

      if (surveyId) {
        localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
      }

      setTimeout(() => {
        manualUpdateRef.current = false;
      }, 1000);

      if (result.order_changed === true && result.order_change_message) {
        toast({
          title: "Question order changed",
          description: getText(result.order_change_message as any, userLang),
        });
      }
      if (result.rules_validation && !result.rules_validation.all_valid) {
        const brokenRuleIds = (result.rules_validation.broken_rules || []).map(
          (r: any) => r.meta_rule?.rule_id ?? r.rule_id
        ).filter(Boolean);
        if (surveyId && (brokenRuleIds.length > 0 || Object.keys(result.rules_validation.broken_reasons || {}).length > 0)) {
          try {
            localStorage.setItem(
              `survey_${surveyId}_rules_validation`,
              JSON.stringify({
                broken_rule_ids: brokenRuleIds,
                broken_reasons: result.rules_validation.broken_reasons ?? {},
              })
            );
          } catch (e) {
            console.warn("Failed to store rules_validation for Rules UI:", e);
          }
        }
        toast({
          title: "Some rules are broken",
          description: "Review the Rules tab to repair or remove broken rules.",
          variant: "default",
        });
      } else if (surveyId) {
        try {
          localStorage.removeItem(`survey_${surveyId}_rules_validation`);
        } catch (_) {}
      }

      toast({
        title: "Survey updated",
        description: getText(result.status?.message as any, userLang) || "Survey has been updated successfully.",
      });

      // Refetch version timeline so Version History shows the new version
      if (threadId) {
        queryClient.invalidateQueries({
          queryKey: ["/api/upsert-survey/survey-plan", threadId, "versions"],
        });
        if (isStagedReview || updatedStructure.review_stages) {
          await refreshStagedPlan();
        }
      }

      // Switch to active version view after edit (edit applies to active version)
      setSelectedVersion(undefined);
      updateVersionInUrl(undefined);

      setEditInputValue("");
      setSelectedMemoryIds([]);
    } catch (error) {
      if (error instanceof UpdateCannotFinalizeError) {
        toast({
          title: "Update not saved",
          description: error.detail.message,
          variant: "destructive",
        });
        toast({
          title: "Fix rules",
          description: "Open the Rules tab to repair or delete broken rules, then try updating again.",
          variant: "default",
        });
        return;
      }
      console.error("Failed to update survey plan:", error);
    } finally {
      submitEditInFlightRef.current = false;
    }
  };

  const contentContainerClass = isBilingual ? "content-container-wide" : "content-container";

  return (
    <div className="page-shell">
      <div className={cn("flex-1 flex flex-col min-w-0 transition-all duration-300", isSidebarOpen ? "pr-80" : "pr-12")}>
        {/* Header */}
        <header className="app-header z-40">
          <div className={cn(contentContainerClass, "py-4")}>
            {/* Breadcrumb Navigation */}
            <Breadcrumb className="mb-4">
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <BaseLink href="/config" className="hover:text-foreground">
                      Basic Settings
                    </BaseLink>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <BaseLink href="/config" className="hover:text-foreground">
                      AI Configuration
                    </BaseLink>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>Generated Results</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>

            {/* Title and Version History */}
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <BaseLink href="/config">
                  <Button variant="ghost" size="sm">
                    <ArrowLeft className="w-4 h-4 mr-2" /> Back
                  </Button>
                </BaseLink>
                <h1 className="text-2xl font-display font-bold text-foreground">
                  Generated Survey Questions
                </h1>
              </div>
              {/* Version History + stored prompt — only when thread_id exists (planner API surveys) */}
              {threadId && (
                <div className="flex flex-wrap items-center gap-2 justify-end">
                  {(surveyApiData as any)?.survey?.pages?.length > 0 && (
                    <RespondentPreview survey={(surveyApiData as any).survey} />
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    disabled={!canOpenStoredPromptFromHeader}
                    title={
                      !canOpenStoredPromptFromHeader
                        ? "Load version history first, or open a survey with a stored thread"
                        : undefined
                    }
                    onClick={() => {
                      if (promptVersionForCurrentView != null) {
                        setHeaderStoredPromptVersion(promptVersionForCurrentView);
                      }
                    }}
                  >
                    <MessageSquareText className="w-4 h-4 mr-2" />
                    View stored prompt
                  </Button>
                  <Sheet open={isVersionPanelOpen} onOpenChange={setIsVersionPanelOpen}>
                    <SheetTrigger asChild>
                      <Button variant="outline" size="sm">
                        <History className="w-4 h-4 mr-2" />
                        Version History
                      </Button>
                    </SheetTrigger>
                    <SheetContent side="right" className="w-full sm:max-w-md">
                      <SheetHeader>
                        <SheetTitle>Version History</SheetTitle>
                      </SheetHeader>
                      <div className="mt-4 h-[calc(100vh-8rem)] overflow-hidden">
                        <VersionTimelinePanel
                          threadId={threadId}
                          timeline={versionsData?.timeline ? [...versionsData.timeline].sort((a, b) => b.version - a.version) : []}
                          activeVersion={versionsData?.active_version ?? 0}
                          selectedVersion={selectedVersion}
                          onSelectVersion={(v) => {
                            setSelectedVersion(v);
                            updateVersionInUrl(v);
                            setIsVersionPanelOpen(false);
                          }}
                          onRevert={reviewModeLoaded && !isStagedReview
                            ? (v) => setPendingRevertVersion(v)
                            : undefined}
                          isReverting={revertVersionMutation.isPending}
                          isLoading={versionsLoading}
                          error={versionsError ? String(versionsError) : null}
                        />
                      </div>
                    </SheetContent>
                  </Sheet>
                  <StoredUpdatePromptDialog
                    open={headerStoredPromptVersion !== null}
                    onOpenChange={(open) => {
                      if (!open) setHeaderStoredPromptVersion(null);
                    }}
                    threadId={threadId}
                    version={headerStoredPromptVersion}
                  />
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Banner when viewing historical version */}
        {isViewingHistorical && (
          <div className={cn(contentContainerClass, "mb-4")}>
            <div className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 flex items-center justify-between gap-4">
            <p className="text-sm text-amber-800 dark:text-amber-200">
              <strong>Viewing historical version #{selectedVersion}</strong> — Edits will apply to the active version. Open Version History to switch or revert.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedVersion(undefined);
                updateVersionInUrl(undefined);
              }}
            >
              View active version
            </Button>
            </div>
          </div>
        )}

        <main className={cn("flex-1 py-6 md:py-8", contentContainerClass)}>
          {isViewingHistorical && (versionsLoading || (isHistoricalDraft ? historicalPlanLoading : surveyApiLoading)) ? (
            <p role="status">Loading historical version…</p>
          ) : isHistoricalDraft && historicalPlan?.plan ? (
            <section className="surface-panel p-6" aria-labelledby="historical-plan-heading">
              <h2 id="historical-plan-heading" className="text-xl font-semibold">Draft plan for version #{selectedVersion}</h2>
              <p className="my-2 text-muted-foreground">This version was saved before questions were generated.</p>
              {historicalPlan.plan.pages.map(page => (
                <details key={page.id} className="border-b py-2">
                  <summary className="cursor-pointer">{getText(page.title, userLang)}</summary>
                  <ul className="list-disc space-y-1 ps-6">
                    {page.question_specs?.map(question => (
                      <li key={question.spec_id}>{getText(question.intent, userLang)}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </section>
          ) : isViewingHistorical && !surveyApiData ? (
            <p role="alert">This historical version could not be loaded.</p>
          ) : isLoading ? (
            <div className="surface-panel p-8 text-center">
              <p className="text-muted-foreground">Loading survey...</p>
            </div>
          ) : !survey || sections.length === 0 ? (
            <div className="surface-panel p-8 text-center">
              <h2 className="text-2xl font-semibold text-foreground mb-4">
                No Survey Data
              </h2>
              <p className="text-muted-foreground mb-6">
                Survey ID: {surveyId}
              </p>
              <p className="text-muted-foreground">
                No survey structure found. Please generate a survey first.
              </p>
            </div>
          ) : (
            <Tabs
              value={activePageTab}
              onValueChange={setActivePageTab}
              className="w-full"
            >
              <div className="surface-panel p-3 md:p-4 mb-6">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 px-1">
                  Survey pages
                </p>
                <TabsList className="w-full h-auto flex flex-wrap justify-start gap-2 bg-brand-mint/40 p-2 rounded-2xl border-0">
                  {sections.map((section: any, sectionIdx: number) => {
                    const pageTitle = section?.title
                      ? getText(section.title, userLang)
                      : "";
                    const tabLabel =
                      pageTitle && pageTitle.trim()
                        ? pageTitle.length > 30
                          ? `${pageTitle.slice(0, 30)}…`
                          : pageTitle
                        : `Page ${sectionIdx + 1}`;

                    return (
                      <TabsTrigger
                        key={sectionIdx}
                        value={String(sectionIdx)}
                        className={cn(
                          "rounded-xl px-4 py-2.5 text-sm font-semibold gap-2 shrink-0",
                          "data-[state=inactive]:text-muted-foreground data-[state=inactive]:bg-transparent",
                          "data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-soft",
                          "data-[state=active]:border data-[state=active]:border-primary/35",
                        )}
                      >
                        <span>{tabLabel}</span>
                        <span className="text-xs font-medium rounded-full bg-primary/15 text-primary px-2 py-0.5">
                          {section.questions.length}
                        </span>
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
              </div>

              {sections.map((section: any, sectionIdx: number) => {
                const questionCount = section.questions.length;
                let questionNumber = 1;

                for (let i = 0; i < sectionIdx; i++) {
                  questionNumber += sections[i].questions.length;
                }

                const pageTitle = section?.title
                  ? getText(section.title, userLang)
                  : "";
                const moduleId = section?.entity_level as string | undefined;
                const moduleApproval = moduleApprovalForSection(moduleApprovals, moduleId);
                const reviewStatus = moduleApproval?.status;
                const statusBadgeVariant =
                  reviewStatus === "approved"
                    ? "default"
                    : reviewStatus === "invalidated"
                      ? "outline"
                      : "secondary";
                // Membership = same entity_level as backend generate/approve (not title matching).
                const actionScope =
                  isStagedReview && moduleId
                    ? moduleActionScope(sections, moduleId, userLang)
                    : null;

                return (
                  <TabsContent
                    key={sectionIdx}
                    value={String(sectionIdx)}
                    className="mt-0 focus-visible:outline-none"
                  >
                    <div className="surface-panel p-5 md:p-6 space-y-5 animate-in fade-in-50 duration-200">
                      <div className="flex items-start justify-between gap-4 pb-4 border-b border-border">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-1.5 self-stretch min-h-[2.5rem] bg-primary rounded-full shrink-0" />
                          <div className="min-w-0">
                            <h2 className="text-xl md:text-2xl font-display font-bold text-foreground">
                              Page {sectionIdx + 1}
                              {pageTitle ? (
                                <span className="text-muted-foreground font-medium text-lg md:text-xl">
                                  {" "}
                                  · {pageTitle}
                                </span>
                              ) : null}
                            </h2>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              <p className="text-sm text-muted-foreground">
                                {questionCount}{" "}
                                {questionCount === 1 ? "question" : "questions"} on this page
                              </p>
                              {actionScope ? (
                                <>
                                  <span
                                    className="text-sm text-foreground/80"
                                    data-testid="module-scope-name"
                                    data-module-id={actionScope.moduleId}
                                  >
                                    {userLang === "ar" ? "الوحدة" : "Module"}:{" "}
                                    <span className="font-semibold">{actionScope.moduleName}</span>
                                  </span>
                                  {actionScope.includedTitles.length > 0 ? (
                                    <span
                                      className="text-sm text-muted-foreground"
                                      data-testid="module-scope-pages"
                                      title={actionScope.includedTitles.join(", ")}
                                    >
                                      {userLang === "ar" ? "يشمل" : "Includes"}:{" "}
                                      {actionScope.includedTitles.join(
                                        userLang === "ar" ? "، " : ", ",
                                      )}
                                    </span>
                                  ) : null}
                                  <Badge
                                    variant={statusBadgeVariant}
                                    data-testid="module-review-status"
                                    className={cn(
                                      "text-xs font-semibold",
                                      reviewStatus === "invalidated" &&
                                        "border-amber-500/60 text-amber-800 bg-amber-50",
                                    )}
                                  >
                                    {moduleStatusLabel(reviewStatus, userLang)}
                                  </Badge>
                                </>
                              ) : null}
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                          {actionScope ? (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleGenerateSection(section, sectionIdx)}
                                disabled={
                                  !!generatingModuleId ||
                                  !!approvingModuleId ||
                                  generateQuestions.isPending
                                }
                                title={
                                  actionScope.includedTitles.length > 1
                                    ? `${actionScope.generateLabel}: ${actionScope.includedTitles.join(", ")}`
                                    : undefined
                                }
                              >
                                {generatingModuleId === moduleId ? (
                                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                ) : (
                                  <Sparkles className="w-4 h-4 mr-2" />
                                )}
                                {actionScope.generateLabel}
                              </Button>
                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handleApproveSection(section)}
                                disabled={
                                  !!approvingModuleId ||
                                  !!generatingModuleId ||
                                  approveSurveyPlan.isPending ||
                                  reviewStatus === "approved" ||
                                  questionCount === 0
                                }
                                title={
                                  questionCount === 0
                                    ? actionScope.generateLabel
                                    : reviewStatus === "approved"
                                      ? userLang === "ar"
                                        ? "القسم معتمد بالفعل"
                                        : "Section already approved"
                                      : actionScope.includedTitles.length > 1
                                        ? `${actionScope.approveLabel}: ${actionScope.includedTitles.join(", ")}`
                                        : undefined
                                }
                              >
                                {approvingModuleId === moduleId ? (
                                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                ) : (
                                  <Check className="w-4 h-4 mr-2" />
                                )}
                                {actionScope.approveLabel}
                              </Button>
                            </>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setPageToDelete({ pageId: section.id, sectionIdx })}
                            disabled={hasThreadId && !section.id}
                            title={
                              hasThreadId && !section.id
                                ? "Refresh the page to enable delete"
                                : undefined
                            }
                            className="text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                          >
                            <Trash2 className="w-4 h-4 mr-2" />
                            Delete page
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-4">
                      {section.questions.map((question: any, qIdx: number) => {
                        const currentQuestionNumber = questionNumber + qIdx;
                        
                        // For bilingual surveys, extract both languages separately
                        // For non-bilingual, use single language extraction
                        // Debug: Log the question text format
                        if (isBilingual && qIdx === 0 && sectionIdx === 0) {
                          console.log("🔍 Debug bilingual question:", {
                            rawText: question.text,
                            textType: typeof question.text,
                            isString: typeof question.text === 'string',
                            isObject: typeof question.text === 'object',
                            hasEn: typeof question.text === 'object' && question.text !== null && 'en' in question.text,
                            hasAr: typeof question.text === 'object' && question.text !== null && 'ar' in question.text,
                          });
                        }
                        const questionTextBilingual = isBilingual ? getBothLanguages(question.text) : null;
                        const questionText = isBilingual ? null : getText(question.text, userLang);
                        
                        // Debug: Log the extracted bilingual text
                        if (isBilingual && qIdx === 0 && sectionIdx === 0) {
                          console.log("🔍 Extracted bilingual question:", questionTextBilingual);
                        }
                        
                        // Extract options - bilingual or single language
                        if (isBilingual && question.options && qIdx === 0 && sectionIdx === 0) {
                          console.log("🔍 Debug bilingual options:", {
                            rawOptions: question.options,
                            firstOption: question.options[0],
                            firstOptionType: typeof question.options[0],
                          });
                        }
                        const questionOptionsBilingual = isBilingual && question.options ? getBothLanguagesArray(question.options) : null;
                        const questionOptions = isBilingual ? null : (question.options ? getTextArray(question.options, userLang) : undefined);
                        
                        // Debug: Log the extracted bilingual options
                        if (isBilingual && questionOptionsBilingual && qIdx === 0 && sectionIdx === 0) {
                          console.log("🔍 Extracted bilingual options:", questionOptionsBilingual.slice(0, 2));
                        }
                        
                        // Extract scale labels from bilingual objects if needed
                        const questionScale = question.scale ? {
                          ...question.scale,
                          labels: question.scale.labels ? {
                            min: question.scale.labels.min ? (isBilingual ? getBothLanguages(question.scale.labels.min) : getText(question.scale.labels.min, userLang)) : undefined,
                            max: question.scale.labels.max ? (isBilingual ? getBothLanguages(question.scale.labels.max) : getText(question.scale.labels.max, userLang)) : undefined,
                          } : undefined,
                        } : undefined;
                        
                        // Debug logging for questions with options
                        if (['radio', 'checkbox_list', 'dropdown_list', 'select'].includes(question.type)) {
                          const debugText = typeof question.text === 'string'
                            ? question.text.substring(0, 50)
                            : (typeof question.text === 'object' && question.text !== null && 'en' in question.text
                                ? `${question.text.en} / ${question.text.ar}`.substring(0, 50)
                                : String(question.text ?? '').substring(0, 50));
                          console.log(`🔍 BuilderPage - Question ${currentQuestionNumber} (${question.type}):`, {
                            text: debugText,
                            hasOptions: !!question.options,
                            optionsType: Array.isArray(question.options) ? 'array' : typeof question.options,
                            optionsLength: Array.isArray(question.options) ? question.options.length : 'N/A',
                            options: question.options?.slice(0, 3),
                          });
                        }
                        
                        // Ensure we always have bilingual data when survey is bilingual
                        // Fallback to re-extracting if questionTextBilingual is null
                        const finalQuestionBilingual = isBilingual ? (questionTextBilingual || getBothLanguages(question.text)) : null;
                        const finalOptionsBilingual = isBilingual && question.options ? (questionOptionsBilingual || getBothLanguagesArray(question.options)) : [];
                        
                        // Debug: Log what we're passing to QuestionCard for first question
                        if (qIdx === 0 && sectionIdx === 0) {
                          console.log("🔍 Passing to QuestionCard:", {
                            isBilingual: isBilingual,
                            questionTextBilingual: finalQuestionBilingual,
                            hasOptionsBilingual: finalOptionsBilingual.length > 0,
                            firstOptionBilingual: finalOptionsBilingual[0],
                            rawQuestionText: question.text,
                            rawFirstOption: question.options?.[0],
                            willShowSeparate: isBilingual && finalQuestionBilingual !== null,
                          });
                        }
                        
                        // For bilingual surveys, render two separate question cards side by side
                        if (isBilingual && finalQuestionBilingual) {
                          return (
                            <div key={qIdx} className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
                              {/* English Question Card */}
                              <QuestionCard
                                question={finalQuestionBilingual.en}
                                questionBilingual={null}
                                type={question.type}
                                options={finalOptionsBilingual.map(opt => opt.en)}
                                optionsBilingual={[]}
                                isBilingual={false}
                                questionNumber={currentQuestionNumber}
                                spec_id={question.spec_id}
                                required={question.required}
                                validation={question.validation}
                                constraints={question.constraints}
                                optionIds={question.options?.map((option: any) => option?.id ?? option?.value)}
                                skip_logic={question.skip_logic}
                                scale={questionScale ? {
                                  ...questionScale,
                                  labels: questionScale.labels ? {
                                    min: typeof questionScale.labels.min === 'object' && questionScale.labels.min !== null && 'en' in questionScale.labels.min
                                      ? questionScale.labels.min.en
                                      : questionScale.labels.min,
                                    max: typeof questionScale.labels.max === 'object' && questionScale.labels.max !== null && 'en' in questionScale.labels.max
                                      ? questionScale.labels.max.en
                                      : questionScale.labels.max,
                                  } : undefined,
                                } : undefined}
                                onDelete={question.spec_id && hasThreadId ? () => handleDeleteQuestion(question.spec_id) : undefined}
                                isDeleting={deleteQuestion.isPending && deletingSpecId === question.spec_id}
                              />
                              {/* Arabic Question Card */}
                              <QuestionCard
                                question={finalQuestionBilingual.ar}
                                questionBilingual={null}
                                type={question.type}
                                options={finalOptionsBilingual.map(opt => opt.ar)}
                                optionsBilingual={[]}
                                isBilingual={false}
                                questionNumber={undefined} // Don't show number for Arabic version
                                spec_id={question.spec_id}
                                required={question.required}
                                validation={question.validation}
                                constraints={question.constraints}
                                optionIds={question.options?.map((option: any) => option?.id ?? option?.value)}
                                skip_logic={question.skip_logic}
                                scale={questionScale ? {
                                  ...questionScale,
                                  labels: questionScale.labels ? {
                                    min: typeof questionScale.labels.min === 'object' && questionScale.labels.min !== null && 'ar' in questionScale.labels.min
                                      ? questionScale.labels.min.ar
                                      : questionScale.labels.min,
                                    max: typeof questionScale.labels.max === 'object' && questionScale.labels.max !== null && 'ar' in questionScale.labels.max
                                      ? questionScale.labels.max.ar
                                      : questionScale.labels.max,
                                  } : undefined,
                                } : undefined}
                                onDelete={undefined} // Only show delete on English version
                                isDeleting={false}
                              />
                            </div>
                          );
                        }
                        
                        // For non-bilingual surveys, render single question card
                        return (
                          <QuestionCard
                            key={qIdx}
                            question={questionText}
                            questionBilingual={finalQuestionBilingual}
                            type={question.type}
                            options={questionOptions || []} // Ensure options is always an array
                            optionsBilingual={finalOptionsBilingual}
                            isBilingual={isBilingual}
                            questionNumber={currentQuestionNumber}
                            // Pass metadata fields if available
                            spec_id={question.spec_id}
                            required={question.required}
                            validation={question.validation}
                            constraints={question.constraints}
                            optionIds={question.options?.map((option: any) => option?.id ?? option?.value)}
                            skip_logic={question.skip_logic}
                            scale={questionScale}
                            // Pass delete handler if thread_id is available
                            onDelete={question.spec_id && hasThreadId ? () => handleDeleteQuestion(question.spec_id) : undefined}
                            isDeleting={deleteQuestion.isPending && deletingSpecId === question.spec_id}
                          />
                        );
                      })}
                      </div>
                    </div>
                  </TabsContent>
                );
              })}
            </Tabs>
          )}

          {/* Edit input box at the bottom of the page - disabled when viewing historical version */}
          <div className="mt-8 space-y-2">
            <label className="text-sm font-medium text-foreground">edit</label>
            <div className="flex items-center gap-2">
              <Input 
                type="text" 
                placeholder="Enter your update instructions here..."
                className="flex-1"
                value={editInputValue}
                onChange={(e) => setEditInputValue(e.target.value)}
                onKeyDown={(e) => {
                  // Avoid key repeat causing multiple submissions.
                  if (e.key === "Enter" && !e.repeat && !updateSurveyPlan.isPending && editInputValue.trim()) {
                    e.preventDefault();
                    handleSubmitEdit();
                  }
                }}
              />
              <VoiceInputButton
                languageHint={languageHintForVoice}
                disabled={!hasThreadId || updateSurveyPlan.isPending}
                onTranscript={(t) =>
                  setEditInputValue((prev) => (prev?.trim() ? `${prev.trim()}\n${t}` : t))
                }
              />
              {/* Submit Edit button */}
              <Button
                onClick={handleSubmitEdit}
                disabled={updateSurveyPlan.isPending || !editInputValue.trim()}
                className="min-w-[120px]"
                aria-label="Submit edit"
              >
                {updateSurveyPlan.isPending ? (
                  <>
                    <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                    Updating...
                  </>
                ) : (
                  "Submit Edit"
                )}
              </Button>
            </div>
          </div>

          {/* Rules: view existing / create or edit */}
          <div className="mt-6 flex flex-col sm:flex-row gap-3">
            {surveyId && (
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setLocation(`/survey_builder/survey/${surveyId}/rules`)}
              >
                View existing rules
              </Button>
            )}
            <Button
              onClick={() => {
                if (surveyId) {
                  setLocation(withBasePath(`/rules/${surveyId}`));
                } else {
                  toast({
                    title: "Error",
                    description: "Survey ID not found. Cannot navigate to rules page.",
                    variant: "destructive",
                  });
                }
              }}
              className={surveyId ? "flex-1" : "w-full"}
            >
              Proceed to rules
            </Button>
          </div>
        </main>
      </div>

      {/* Right Sidebar - History */}
      <HistorySidebar isOpen={isSidebarOpen} onToggle={() => setIsSidebarOpen(!isSidebarOpen)} />

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={pageToDelete !== null} onOpenChange={(open) => !open && setPageToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Page?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete Page {pageToDelete !== null ? pageToDelete.sectionIdx + 1 : ''}?
              This will remove {pageToDelete !== null ? sections[pageToDelete.sectionIdx]?.questions.length || 0 : 0} question(s)
              and cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePageMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeletePage}
              disabled={deletePageMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletePageMutation.isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Question deletion protection: question is referenced by rules and needs confirmation */}
      <AlertDialog
        open={pendingQuestionDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingQuestionDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deletion Protection</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {getText(pendingQuestionDelete?.message as any, userLang) ||
                    "This question is currently used as a trigger or target in one or more rules. Deleting it may break those rules."}
                </p>
                {pendingQuestionDelete && (pendingQuestionDelete.affected_spec_ids.length > 0 || pendingQuestionDelete.affected_rules.length > 0) && (
                  <>
                    {pendingQuestionDelete.affected_spec_ids.length > 0 && (
                      <p className="text-sm">
                        Affected question IDs: {pendingQuestionDelete.affected_spec_ids.join(", ")}
                      </p>
                    )}
                    {pendingQuestionDelete.affected_rules.length > 0 && (
                      <div className="text-sm space-y-1">
                        <p>{pendingQuestionDelete.affected_rules.length} rule(s) reference this question:</p>
                        <ul className="list-disc list-inside space-y-0.5">
                          {pendingQuestionDelete.affected_rules.slice(0, 5).map((rule: any, idx: number) => (
                            <li key={idx}>
                              {String(
                                rule?.name ??
                                rule?.id ??
                                rule?.rule_id ??
                                JSON.stringify(rule),
                              )}
                            </li>
                          ))}
                          {pendingQuestionDelete.affected_rules.length > 5 && (
                            <li>...and more rules.</li>
                          )}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteQuestion.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteQuestion.isPending || !pendingQuestionDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!pendingQuestionDelete) return;
                try {
                  // Retry delete with confirm_deletion=true. This will actually remove the question.
                  await handleDeleteQuestion(pendingQuestionDelete.specId, true);
                  setPendingQuestionDelete(null);
                } catch {
                  // Hook shows error toast; keep dialog closed after retry attempt.
                  setPendingQuestionDelete(null);
                }
              }}
            >
              {deleteQuestion.isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                "Delete anyway"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Deletion protection: update would delete questions referenced by rules */}
      <AlertDialog
        open={pendingDeletionConfirm !== null}
        onOpenChange={(open) => !open && setPendingDeletionConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deleting these questions will break rules</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{getText(pendingDeletionConfirm?.message as any, userLang)}</p>
                {pendingDeletionConfirm && (pendingDeletionConfirm.affected_spec_ids.length > 0 || pendingDeletionConfirm.affected_rules.length > 0) && (
                  <>
                    {pendingDeletionConfirm.affected_spec_ids.length > 0 && (
                      <p className="text-sm">
                        Affected question IDs: {pendingDeletionConfirm.affected_spec_ids.join(", ")}
                      </p>
                    )}
                    {pendingDeletionConfirm.affected_rules.length > 0 && (
                      <p className="text-sm">
                        {pendingDeletionConfirm.affected_rules.length} rule(s) reference these questions. They may become broken if you proceed.
                      </p>
                    )}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateSurveyPlan.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={updateSurveyPlan.isPending || !pendingDeletionConfirm}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!pendingDeletionConfirm) return;
                try {
                  const result = await updateSurveyPlan.mutateAsync({
                    thread_id: pendingDeletionConfirm.threadId,
                    update_instructions: pendingDeletionConfirm.update_instructions,
                    confirm_deletion: true,
                    version: pendingDeletionConfirm.version,
                    selected_memory_ids: pendingDeletionConfirm.selected_memory_ids,
                  });
                  setPendingDeletionConfirm(null);
                  if (!result.rendered_pages || !Array.isArray(result.rendered_pages)) return;
                  const updatedStructure = {
                    sections: result.rendered_pages.map((page: any) => ({
                      id: page.id,
                      title: page.title ?? page.name,
                      questions: page.questions.map((q: any) => ({
                        text: q.question_text,
                        type: q.question_type,
                        options: q.options || [],
                        spec_id: q.spec_id,
                        required: q.required,
                        validation: q.validation,
                        skip_logic: q.skip_logic,
                        scale: q.scale,
                      })),
                    })),
                  };
                  manualUpdateRef.current = true;
                  setLocalStructure(updatedStructure);
                  prevStructureRef.current = JSON.stringify(updatedStructure);
                  if (survey?.id) {
                    await updateSurvey.mutateAsync({ id: survey.id, structure: updatedStructure });
                  }
                  if (surveyId) {
                    localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
                  }
                  setTimeout(() => { manualUpdateRef.current = false; }, 1000);
                  if (result.order_changed === true && result.order_change_message) {
                    toast({
                      title: "Question order changed",
                      description: getText(result.order_change_message as any, userLang),
                    });
                  }
                  if (result.rules_validation && !result.rules_validation.all_valid && surveyId) {
                    const brokenRuleIds = (result.rules_validation.broken_rules || []).map(
                      (r: any) => r.meta_rule?.rule_id ?? r.rule_id
                    ).filter(Boolean);
                    try {
                      localStorage.setItem(
                        `survey_${surveyId}_rules_validation`,
                        JSON.stringify({
                          broken_rule_ids: brokenRuleIds,
                          broken_reasons: result.rules_validation.broken_reasons ?? {},
                        })
                      );
                    } catch (e) {
                      console.warn("Failed to store rules_validation for Rules UI:", e);
                    }
                    toast({
                      title: "Some rules are broken",
                      description: "Review the Rules tab to repair or remove broken rules.",
                      variant: "default",
                    });
                  }
                  toast({ title: "Survey updated", description: getText(result.status?.message as any, userLang) || "Survey has been updated successfully." });
                  setEditInputValue("");
                  setSelectedMemoryIds([]);
                } catch {
                  // Keep dialog open; hook shows error toast
                }
              }}
            >
              {updateSurveyPlan.isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                  Updating...
                </>
              ) : (
                "Delete anyway"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Destructive question-type change confirmation */}
      <AlertDialog
        open={pendingConversionConfirm !== null}
        onOpenChange={(open) => !open && setPendingConversionConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm question type change</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{getText(pendingConversionConfirm?.message as any, userLang)}</p>
                {pendingConversionConfirm?.pending_operation && (
                  <div className="text-sm space-y-1 rounded-md border p-3 bg-muted/40">
                    {pendingConversionConfirm.pending_operation.question_label ? (
                      <p>
                        Question:{" "}
                        {getText(pendingConversionConfirm.pending_operation.question_label as any, userLang)}
                      </p>
                    ) : null}
                    {pendingConversionConfirm.pending_operation.question_position != null ? (
                      <p>Position: {pendingConversionConfirm.pending_operation.question_position}</p>
                    ) : null}
                    {pendingConversionConfirm.pending_operation.from_type &&
                    pendingConversionConfirm.pending_operation.to_type ? (
                      <p>
                        Type: {pendingConversionConfirm.pending_operation.from_type}
                        {" → "}
                        {pendingConversionConfirm.pending_operation.to_type}
                      </p>
                    ) : null}
                    {(pendingConversionConfirm.pending_operation.removed_fields?.length ?? 0) > 0 ? (
                      <p>
                        Will remove:{" "}
                        {pendingConversionConfirm.pending_operation.removed_fields!.join(", ")}
                      </p>
                    ) : null}
                    <p>
                      Rules affected:{" "}
                      {(pendingConversionConfirm.pending_operation.affected_rules?.length ?? 0) > 0
                        ? `${pendingConversionConfirm.pending_operation.affected_rules!.length}`
                        : "none"}
                    </p>
                  </div>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={updateSurveyPlan.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={updateSurveyPlan.isPending || !pendingConversionConfirm}
              onClick={async () => {
                if (!pendingConversionConfirm) return;
                try {
                  const result = await updateSurveyPlan.mutateAsync({
                    thread_id: pendingConversionConfirm.threadId,
                    update_instructions: pendingConversionConfirm.update_instructions,
                    confirm_destructive: true,
                    version: pendingConversionConfirm.version,
                    selected_memory_ids: pendingConversionConfirm.selected_memory_ids,
                  });
                  setPendingConversionConfirm(null);
                  if (result.blocked === true) {
                    toast({
                      title: "Update blocked",
                      description: getText((result.message as any), userLang) || "The update could not be applied.",
                      variant: "destructive",
                    });
                    return;
                  }
                  if (!result.rendered_pages || !Array.isArray(result.rendered_pages)) return;
                  const updatedStructure = {
                    sections: result.rendered_pages.map((page: any) => ({
                      id: page.id,
                      title: page.title ?? page.name,
                      questions: page.questions.map((q: any) => ({
                        text: q.question_text,
                        type: q.question_type,
                        options: q.options || [],
                        spec_id: q.spec_id,
                        required: q.required,
                        validation: q.validation,
                        skip_logic: q.skip_logic,
                        scale: q.scale,
                      })),
                    })),
                  };
                  manualUpdateRef.current = true;
                  setLocalStructure(updatedStructure);
                  prevStructureRef.current = JSON.stringify(updatedStructure);
                  if (survey?.id) {
                    await updateSurvey.mutateAsync({ id: survey.id, structure: updatedStructure });
                  }
                  if (surveyId) {
                    localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
                  }
                  setTimeout(() => {
                    manualUpdateRef.current = false;
                  }, 1000);
                  if (threadId) {
                    queryClient.invalidateQueries({ queryKey: ["survey-versions", threadId] });
                    queryClient.invalidateQueries({ queryKey: ["survey-with-questions", threadId] });
                  }
                  toast({
                    title: "Survey updated",
                    description:
                      getText(result.status?.message as any, userLang) ||
                      "Question type changed successfully.",
                  });
                  setEditInputValue("");
                  setSelectedMemoryIds([]);
                } catch {
                  // Keep dialog open; hook shows error toast
                }
              }}
            >
              {updateSurveyPlan.isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                  Updating...
                </>
              ) : (
                "Continue"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Revert to version confirmation */}
      <AlertDialog
        open={pendingRevertVersion !== null}
        onOpenChange={(open) => !open && setPendingRevertVersion(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revert to version {pendingRevertVersion}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will create a new version based on version {pendingRevertVersion}. Older versions will remain in history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revertVersionMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={revertVersionMutation.isPending || !threadId || pendingRevertVersion === null}
              onClick={async () => {
                if (!threadId || pendingRevertVersion === null || isStagedReview || !reviewModeLoaded) return;
                try {
                  const result = await revertVersionMutation.mutateAsync({
                    thread_id: threadId,
                    version: pendingRevertVersion,
                  });
                  setPendingRevertVersion(null);
                  setSelectedVersion(undefined);
                  updateVersionInUrl(undefined);
                  setIsVersionPanelOpen(false);

                  // Apply new version to editor immediately (revert creates new active version)
                  const updatedStructure = convertSurveyResponseToStructure(result);
                  if (updatedStructure?.sections) {
                    manualUpdateRef.current = true;
                    setLocalStructure(updatedStructure);
                    prevStructureRef.current = JSON.stringify(updatedStructure);
                    if (survey?.id) {
                      updateSurvey.mutateAsync({ id: survey.id, structure: updatedStructure }).catch(() => {});
                    }
                    if (surveyId) {
                      localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(updatedStructure));
                    }
                    setTimeout(() => { manualUpdateRef.current = false; }, 1000);
                  }

                  toast({
                    title: "Reverted successfully",
                    description: "A new version has been created. You are now viewing the active version.",
                  });
                } catch (err) {
                  toast({
                    title: "Revert failed",
                    description: err instanceof Error ? err.message : "Could not revert. Please try again.",
                    variant: "destructive",
                  });
                }
              }}
            >
              {revertVersionMutation.isPending ? (
                <>
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin mr-2" />
                  Reverting...
                </>
              ) : (
                "Revert"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
