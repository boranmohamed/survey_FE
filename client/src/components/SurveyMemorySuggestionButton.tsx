import { useRef, useState } from "react";
import { Settings2, Check, Loader2, Pencil, Trash2, X } from "lucide-react";

import {
  DEMOGRAPHIC_FIELDS,
  MEMORY_VALUES,
  QUESTION_TYPES,
  MemoryUnavailableError,
  type MemoryCandidate,
  type MemoryValue,
  type MustIncludeQuestion,
  type SurveyPreference,
  disableSurveyPreference,
  editSurveyPreference,
  isPreferenceCategory,
  isSurveyMemoryEnabled,
  listSurveyPreferences,
  memoryCategoryLabel,
  memoryScopeLabel,
  memoryValueLabel,
} from "@/lib/surveyMemory";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

type Props = {
  selectedIds: string[];
  onSelectedIdsChange: (memoryIds: string[]) => void;
};

function CandidateValueEditor({
  candidate,
  onChange,
}: {
  candidate: MemoryCandidate;
  onChange: (value: MemoryValue) => void;
}) {
  if (isPreferenceCategory(candidate.category)) {
    return (
      <Select value={String(candidate.value)} onValueChange={onChange}>
        <SelectTrigger aria-label={`${memoryCategoryLabel(candidate.category)} suggested value`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MEMORY_VALUES[candidate.category].map((value) => (
            <SelectItem key={value} value={value}>{memoryValueLabel(value)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (candidate.category === "max_pages") {
    return (
      <Select value={String(candidate.value)} onValueChange={(value) => onChange(Number(value))}>
        <SelectTrigger aria-label="Maximum pages"><SelectValue /></SelectTrigger>
        <SelectContent>
          {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
            <SelectItem key={value} value={String(value)}>{value}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (candidate.category === "required_demographics") {
    const selected = new Set(Array.isArray(candidate.value) ? candidate.value as string[] : []);
    return (
      <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
        {DEMOGRAPHIC_FIELDS.map((field) => (
          <label key={field} className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox
              checked={selected.has(field)}
              onCheckedChange={(checked) => {
                const next = new Set(selected);
                if (checked === true) next.add(field); else next.delete(field);
                if (next.size > 0 && next.size <= 6) onChange(Array.from(next));
              }}
            />
            {memoryValueLabel(field)}
          </label>
        ))}
      </div>
    );
  }
  if (candidate.category === "must_include_questions") {
    const questions = (Array.isArray(candidate.value) ? candidate.value : []) as MustIncludeQuestion[];
    return (
      <div className="space-y-3 rounded-md border bg-background p-3">
        {questions.map((question, index) => (
          <div key={index} className="space-y-2">
            <Input
              value={question.intent}
              maxLength={240}
              aria-label={`Required question intent ${index + 1}`}
              onChange={(event) => onChange(questions.map((item, itemIndex) =>
                itemIndex === index ? { ...item, intent: event.target.value } : item
              ))}
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={question.response_required}
                onCheckedChange={(checked) => onChange(questions.map((item, itemIndex) =>
                  itemIndex === index ? { ...item, response_required: checked === true } : item
                ))}
              />
              Respondent must answer
            </label>
            <p className="text-xs text-muted-foreground">Answer format: Yes / No</p>
          </div>
        ))}
      </div>
    );
  }
  const selected = new Set(Array.isArray(candidate.value) ? candidate.value as string[] : []);
  return (
    <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
      {QUESTION_TYPES.map((type) => (
        <label key={type} className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox
            checked={selected.has(type)}
            onCheckedChange={(checked) => {
              const next = new Set(selected);
              if (checked === true) next.add(type); else next.delete(type);
              if (next.size > 0 && next.size <= 6) onChange(Array.from(next));
            }}
          />
          {memoryValueLabel(type)}
        </label>
      ))}
    </div>
  );
}

export function SurveyMemorySuggestionButton({ selectedIds, onSelectedIdsChange }: Props) {
  const { toast } = useToast();
  const [available, setAvailable] = useState(isSurveyMemoryEnabled());
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState<SurveyPreference[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<MemoryCandidate | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (!available) return null;

  const checkPreferences = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const saved = await listSurveyPreferences();
      setPreferences(saved);
      setEditingId(null); setEditDraft(null); setRemovingId(null);
      setCheckError(null);
      setOpen(true);
    } catch (error) {
      setPreferences([]); setOpen(true);
      setCheckError(error instanceof Error ? error.message : "The preference request failed.");
      if (error instanceof MemoryUnavailableError) setAvailable(false);
    } finally { setChecking(false); }
  };

  const beginEdit = (memory: SurveyPreference) => {
    setRemovingId(null);
    setEditingId(memory.memory_id);
    setEditDraft({
      kind: memory.kind,
      category: memory.category,
      value: memory.value,
      scope_type: memory.scope_type,
      scope_label: memory.scope_label,
    });
  };

  const saveEdit = async () => {
    if (!editingId || !editDraft || mutatingId) return;
    setMutatingId(editingId);
    try {
      const updated = await editSurveyPreference(editingId, {
        value: editDraft.value,
        scope_type: editDraft.scope_type,
        scope_label: editDraft.scope_type === "global" ? null : editDraft.scope_label,
      });
      setPreferences((current) => current.map((item) => item.memory_id === updated.memory_id ? updated : item));
      setEditingId(null); setEditDraft(null);
      toast({ title: "Preference updated", description: "The confirmed value and scope were saved." });
    } catch (error) {
      toast({
        title: "Preference was not updated",
        description: error instanceof Error ? error.message : "The backend rejected the change.",
        variant: "destructive",
      });
    } finally { setMutatingId(null); }
  };

  const removePreference = async (memoryId: string) => {
    if (mutatingId) return;
    setMutatingId(memoryId);
    try {
      await disableSurveyPreference(memoryId);
      setPreferences((current) => current.filter((item) => item.memory_id !== memoryId));
      onSelectedIdsChange(selectedIds.filter((id) => id !== memoryId));
      setRemovingId(null);
      if (editingId === memoryId) { setEditingId(null); setEditDraft(null); }
      toast({ title: "Preference removed", description: "It is disabled and can no longer be selected or applied." });
    } catch (error) {
      toast({
        title: "Preference was not removed",
        description: error instanceof Error ? error.message : "The backend rejected the change.",
        variant: "destructive",
      });
    } finally { setMutatingId(null); }
  };

  const dialogTitle = checkError ? "Saved Memory unavailable" : "Manage saved survey Memory";
  const requiredQuestionEditIsInvalid = editDraft?.category === "must_include_questions"
    && (!(Array.isArray(editDraft.value))
      || editDraft.value.length === 0
      || (editDraft.value as MustIncludeQuestion[]).some((question) => !question.intent.trim()));

  return (
    <>
      <button
        ref={triggerRef}
        type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); void checkPreferences(); }}
        disabled={checking}
        className="relative rounded-md bg-white p-1.5 text-primary/60 shadow-md transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        aria-label="Manage saved survey Memory" title="Manage saved survey Memory" data-testid="memory-management-button"
      >
        {checking ? <Loader2 className="h-5 w-5 animate-spin" /> : <Settings2 className="h-5 w-5" />}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="flex max-h-[88vh] max-w-2xl flex-col overflow-hidden"
          data-testid="memory-suggestion-result"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {checkError ? `${checkError || "Saved Memory could not be loaded."} Nothing was changed.`
                : "View, edit, change scope, or remove your saved survey preferences."}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">

          {!checkError && (
            <section className="space-y-3" aria-labelledby="saved-memory-heading">
              <div><h3 id="saved-memory-heading" className="text-sm font-semibold">Saved survey preferences</h3><p className="mt-1 text-xs text-muted-foreground">Use Generate to choose which saved preferences apply to a survey.</p></div>
              {preferences.length ? <div className="space-y-2">{preferences.map((memory) => {
                return (
                  <div key={memory.memory_id} className="rounded-lg border border-border/70 p-3" data-testid={`saved-memory-${memory.memory_id}`}>
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1 text-sm">
                        <span className="block text-xs font-medium text-muted-foreground">{memoryScopeLabel(memory)}</span>
                        <span className="font-medium">{memoryCategoryLabel(memory.category)}</span>
                        <span className="ml-2 text-muted-foreground">{memoryValueLabel(memory.value)}</span>
                      </div>
                      <div className="hidden flex-wrap items-center gap-1 sm:flex">
                        <Badge variant={memory.kind === "constraint" ? "destructive" : "secondary"}>{memory.kind === "constraint" ? "Constraint" : "Preference"}</Badge>
                      </div>
                      <Button type="button" size="icon" variant="ghost" onClick={() => beginEdit(memory)} aria-label={`Edit ${memoryCategoryLabel(memory.category)}`} title="Edit">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => { setEditingId(null); setEditDraft(null); setRemovingId(memory.memory_id); }} aria-label={`Remove ${memoryCategoryLabel(memory.category)}`} title="Remove">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    {editingId === memory.memory_id && editDraft && (
                      <div className="mt-3 space-y-3 border-t pt-3" data-testid="saved-memory-edit-form">
                        <CandidateValueEditor candidate={editDraft} onChange={(value) => setEditDraft((current) => current ? { ...current, value } : current)} />
                        <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
                          <Select value={editDraft.scope_type} onValueChange={(value: "global" | "scoped") => setEditDraft((current) => current ? { ...current, scope_type: value, scope_label: value === "global" ? null : current.scope_label || "" } : current)}>
                            <SelectTrigger aria-label="Edit memory scope"><SelectValue /></SelectTrigger>
                            <SelectContent><SelectItem value="global">All surveys</SelectItem><SelectItem value="scoped">Specific surveys</SelectItem></SelectContent>
                          </Select>
                          {editDraft.scope_type === "scoped" && <Input value={editDraft.scope_label ?? ""} maxLength={80} placeholder="e.g. Parent surveys" onChange={(event) => setEditDraft((current) => current ? { ...current, scope_label: event.target.value } : current)} aria-label="Edit scope label" />}
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button type="button" size="sm" variant="ghost" onClick={() => { setEditingId(null); setEditDraft(null); }}><X className="mr-1 h-4 w-4" />Cancel</Button>
                          <Button type="button" size="sm" onClick={() => void saveEdit()} disabled={mutatingId === memory.memory_id || requiredQuestionEditIsInvalid || (editDraft.scope_type === "scoped" && !editDraft.scope_label?.trim())}>
                            {mutatingId === memory.memory_id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />}Save changes
                          </Button>
                        </div>
                      </div>
                    )}

                    {removingId === memory.memory_id && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3" role="alert" data-testid="saved-memory-remove-confirmation">
                        <p className="text-sm">Remove this saved preference? It will be disabled and cannot be applied.</p>
                        <div className="flex gap-2">
                          <Button type="button" size="sm" variant="ghost" onClick={() => setRemovingId(null)}>Cancel</Button>
                          <Button type="button" size="sm" variant="destructive" onClick={() => void removePreference(memory.memory_id)} disabled={mutatingId === memory.memory_id}>
                            {mutatingId === memory.memory_id && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Remove
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}</div> : <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No saved memory yet.</p>}
            </section>
          )}
          </div>
          <DialogFooter><Button type="button" onClick={() => setOpen(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
