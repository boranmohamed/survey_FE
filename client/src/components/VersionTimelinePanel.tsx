import { useState, useCallback, type MouseEvent } from "react";
import { History, FileText, ListChecks, Loader2, RotateCcw, MessageSquareText } from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SurveyVersionTimelineItem } from "@shared/routes";
import { StoredUpdatePromptDialog } from "@/components/StoredUpdatePromptDialog";

/**
 * VersionTimelinePanel - Displays survey version history in a clean timeline.
 * Shows version number, saved_at, active badge, and optional has_plan/has_questions indicators.
 * User can click a version to view it, and revert to non-active versions.
 */

interface VersionTimelinePanelProps {
  /** Timeline items - should be sorted newest first by caller */
  timeline: SurveyVersionTimelineItem[];
  /** The currently active (live) version number */
  activeVersion: number;
  /** The version currently being viewed (undefined = viewing active/latest) */
  selectedVersion: number | undefined;
  /** Callback when user selects a version to view */
  onSelectVersion: (version: number) => void;
  /** Callback when user clicks "Revert to this version" (for non-active versions only) */
  onRevert?: (version: number) => void;
  /** Whether the timeline is loading */
  isLoading?: boolean;
  /** Whether a revert is in progress (disables revert buttons) */
  isReverting?: boolean;
  /** Error message if timeline fetch failed */
  error?: string | null;
  /** Optional: close handler for when panel is in a sheet/modal */
  onClose?: () => void;
  /** When set, each row shows a control to load the canonical stored update prompt for that version */
  threadId?: string | null;
}

export function VersionTimelinePanel({
  timeline,
  activeVersion,
  selectedVersion,
  onSelectVersion,
  onRevert,
  isLoading = false,
  isReverting = false,
  error = null,
  threadId = null,
}: VersionTimelinePanelProps) {
  const [promptDialogVersion, setPromptDialogVersion] = useState<number | null>(null);

  const openStoredPromptForVersion = useCallback((version: number, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!threadId) return;
    setPromptDialogVersion(version);
  }, [threadId]);

  // selectedVersion undefined => user is viewing active/latest
  const isViewingActive = selectedVersion === undefined || selectedVersion === activeVersion;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-border">
        <h3 className="font-display font-bold text-lg text-foreground flex items-center gap-2">
          <History className="w-5 h-5" />
          Version History
        </h3>
        <p className="text-sm text-muted-foreground mt-1">
          {isViewingActive
            ? "Viewing active version"
            : `Viewing historical version #${selectedVersion}`}
        </p>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Loading versions...</p>
          </div>
        ) : error ? (
          <div className="rounded-lg border border-destructive/50 bg-destructive/5 p-4">
            <p className="text-sm text-destructive">{error}</p>
          </div>
        ) : !timeline || timeline.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-sm">
            No version history yet
          </div>
        ) : (
          <ul className="space-y-2">
            {timeline.map((item) => {
              const isActive = item.is_active;
              const isSelected =
                selectedVersion !== undefined
                  ? item.version === selectedVersion
                  : item.version === activeVersion;
              const savedAt = (() => {
                try {
                  return format(new Date(item.saved_at), "MMM d, yyyy · h:mm a");
                } catch {
                  return item.saved_at;
                }
              })();

              return (
                <li key={item.version}>
                  <div
                    className={cn(
                      "p-3 rounded-lg border transition-all",
                      isSelected
                        ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                        : "border-transparent"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectVersion(item.version)}
                      className={cn(
                        "w-full text-left hover:bg-muted/50 rounded transition-colors",
                        "-m-1 p-1"
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-foreground">
                              Version #{item.version}
                            </span>
                            {isActive && (
                              <Badge variant="default" className="text-xs">
                                Active
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">Saved at {savedAt}</p>
                          {/* Optional indicators for has_plan and has_questions */}
                          <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                            <span
                              className={cn(
                                "flex items-center gap-1",
                                item.has_plan ? "text-foreground/80" : "opacity-50"
                              )}
                              title={item.has_plan ? "Has plan" : "No plan"}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Plan
                            </span>
                            <span
                              className={cn(
                                "flex items-center gap-1",
                                item.has_questions ? "text-foreground/80" : "opacity-50"
                              )}
                              title={item.has_questions ? "Has questions" : "No questions"}
                            >
                              <ListChecks className="w-3.5 h-3.5" />
                              Questions
                            </span>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="text-xs font-medium text-primary shrink-0">Viewing</span>
                        )}
                      </div>
                    </button>
                    {/* Stored update instruction for this snapshot (read-only API) */}
                    {threadId && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-2 w-full text-xs justify-start"
                        onClick={(e) => openStoredPromptForVersion(item.version, e)}
                        type="button"
                      >
                        <MessageSquareText className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                        View stored prompt
                      </Button>
                    )}
                    {/* Revert button - only for non-active versions */}
                    {!isActive && onRevert && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-2 w-full text-xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRevert(item.version);
                        }}
                        disabled={isReverting}
                      >
                        {isReverting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                        )}
                        Revert to this version
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <StoredUpdatePromptDialog
        open={promptDialogVersion !== null}
        onOpenChange={(open) => {
          if (!open) setPromptDialogVersion(null);
        }}
        threadId={threadId}
        version={promptDialogVersion}
      />
    </div>
  );
}
