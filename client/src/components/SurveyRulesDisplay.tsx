import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, Unlock } from "lucide-react";
import { cn } from "@/lib/utils";
import { getText, type BilingualText } from "@/lib/bilingual";
import type { SurveyQuestionLabels } from "@/lib/plannerBackend";

export type SurveyRuleItem = {
  meta_rule: {
    rule_id: string;
    rule_type: string;
    description_en: string;
    description_ar?: string;
  };
  /** Persisted validation state from backend: "valid" | "broken" (per BE doc section 4). */
  status?: "valid" | "broken";
  /** Human-readable reasons when status === "broken" (per BE doc). */
  broken_reasons?: string[];
  conditions?: Array<{
    left_side: { type: string; question_id: string; data_type?: string };
    operator: string;
    right_side?: { type: string; value: unknown; data_type?: string };
  }>;
  actions?: Array<{
    type: string;
    action_element: string | string[];
    message_en?: string;
    message_ar?: string;
    sequence?: number;
    action_answer?: string;
  }>;
};

function getRuleTypeInfo(ruleType: string) {
  switch (ruleType) {
    case "error_message":
      return { icon: AlertCircle, color: "text-red-600", bgColor: "bg-red-50", borderColor: "border-red-200" };
    case "warning_message":
      return { icon: AlertCircle, color: "text-yellow-600", bgColor: "bg-yellow-50", borderColor: "border-yellow-200" };
    case "hide_question":
    case "hide_answer":
      return { icon: EyeOff, color: "text-brand-purple", bgColor: "bg-brand-purple/10", borderColor: "border-brand-purple/25" };
    case "show_question":
    case "show_answer":
      return { icon: Eye, color: "text-brand-blue", bgColor: "bg-brand-blue/10", borderColor: "border-brand-blue/25" };
    case "disable_question":
      return { icon: Lock, color: "text-brand-tan", bgColor: "bg-brand-beige/40", borderColor: "border-brand-tan/30" };
    case "enable_question":
      return { icon: Unlock, color: "text-brand-olive", bgColor: "bg-brand-olive/15", borderColor: "border-brand-olive/30" };
    default:
      return { icon: CheckCircle2, color: "text-primary", bgColor: "bg-primary/5", borderColor: "border-primary/20" };
  }
}

type SurveyRulesDisplayProps = {
  surveyRules: SurveyRuleItem[];
  brokenRuleIds?: string[];
  brokenReasons?: Record<string, string[]>;
  onDeleteBrokenRule?: (ruleId: string) => void;
  deletingRuleId?: string | null;
  survey?: SurveyQuestionLabels;
};

export function SurveyRulesDisplay({
  surveyRules,
  brokenRuleIds = [],
  brokenReasons = {},
  onDeleteBrokenRule,
  deletingRuleId = null,
  survey,
}: SurveyRulesDisplayProps) {
  if (!surveyRules || surveyRules.length === 0) {
    return null;
  }

  const controls = survey?.pages?.flatMap(page => page.controls ?? []) ?? [];
  const byId = new Map(controls.flatMap(control => [[control.id, control], [control.spec_id ?? control.id, control]]));
  const localized = (label: BilingualText | undefined) => {
    if (survey?.language === "both") return Array.from(new Set([getText(label, "en"), getText(label, "ar")])).filter(Boolean).join(" / ");
    return getText(label, survey?.language === "ar" ? "ar" : "en");
  };
  const question = (id?: string) => localized(id ? byId.get(id)?.label : undefined) || id || "—";
  const answer = (id: string | undefined, value: unknown): string => {
    if (Array.isArray(value)) return value.map(item => answer(id, item)).join(", ");
    const options = id ? byId.get(id)?.settings?.props?.options : undefined;
    return localized(options?.find(option => option.id === String(value))?.label) || String(value ?? "");
  };

  return (
    <div className="space-y-4">
      {surveyRules.map((rule, index) => {
        const typeInfo = getRuleTypeInfo(rule.meta_rule?.rule_type ?? "");
        const Icon = typeInfo.icon;
        const ruleId = rule.meta_rule?.rule_id ?? "";
        const brokenByApi = rule.status === "broken";
        const brokenBySnapshot = brokenRuleIds.includes(ruleId);
        const isBroken = brokenByApi || brokenBySnapshot;
        const reasons =
          (Array.isArray(rule.broken_reasons) ? rule.broken_reasons : undefined) ??
          (ruleId ? brokenReasons[ruleId] : undefined) ??
          [];

        return (
          <Card
            key={index}
            className={cn(
              typeInfo.bgColor,
              typeInfo.borderColor,
              "border-2",
              isBroken && "border-destructive/60 ring-1 ring-destructive/20"
            )}
          >
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
                  <Icon className={`w-5 h-5 ${typeInfo.color}`} />
                  <span className={typeInfo.color}>
                    {rule.meta_rule?.rule_id}: {(rule.meta_rule?.rule_type ?? "")
                      .replace(/_/g, " ")
                      .replace(/\b\w/g, (l) => l.toUpperCase())}
                  </span>
                  {isBroken && (
                    <Badge variant="destructive" className="shrink-0">
                      Broken
                    </Badge>
                  )}
                </CardTitle>

                {isBroken && ruleId && onDeleteBrokenRule && (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={deletingRuleId === ruleId}
                    onClick={() => onDeleteBrokenRule(ruleId)}
                  >
                    {deletingRuleId === ruleId ? "Deleting..." : "Delete rule"}
                  </Button>
                )}
              </div>
              {isBroken && reasons.length > 0 && (
                <div className="mt-2 text-sm text-destructive">
                  <p className="font-medium mb-1">Reasons:</p>
                  <ul className="list-disc list-inside space-y-0.5">
                    {reasons.map((reason, i) => (
                      <li key={i}>{getText(reason as any, "en")}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-sm font-medium text-foreground mb-1">Description:</p>
                <p className="text-sm text-muted-foreground">{getText(rule.meta_rule?.description_en as any, "en") || "—"}</p>
                {rule.meta_rule?.description_ar && (
                  <p className="text-sm text-muted-foreground mt-1" dir="rtl">
                    {getText(rule.meta_rule.description_ar as any, "ar")}
                  </p>
                )}
              </div>

              {rule.conditions && rule.conditions.length > 0 && (
                <div>
                  <p className="text-sm font-medium text-foreground mb-2">Conditions:</p>
                  <div className="space-y-2">
                    {rule.conditions.map((condition, condIdx) => {
                      const isUnaryOperator =
                        condition.right_side === undefined ||
                        ["is_null", "is_not_null", "is_empty", "is_not_empty"].includes(
                          (condition.operator ?? "").toLowerCase()
                        );
                      return (
                        <div key={condIdx} className="bg-white/50 rounded-md p-3 border border-border/50">
                          <div className="text-sm">
                            <span className="font-medium">{question(condition.left_side?.question_id)}</span>{" "}
                            <span className="text-muted-foreground">
                              {(condition.operator ?? "").replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase())}
                            </span>
                            {!isUnaryOperator && condition.right_side && (
                              <>
                                {" "}
                                <span className="font-medium">
                                  {condition.right_side.type === "question"
                                    ? question(String(condition.right_side.value))
                                    : answer(condition.left_side?.question_id, condition.right_side.value)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {rule.actions && rule.actions.length > 0 && (
                <div>
                  <p className="text-sm font-medium text-foreground mb-2">Actions:</p>
                  <div className="space-y-2">
                    {rule.actions.map((action, actionIdx) => (
                      <div key={actionIdx} className="bg-white/50 rounded-md p-3 border border-border/50">
                        <div className="text-sm">
                          <span className="font-medium">
                            {(action.type ?? "").replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase())}
                          </span>{" "}
                          <span className="text-muted-foreground">on</span>{" "}
                          <span className="font-medium">{[action.action_element].flat().map(question).join(", ")}</span>
                          {action.message_en && (
                            <div className="mt-1 text-muted-foreground">
                              <span className="text-xs">EN: </span>
                              {getText(action.message_en as any, "en")}
                            </div>
                          )}
                          {action.message_ar && (
                            <div className="mt-1 text-muted-foreground" dir="rtl">
                              <span className="text-xs">AR: </span>
                              {getText(action.message_ar as any, "ar")}
                            </div>
                          )}
                          {action.action_answer && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              Answer: {answer(typeof action.action_element === "string" ? action.action_element : undefined, action.action_answer)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
