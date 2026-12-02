import { useState, useEffect } from "react";
import { useRoute, useLocation, Link } from "wouter";
import { ArrowLeft, FileQuestion, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSurvey, useGetSurveyRules, useDeleteRule, useSurveyWithQuestions } from "@/hooks/use-surveys";
import { SurveyRulesDisplay, type SurveyRuleItem } from "@/components/SurveyRulesDisplay";
import { HistorySidebar } from "@/components/HistorySidebar";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { getText } from "@/lib/bilingual";

/**
 * View Survey Rules page — loads rules via GET /api/agentic-survey/{thread_id}/rules when
 * thread_id is available; otherwise falls back to survey.structure.rules. Same card format as Rules (create) page.
 */
export default function ViewSurveyRulesPage() {
  const [, params] = useRoute("/survey_builder/survey/:id/rules");
  const [, setLocation] = useLocation();
  const surveyId = params?.id ? Number(params.id) : null;
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const { data: survey, isLoading: surveyLoading } = useSurvey(surveyId);

  const [threadId, setThreadId] = useState<string | null>(null);
  useEffect(() => {
    if (!surveyId) {
      setThreadId(null);
      return;
    }
    try {
      const stored = localStorage.getItem(`survey_${surveyId}_thread_id`);
      if (stored) {
        setThreadId(stored);
        return;
      }
      const general = localStorage.getItem("current_thread_id");
      setThreadId(general);
    } catch {
      setThreadId(null);
    }
  }, [surveyId]);

  const { data: apiRules, isLoading: rulesLoading } = useGetSurveyRules(threadId);
  const { data: surveyWithQuestions } = useSurveyWithQuestions(threadId);
  const deleteRule = useDeleteRule();
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);

  const [rulesValidationState, setRulesValidationState] = useState<{
    broken_rule_ids: string[];
    broken_reasons: Record<string, string[]>;
  } | null>(null);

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
      const parsed = JSON.parse(raw) as {
        broken_rule_ids?: string[];
        broken_reasons?: Record<string, string[]>;
      };
      setRulesValidationState({
        broken_rule_ids: Array.isArray(parsed.broken_rule_ids) ? parsed.broken_rule_ids : [],
        broken_reasons:
          parsed.broken_reasons && typeof parsed.broken_reasons === "object" ? parsed.broken_reasons : {},
      });
    } catch {
      setRulesValidationState(null);
    }
  }, [surveyId]);

  const structure = survey?.structure as
    | { sections?: unknown[]; rules?: SurveyRuleItem[] }
    | null
    | undefined;
  const structureRules: SurveyRuleItem[] = Array.isArray(structure?.rules) ? structure.rules : [];
  const apiRulesList: SurveyRuleItem[] = Array.isArray(apiRules?.rules?.survey_rules)
    ? (apiRules.rules.survey_rules as SurveyRuleItem[])
    : [];
  const rules: SurveyRuleItem[] = apiRulesList.length > 0 ? apiRulesList : structureRules;
  const isLoading = surveyLoading || (!!threadId && rulesLoading);
  const usedApi = apiRulesList.length > 0;

  // Broken/flagged state: prefer per-rule status and broken_reasons from GET rules (BE doc section 4)
  // when we have API rules; otherwise use localStorage snapshot from last update (rules_validation).
  const brokenFromApi =
    usedApi && apiRulesList.some((r) => r.status === "broken" || (r.broken_reasons && r.broken_reasons.length > 0))
      ? (() => {
          const ids: string[] = [];
          const reasons: Record<string, string[]> = {};
          apiRulesList.forEach((r) => {
            const id = r.meta_rule?.rule_id;
            if (!id) return;
            if (r.status === "broken" || (r.broken_reasons && r.broken_reasons.length > 0)) {
              ids.push(id);
              reasons[id] = Array.isArray(r.broken_reasons) ? r.broken_reasons : [];
            }
          });
          return { broken_rule_ids: ids, broken_reasons: reasons };
        })()
      : null;
  const brokenRuleIds = brokenFromApi?.broken_rule_ids ?? rulesValidationState?.broken_rule_ids ?? [];
  const brokenReasons = brokenFromApi?.broken_reasons ?? rulesValidationState?.broken_reasons ?? {};

  const handleDeleteBrokenRule = async (ruleId: string) => {
    if (!threadId) return;
    setDeletingRuleId(ruleId);
    try {
      await deleteRule.mutateAsync({ thread_id: threadId, rule_id: ruleId });
    } finally {
      setDeletingRuleId(null);
    }
  };

  return (
    <div className="page-shell">
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-300 ${isSidebarOpen ? "pr-80" : "pr-12"}`}
      >
        <header className="bg-white border-b border-border sticky top-0 z-40">
          <div className="max-w-4xl mx-auto px-6 py-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setLocation(surveyId ? `/survey_builder/builder/${surveyId}` : "/survey_builder")}
                  aria-label="Back"
                >
                  <ArrowLeft className="h-5 w-5" />
                </Button>
                <div>
                  <h1 className="text-xl font-semibold text-foreground">
                    Survey Rules {survey?.name ? `— ${getText(survey.name as any, "en")}` : "— Untitled Survey"}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {rules.length > 0
                      ? `${rules.length} rule${rules.length !== 1 ? "s" : ""} saved with this survey`
                      : "Rules saved with this survey (same view as when creating rules)."}
                  </p>
                </div>
              </div>
              {surveyId && (
                <Link href={`/survey_builder/rules/${surveyId}`}>
                  <Button variant="outline" size="sm">
                    Create / Edit Rules
                  </Button>
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="max-w-4xl mx-auto px-6 py-8 flex-1">
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <div className="animate-pulse text-muted-foreground">Loading survey…</div>
            </div>
          ) : !survey ? (
            <div className="rounded-lg border border-border bg-card p-8 text-center">
              <p className="text-muted-foreground">Survey not found.</p>
              <Button variant="ghost" className="mt-2 underline underline-offset-4" onClick={() => setLocation("/survey_builder")}>
                Back to home
              </Button>
            </div>
          ) : rules.length === 0 ? (
            <div className="rounded-lg border border-border bg-card p-12 text-center">
              <FileQuestion className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
              <h2 className="text-lg font-semibold text-foreground mb-2">No rules yet</h2>
              <p className="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
                This survey doesn’t have any rules saved. Create rules from the Rules page and generate the survey to
                save them here.
              </p>
              {surveyId && (
                <Link href={`/survey_builder/rules/${surveyId}`}>
                  <Button>Go to Create / Edit Rules</Button>
                </Link>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {usedApi && (apiRules?.is_stale === true || (apiRules?.warnings && apiRules.warnings.length > 0)) && (
                <Alert variant="destructive" className="mb-4">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>
                    {apiRules?.is_stale ? "Rules may be outdated" : "Warnings"}
                  </AlertTitle>
                  <AlertDescription>
                    {apiRules?.is_stale && (
                      <p className="mb-2">
                        These rules may reference questions that no longer exist in the current survey.
                        {apiRules?.invalid_spec_ids && apiRules.invalid_spec_ids.length > 0 && (
                          <> Missing spec_ids: {apiRules.invalid_spec_ids.join(", ")}</>
                        )}
                      </p>
                    )}
                    {apiRules?.warnings && apiRules.warnings.length > 0 && (
                      <ul className="list-disc list-inside space-y-1 text-sm mt-2">
                        {apiRules.warnings.slice(0, 5).map((w, i) => (
                          <li key={i}>{getText(w as any, "en")}</li>
                        ))}
                        {apiRules.warnings.length > 5 && (
                          <li className="text-muted-foreground">and {apiRules.warnings.length - 5} more</li>
                        )}
                      </ul>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              {usedApi && apiRules?.saved_at && (
                <p className="text-xs text-muted-foreground">
                  Saved at {new Date(apiRules.saved_at).toLocaleString()}
                </p>
              )}
              <h2 className="text-2xl font-semibold text-foreground">
                Rules ({rules.length})
              </h2>
              <SurveyRulesDisplay
                survey={surveyWithQuestions?.survey}
                surveyRules={rules}
                brokenRuleIds={brokenRuleIds}
                brokenReasons={brokenReasons}
                onDeleteBrokenRule={handleDeleteBrokenRule}
                deletingRuleId={deletingRuleId}
              />
            </div>
          )}
        </main>
      </div>

      <HistorySidebar isOpen={isSidebarOpen} onToggle={() => setIsSidebarOpen(!isSidebarOpen)} />
    </div>
  );
}
