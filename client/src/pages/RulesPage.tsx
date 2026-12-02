import { useState, useEffect } from "react";
import { useRoute, useLocation } from "wouter";
import { Type, Loader2, CheckCircle2, AlertCircle, Eye, EyeOff, Lock, Unlock, AlertTriangle } from "lucide-react";
import { withBasePath } from "@/lib/basePath";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { HistorySidebar } from "@/components/HistorySidebar";
import { useGenerateSurveyRules, useSurveyWithQuestions, useUpdateSurvey, PromptValidationError } from "@/hooks/use-surveys";
import { GenerationProgress } from "@/components/GenerationProgress";
import { RulesGenerationValidationError } from "@/lib/rulesGenerationError";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { SurveyRulesDisplay } from "@/components/SurveyRulesDisplay";
import { cn } from "@/lib/utils";
import { getText } from "@/lib/bilingual";
import { VoiceInputButton } from "@/components/VoiceInputButton";
import {
  applyDocumentLocale,
  resolveInitialDocumentLocale,
} from "@/lib/documentLocale";

/**
 * RulesPage - Page for generating survey rules
 * 
 * Allows users to input rule requirements and generate rules for their survey.
 * Features a large textarea with character counter and generate button.
 * Calls the API endpoint POST /api/agentic-survey/{thread_id}/rules/generate
 * to generate validation and conditional rules based on user input.
 */
export default function RulesPage() {
  const [, params] = useRoute("/survey_builder/rules/:id");
  const [, setLocation] = useLocation();
  const surveyId = params?.id ? Number(params.id) : null;
  const { toast } = useToast();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // Preserve document lang/dir on rules route (no survey-language field here).
  useEffect(() => {
    applyDocumentLocale(resolveInitialDocumentLocale(), { persist: false });
  }, []);
  
  // State for rule requirements input
  const [ruleRequirements, setRuleRequirements] = useState<string>("");
  const maxCharacters = 1000;
  const characterCount = ruleRequirements.length;
  
  // State for thread_id (required for API call)
  const [threadId, setThreadId] = useState<string | null>(null);
  
  // Rules validation from last update (broken rules after type/order change) — for marking Broken/Invalid in UI
  const [rulesValidationState, setRulesValidationState] = useState<{
    broken_rule_ids: string[];
    broken_reasons: Record<string, string[]>;
  } | null>(null);

  // State for generated rules
  const [generatedRules, setGeneratedRules] = useState<{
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
    warnings?: string[];
    invalid_spec_ids?: string[];
  } | null>(null);
  
  // Hooks for generating rules and questions
  const generateRules = useGenerateSurveyRules();
  const { data: surveyWithQuestions } = useSurveyWithQuestions(threadId);
  const updateSurvey = useUpdateSurvey();
  const languageHintForVoice = "en";

  // State for question generation progress
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);

  // Read rules_validation (broken rules from last update) for this survey so we can mark them in the UI
  useEffect(() => {
    if (!surveyId) {
      setRulesValidationState(null);
      return;
    }
    try {
      const raw = localStorage.getItem(`survey_${surveyId}_rules_validation`);
      if (!raw) {
        setRulesValidationState(null);
        return;
      }
      const parsed = JSON.parse(raw) as { broken_rule_ids?: string[]; broken_reasons?: Record<string, string[]> };
      setRulesValidationState({
        broken_rule_ids: Array.isArray(parsed.broken_rule_ids) ? parsed.broken_rule_ids : [],
        broken_reasons: parsed.broken_reasons && typeof parsed.broken_reasons === "object" ? parsed.broken_reasons : {},
      });
    } catch {
      setRulesValidationState(null);
    }
  }, [surveyId]);

  /**
   * Get thread_id from localStorage on mount and when surveyId changes
   * Similar to how BuilderPage retrieves thread_id
   */
  useEffect(() => {
    let foundThreadId: string | null = null;
    
    // First, try survey-specific storage
    if (surveyId) {
      try {
        const storedThreadId = localStorage.getItem(`survey_${surveyId}_thread_id`);
        if (storedThreadId) {
          foundThreadId = storedThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }
    
    // If not found, try general storage
    if (!foundThreadId) {
      try {
        const generalThreadId = localStorage.getItem("current_thread_id");
        if (generalThreadId) {
          foundThreadId = generalThreadId;
        }
      } catch (e) {
        console.warn("Failed to read thread_id from localStorage:", e);
      }
    }
    
    setThreadId(foundThreadId);
  }, [surveyId]);

  /**
   * Handle generate rules button click
   * Calls the API to generate rules based on user requirements
   * If prompt is empty, backend will generate default AI rules
   */
  const handleGenerateRules = async () => {
    // Check if thread_id is available
    if (!threadId) {
      toast({
        title: "Thread ID not found",
        description: "This survey was generated using fast mode (without planner API). Rules generation requires a survey generated with the planner API (toggle ON in config page). Please regenerate the survey with the planner API enabled.",
        variant: "destructive",
      });
      return;
    }

    try {
      // Call the API with user prompt and optional expected rules count
      // Always send the trimmed prompt value - backend handles empty strings correctly
      const trimmedPrompt = ruleRequirements.trim();
      console.log("📤 Sending user_prompt:", {
        original: ruleRequirements,
        trimmed: trimmedPrompt,
        length: trimmedPrompt.length,
        willSend: trimmedPrompt || undefined
      });
      
      const response = await generateRules.mutateAsync({
        thread_id: threadId,
        user_prompt: trimmedPrompt || undefined, // Send undefined only if truly empty (after trim)
        mode: "ai_generate",
        // You can optionally set expected_rules_count here if needed
        // expected_rules_count: 8,
      });
      
      // Store the generated rules to display them; clear stale rules_validation from previous updates
      setGeneratedRules(response);
      if (surveyId) {
        try {
          localStorage.removeItem(`survey_${surveyId}_rules_validation`);
        } catch (_) {}
      }
      setRulesValidationState(null);
    } catch (error) {
      // Check if this is a prompt validation error with a suggested prompt
      if (error instanceof PromptValidationError && error.suggestedPrompt) {
        // Update the prompt input with the suggested prompt
        setRuleRequirements(error.suggestedPrompt);
        // The error toast is already shown by the hook's onError handler
        console.log("📝 Updated rule requirements with suggestion:", error.suggestedPrompt);
      }
      // Don't log 422 validation errors as console errors - they're user-facing validation issues
      if (!(error instanceof RulesGenerationValidationError)) {
        // Only log real errors (500+, network errors, etc.)
        console.error("Error generating rules:", error);
      }
      // Error is handled by the hook's onError callback (toast notification)
      // Clear rules on error
      setGeneratedRules(null);
    }
  };

  /**
   * Handle question generation completion
   * Called when GenerationProgress completes successfully
   */
  const handleQuestionsComplete = async (questionsResponse: any) => {
    // Validate required data
    if (!threadId) {
      toast({
        title: "Thread ID not found",
        description: "This survey was generated using fast mode (without planner API). Survey generation requires a survey generated with the planner API (toggle ON in config page). Please regenerate the survey with the planner API enabled.",
        variant: "destructive",
      });
      setIsGeneratingQuestions(false);
      return;
    }

    if (!surveyId) {
      toast({
        title: "Survey ID not found",
        description: "Cannot generate survey without a survey ID. Please try again.",
        variant: "destructive",
      });
      setIsGeneratingQuestions(false);
      return;
    }

    if (!generatedRules || !generatedRules.rules?.survey_rules || generatedRules.rules.survey_rules.length === 0) {
      toast({
        title: "Rules not found",
        description: "Please generate rules before generating the survey.",
        variant: "destructive",
      });
      setIsGeneratingQuestions(false);
      return;
    }

    try {
      // Extract rendered_pages from the result
      // The result may be in event.detail or directly as rendered_pages
      const renderedPages = questionsResponse?.rendered_pages || questionsResponse?.detail?.rendered_pages;
      
      if (!renderedPages || renderedPages.length === 0) {
        throw new Error("No questions were generated. Please try again.");
      }

      // Transform rendered_pages to survey structure format
      // Follow the pattern from ConfigPage.tsx handleBlueprintApprove()
      const transformedPlan = {
        sections: renderedPages.map((page: any, idx: number) => ({
          title: page.name || `Section ${idx + 1}`,
          questions: page.questions.map((question: any) => ({
            text: question.question_text,
            type: question.question_type,
            options: question.options && question.options.length > 0 ? question.options : undefined,
            required: question.required,
            // Include additional metadata fields
            spec_id: question.spec_id || undefined,
            scale: question.scale || undefined,
            validation: question.validation || undefined,
            skip_logic: question.skip_logic || undefined,
          })),
        })),
        // Add rules to the structure
        rules: generatedRules.rules.survey_rules,
        rules_metadata: {
          thread_id: generatedRules.thread_id,
          critique_summary: generatedRules.critique_summary,
        },
      };

      // Save the complete survey structure (questions + rules)
      try {
        await updateSurvey.mutateAsync({ 
          id: surveyId, 
          structure: transformedPlan 
        });
      } catch (updateError) {
        // Show warning but continue - similar to ConfigPage pattern
        console.warn("Survey update failed, continuing in frontend-only mode:", updateError);
        toast({
          title: "Warning",
          description: "Survey structure saved locally but may not have been saved to the database.",
          variant: "default",
        });
      }

      // Store structure in localStorage as fallback
      try {
        localStorage.setItem(`survey_${surveyId}_structure`, JSON.stringify(transformedPlan));
        // Store thread_id for later use in BuilderPage
        if (threadId) {
          localStorage.setItem(`survey_${surveyId}_thread_id`, threadId);
        }
      } catch (e) {
        console.warn("Failed to save to localStorage:", e);
      }

      // Navigate to builder page
      console.log("✅ Survey generated successfully, navigating to builder...");
      setIsGeneratingQuestions(false);
      setLocation(`/survey_builder/builder/${surveyId}`);
    } catch (error) {
      // Error handling
      console.error("❌ Error processing generated questions:", error);
      setIsGeneratingQuestions(false);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to process generated questions.",
        variant: "destructive",
      });
    }
  };

  /**
   * Handle generate survey button click
   * Starts the question generation process with progress tracking
   */
  const handleGenerateSurvey = () => {
    // Validate required data
    if (!threadId) {
      toast({
        title: "Thread ID not found",
        description: "This survey was generated using fast mode (without planner API). Survey generation requires a survey generated with the planner API (toggle ON in config page). Please regenerate the survey with the planner API enabled.",
        variant: "destructive",
      });
      return;
    }

    if (!surveyId) {
      toast({
        title: "Survey ID not found",
        description: "Cannot generate survey without a survey ID. Please try again.",
        variant: "destructive",
      });
      return;
    }

    if (!generatedRules || !generatedRules.rules?.survey_rules || generatedRules.rules.survey_rules.length === 0) {
      toast({
        title: "Rules not found",
        description: "Please generate rules before generating the survey.",
        variant: "destructive",
      });
      return;
    }

    // Use GenerationProgress component - it handles the async generation and calls handleQuestionsComplete on success
    setIsGeneratingQuestions(true);
  };

  return (
    <div className="page-shell">
      <div className={cn("flex-1 flex flex-col min-w-0 transition-all duration-300", isSidebarOpen ? "pr-80" : "pr-12")}>
        {/* Main Content */}
        <main className="flex-1 p-6 md:p-10 max-w-5xl mx-auto w-full">
          {/* Title */}
          <h1 className="text-3xl font-display font-bold text-foreground text-center mb-8">
            Generated Survey Rules
          </h1>

          {/* Content Container */}
          <div className="surface-panel p-6 md:p-8">
            {/* Header with prompt */}
            <div className="flex items-start justify-between mb-6">
              <label className="text-base font-medium text-foreground">
                Let us know what rules you want to create:
              </label>
            </div>

            {/* Textarea Container with relative positioning for button */}
            <div className="relative">
              <Textarea
                value={ruleRequirements}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value.length <= maxCharacters) {
                    setRuleRequirements(value);
                  }
                }}
                placeholder="Optional: Describe rules, or leave empty to auto-generate."
                className="min-h-[300px] resize-none border-2 border-[#4FD1C7] focus-visible:border-[#38B2AC] focus-visible:ring-2 focus-visible:ring-[#4FD1C7]/20 pr-32 pb-16"
                maxLength={maxCharacters}
              />
              <div className="absolute bottom-3 right-28 z-10">
                <VoiceInputButton
                  languageHint={languageHintForVoice}
                  disabled={!threadId}
                  onTranscript={(t) =>
                    setRuleRequirements((prev) => (prev?.trim() ? `${prev.trim()}\n${t}` : t))
                  }
                />
              </div>
              
              {/* Character Counter - positioned at bottom left */}
              <div className="absolute bottom-3 left-3 flex items-center gap-1 text-xs text-muted-foreground">
                <Type className="w-3 h-3" />
                <span>
                  {characterCount} / {maxCharacters}
                </span>
              </div>

              {/* Generate Rules Button - positioned at bottom right */}
              <div className="absolute bottom-3 right-3">
                <Button
                  onClick={handleGenerateRules}
                  disabled={generateRules.isPending || !threadId}
                  className="bg-primary hover:brightness-105 text-primary-foreground border-0 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {generateRules.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    "Generate Rules"
                  )}
                </Button>
              </div>
            </div>
          </div>

          {/* Generated Rules Display Section */}
          {generatedRules && generatedRules.rules?.survey_rules && generatedRules.rules.survey_rules.length > 0 && (
            <div className="mt-8 space-y-4">
              <h2 className="text-2xl font-semibold text-foreground mb-4">
                Generated Rules ({generatedRules.rules.survey_rules.length})
              </h2>
              
              {/* Warnings Banner */}
              {(generatedRules.is_stale === true || (generatedRules.warnings && generatedRules.warnings.length > 0)) && (
                <Alert variant="destructive" className="mb-4">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>
                    {generatedRules.is_stale ? "Rules may be outdated" : "Warnings"}
                  </AlertTitle>
                  <AlertDescription>
                    {generatedRules.is_stale && (
                      <p className="mb-2">These rules may be based on an outdated version of the survey.</p>
                    )}
                    {generatedRules.warnings && generatedRules.warnings.length > 0 && (
                      <div>
                        <p className="mb-2 font-medium">Issues found:</p>
                        <ul className="list-disc list-inside space-y-1">
                          {generatedRules.warnings.slice(0, 5).map((warning, idx) => (
                            <li key={idx} className="text-sm">{getText(warning as any, "en")}</li>
                          ))}
                          {generatedRules.warnings.length > 5 && (
                            <li className="text-sm text-muted-foreground">
                              and {generatedRules.warnings.length - 5} more warning{generatedRules.warnings.length - 5 !== 1 ? 's' : ''}
                            </li>
                          )}
                        </ul>
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              
              <SurveyRulesDisplay
                survey={surveyWithQuestions?.survey}
                surveyRules={generatedRules.rules.survey_rules}
                brokenRuleIds={rulesValidationState?.broken_rule_ids}
                brokenReasons={rulesValidationState?.broken_reasons}
              />

              {/* Critique Summary (if available) */}
              {generatedRules.critique_summary && (
                <Card className="mt-6 bg-brand-blue/10 border-brand-blue/25">
                  <CardHeader>
                    <CardTitle className="text-lg text-blue-900">Validation Summary</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      <div>
                        <p className="text-muted-foreground">Initial Valid</p>
                        <p className="font-semibold text-green-600">{generatedRules.critique_summary.initial_validation.valid_count}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Initial Invalid</p>
                        <p className="font-semibold text-red-600">{generatedRules.critique_summary.initial_validation.invalid_count}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">After Fixing Valid</p>
                        <p className="font-semibold text-green-600">{generatedRules.critique_summary.after_fixing.valid_count}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Final Rules Count</p>
                        <p className="font-semibold text-blue-600">{generatedRules.critique_summary.final_rules_count}</p>
                      </div>
                    </div>
                    {/* Version Information */}
                    {(generatedRules.survey_version || generatedRules.rules_survey_version) && (
                      <div className="mt-4 pt-4 border-t border-blue-200">
                        <p className="text-sm font-medium text-blue-900 mb-2">Version Information</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
                          {generatedRules.survey_version && (
                            <div>
                              <p className="text-muted-foreground">Questions version</p>
                              <p className="font-semibold text-blue-700">{generatedRules.survey_version}</p>
                            </div>
                          )}
                          {generatedRules.rules_survey_version && (
                            <div>
                              <p className="text-muted-foreground">Rules version</p>
                              <p className="font-semibold text-blue-700">{generatedRules.rules_survey_version}</p>
                            </div>
                          )}
                        </div>
                        {generatedRules.survey_version && generatedRules.rules_survey_version && 
                         generatedRules.survey_version !== generatedRules.rules_survey_version && (
                          <p className="mt-2 text-sm text-yellow-700 font-medium">
                            Version mismatch detected
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Right Sidebar - History */}
      <HistorySidebar isOpen={isSidebarOpen} onToggle={() => setIsSidebarOpen(!isSidebarOpen)} />

      {/* Fixed Generate Survey Button or Progress Component - Bottom Right Corner */}
      {/* Only show when rules have been generated */}
      {generatedRules && generatedRules.rules?.survey_rules && generatedRules.rules.survey_rules.length > 0 && (
        <>
          {isGeneratingQuestions && threadId ? (
            <div className="fixed bottom-6 right-6 w-96 z-50">
              <GenerationProgress
                thread_id={threadId}
                onComplete={handleQuestionsComplete}
              />
            </div>
          ) : (
            <Button
              className="fixed bottom-6 right-6 bg-primary hover:brightness-105 text-primary-foreground border-0 shadow-lg z-50 px-6 py-3 text-base font-medium rounded-full disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={handleGenerateSurvey}
              disabled={!threadId || !surveyId}
            >
              Generate survey
            </Button>
          )}
        </>
      )}
    </div>
  );
}

