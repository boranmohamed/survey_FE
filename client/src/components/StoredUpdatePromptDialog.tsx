import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { getStoredUpdatePrompt } from "@/lib/plannerBackend";

/** Shown when the snapshot exists but no update_prompt was persisted for that version */
export const NO_STORED_PROMPT_MESSAGE = "No stored prompt available for this version";

type StoredUpdatePromptDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadId: string | null | undefined;
  /** Planner survey-plan version number; fetch skipped if null */
  version: number | null;
};

/**
 * Read-only dialog: loads GET .../stored-update-prompt?version= when opened.
 * Shared by Version History rows and the main builder header button.
 */
export function StoredUpdatePromptDialog({
  open,
  onOpenChange,
  threadId,
  version,
}: StoredUpdatePromptDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatePrompt, setUpdatePrompt] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!open || !threadId || version == null) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUpdatePrompt(undefined);
    getStoredUpdatePrompt(threadId, version)
      .then((data) => {
        if (cancelled) return;
        const raw = data.update_prompt;
        const resolved =
          typeof raw === "string" && raw.trim().length > 0 ? raw : null;
        setUpdatePrompt(resolved);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, threadId, version]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col gap-0 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Stored update prompt
            {version != null ? ` · version #${version}` : ""}
          </DialogTitle>
          <DialogDescription>
            The instruction saved with this version&apos;s generated-questions snapshot (if the
            backend stored one).
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4 max-h-[min(60vh,28rem)] overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm">
          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              Loading…
            </div>
          ) : error ? (
            <p className="text-destructive">{error}</p>
          ) : updatePrompt === null ? (
            <p className="text-muted-foreground">{NO_STORED_PROMPT_MESSAGE}</p>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-sans text-foreground">
              {updatePrompt}
            </pre>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
