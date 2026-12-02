import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type GenerateMemoryPreflight,
  type MemoryCandidate,
  memoryDecisionCopy,
  memoryDecisionDisplayLabel,
  memorySelectionConflictMessage,
  memoryScopeLabel,
  memoryValuesEqual,
} from "@/lib/surveyMemory";

type Props = {
  preflight: GenerateMemoryPreflight | null;
  busy: boolean;
  onCancel: () => void;
  onContinue: (confirmedSuggestions: MemoryCandidate[], selectedMemoryIds: string[]) => Promise<void>;
};

type DecisionRowProps = {
  action: "Remember" | "Use";
  checked: boolean;
  memory: MemoryCandidate;
  onCheckedChange: (checked: boolean) => void;
  stacked: boolean;
  disabled?: boolean;
};

function DecisionRow({ action, checked, memory, onCheckedChange, stacked, disabled = false }: DecisionRowProps) {
  const scope = memoryScopeLabel(memory);
  const displayLabel = memoryDecisionDisplayLabel(memory);

  return (
    <label className={`flex items-start gap-3 py-2.5 ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(nextChecked) => onCheckedChange(nextChecked === true)}
        aria-label={`${action} ${scope}: ${displayLabel}`}
        className="mt-0.5"
      />
      <span className="min-w-0 break-words text-sm leading-5">
        <span className={stacked ? "block font-medium text-foreground" : "font-medium text-foreground"}>{scope}</span>
        <span className={stacked ? "block text-muted-foreground" : "text-muted-foreground"}>
          {stacked ? displayLabel : ` — ${displayLabel}`}
        </span>
      </span>
    </label>
  );
}

export function SurveyMemoryDecisionDialog({ preflight, busy, onCancel, onContinue }: Props) {
  const [suggestionIndexes, setSuggestionIndexes] = useState<Set<number>>(new Set());
  const [recommendationIds, setRecommendationIds] = useState<Set<string>>(new Set());
  const [selectionConflict, setSelectionConflict] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    setSuggestionIndexes(new Set());
    setRecommendationIds(new Set());
    setSelectionConflict(null);
    submittingRef.current = false;
  }, [preflight?.prompt_fingerprint]);

  const submit = async (withSelections: boolean) => {
    if (!preflight || busy || submittingRef.current) return;
    submittingRef.current = true;
    try {
      await onContinue(
        withSelections
          ? preflight.suggestions.filter((_, index) => suggestionIndexes.has(index))
          : [],
        withSelections ? Array.from(recommendationIds).slice(0, 6) : [],
      );
    } finally {
      submittingRef.current = false;
    }
  };

  const selectedCount = suggestionIndexes.size + recommendationIds.size;
  const suggestions = preflight?.suggestions ?? [];
  const recommendations = preflight?.recommendations ?? [];
  const selectedRequiredQuestionCount = recommendations.reduce((count, memory) => {
    if (!recommendationIds.has(memory.memory_id) || memory.category !== "must_include_questions") return count;
    return count + (Array.isArray(memory.value) ? memory.value.length : 0);
  }, 0);
  const copy = memoryDecisionCopy(suggestions.length, recommendations.length);

  return (
    <Dialog open={Boolean(preflight)} onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent
        className="flex max-h-[70vh] w-[calc(100vw-2rem)] max-w-md flex-col gap-4 overflow-hidden p-5 sm:p-6"
        data-testid="memory-decision-dialog"
      >
        <DialogHeader className="space-y-0 pr-6">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="sr-only">
            Choose which preferences to remember or use, then continue.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {suggestions.length ? (
            <section aria-labelledby="remember-heading" className="space-y-1.5">
              <h3 id="remember-heading" className={copy.showSections ? "text-sm font-semibold" : "sr-only"}>Remember</h3>
              <div className="divide-y divide-border/60 rounded-md bg-muted/35 px-3">
                {suggestions.map((suggestion, index) => (
                  <DecisionRow
                    key={`${suggestion.category}:${index}`}
                    action="Remember"
                    checked={suggestionIndexes.has(index)}
                    memory={suggestion}
                    stacked={!copy.showSections && suggestions.length === 1}
                    onCheckedChange={(checked) => setSuggestionIndexes((current) => {
                      const next = new Set(current);
                      if (checked) next.add(index); else next.delete(index);
                      return next;
                    })}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {recommendations.length ? (
            <section aria-labelledby="use-now-heading" className="space-y-1.5">
              <h3 id="use-now-heading" className={copy.showSections ? "text-sm font-semibold" : "sr-only"}>Use now</h3>
              <div className="divide-y divide-border/60 rounded-md bg-muted/35 px-3">
                {recommendations.map((memory) => (
                  <DecisionRow
                    key={memory.memory_id}
                    action="Use"
                    checked={recommendationIds.has(memory.memory_id)}
                    memory={memory}
                    stacked={!copy.showSections && recommendations.length === 1}
                    disabled={memory.category === "must_include_questions"
                      && !recommendationIds.has(memory.memory_id)
                      && selectedRequiredQuestionCount
                        + (Array.isArray(memory.value) ? memory.value.length : 0) > 6}
                    onCheckedChange={(checked) => setRecommendationIds((current) => {
                      const next = new Set(current);
                      if (checked) {
                        const conflicting = recommendations.find((candidate) =>
                          current.has(candidate.memory_id)
                          && candidate.category === memory.category
                          && !memoryValuesEqual(candidate.value, memory.value)
                        );
                        if (conflicting) {
                          setSelectionConflict(memorySelectionConflictMessage(memory.category));
                          return current;
                        }
                        setSelectionConflict(null);
                        if (next.size < 6) next.add(memory.memory_id);
                      } else {
                        next.delete(memory.memory_id);
                        setSelectionConflict(null);
                      }
                      return next;
                    })}
                  />
                ))}
              </div>
            </section>
          ) : null}
          {selectionConflict ? (
            <p role="alert" className="text-sm text-destructive" data-testid="memory-selection-conflict">
              {selectionConflict}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2 pt-1 sm:justify-end">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void submit(false)}>
            Skip
          </Button>
          <Button type="button" disabled={busy || selectedCount === 0} onClick={() => void submit(true)}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {copy.primaryAction}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
