// SSE_STREAMING

import { useEffect } from "react";
import { useGenerateQuestionsStream } from "../hooks/use-surveys";
import { Button } from "./ui/button";
import { Progress } from "./ui/progress";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

interface Props {
  thread_id: string;
  onComplete: (result: any) => void;
}

export function GenerationProgress({ thread_id, onComplete }: Props) {
  const { start, cancel, isStreaming, progress, currentMessage, stage, error, result }
    = useGenerateQuestionsStream(thread_id);

  // Auto-start generation when component mounts
  useEffect(() => {
    if (!isStreaming && !result && !error) {
      start();
    }
  }, [start, isStreaming, result, error]);

  useEffect(() => {
    if (result) {
      onComplete(result);
    }
  }, [result, onComplete]);

  const stageLabels: Record<string, string> = {
    started: "Starting",
    materializing: "Materializing",
    reconciling: "Reconciling",
    writing_batch: "Writing Batch",
    batch_complete: "Batch Complete",
    validating: "Validating",
    validation_passed: "Validation Passed",
    validation_failed: "Validation Failed",
    fixing: "Fixing",
    fix_complete: "Fix Complete",
    saving: "Saving",
    done: "Done",
    error: "Error"
  };

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>Question Generation Progress</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isStreaming && (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  {stageLabels[stage] || stage || "Processing..."}
                </span>
                <span className="font-medium">{progress}%</span>
              </div>
              <Progress value={progress} className="h-2" />
            </div>

            <div className="text-sm text-muted-foreground">
              {currentMessage}
            </div>

            <Button onClick={cancel} variant="outline" className="w-full">
              Cancel
            </Button>
          </>
        )}

        {error && (
          <div className="space-y-2">
            <div className="text-sm text-destructive font-medium">
              Error: {error}
            </div>
            <Button onClick={start} variant="outline" className="w-full">
              Retry
            </Button>
          </div>
        )}

        {result && !isStreaming && (
          <div className="text-sm text-green-600 font-medium">
            Generation completed successfully!
          </div>
        )}
      </CardContent>
    </Card>
  );
}
