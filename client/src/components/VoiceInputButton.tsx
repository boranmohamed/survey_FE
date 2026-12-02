import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, Square, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { transcribeAudio } from "@/lib/voiceTranscription";
import { useToast } from "@/hooks/use-toast";

type Props = {
  languageHint?: string;
  disabled?: boolean;
  onTranscript: (text: string) => void;
  className?: string;
};

function pickMimeType(): string | null {
  if (typeof window === "undefined") return null;
  const MR = (window as any).MediaRecorder as typeof MediaRecorder | undefined;
  if (!MR) return null;

  const candidates = [
    "audio/ogg;codecs=opus",
    "audio/ogg",
    "audio/webm;codecs=opus",
    "audio/webm",
  ];
  for (const c of candidates) {
    if (MR.isTypeSupported?.(c)) return c;
  }
  return "";
}

export function VoiceInputButton({ languageHint, disabled, onTranscript, className }: Props) {
  const { toast } = useToast();
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [hasSupport, setHasSupport] = useState(true);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const mimeType = useMemo(() => pickMimeType(), []);

  useEffect(() => {
    const ok =
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== "undefined";
    setHasSupport(ok);
  }, []);

  const stopStreamTracks = () => {
    for (const t of streamRef.current?.getTracks?.() ?? []) t.stop();
    streamRef.current = null;
  };

  const start = async () => {
    if (disabled) return;
    if (!hasSupport) {
      toast({
        title: "Voice input not supported",
        description: "This browser does not support audio recording.",
        variant: "destructive",
      });
      return;
    }
    if (isTranscribing || isRecording) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;

      recorder.ondataavailable = (e: BlobEvent) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onerror = () => {
        toast({
          title: "Recording error",
          description: "Failed while recording audio.",
          variant: "destructive",
        });
      };

      recorder.onstop = async () => {
        try {
          setIsTranscribing(true);
          abortRef.current?.abort();
          abortRef.current = new AbortController();

          const audioBlob = new Blob(chunksRef.current, {
            type: recorder.mimeType || (typeof mimeType === "string" ? mimeType : "") || "audio/webm",
          });
          const text = await transcribeAudio({
            audioBlob,
            languageHint,
            signal: abortRef.current.signal,
          });
          onTranscript(text);
        } catch (e) {
          toast({
            title: "Transcription failed",
            description: e instanceof Error ? e.message : String(e),
            variant: "destructive",
          });
        } finally {
          setIsTranscribing(false);
          stopStreamTracks();
          setIsRecording(false);
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (e) {
      stopStreamTracks();
      toast({
        title: "Microphone permission denied",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    }
  };

  const stop = () => {
    if (!isRecording) return;
    try {
      recorderRef.current?.stop();
    } catch {
      stopStreamTracks();
      setIsRecording(false);
    }
  };

  // cleanup on unmount
  useEffect(() => {
    return () => {
      try {
        abortRef.current?.abort();
      } catch {}
      try {
        recorderRef.current?.stop();
      } catch {}
      stopStreamTracks();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDisabled = disabled || !hasSupport || isTranscribing;
  const title = !hasSupport
    ? "Voice input not supported in this browser"
    : isRecording
      ? "Stop recording"
      : "Start recording";

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={className}
      disabled={isDisabled}
      onClick={isRecording ? stop : start}
      title={title}
      aria-label="Voice input"
    >
      {isTranscribing ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : isRecording ? (
        <Square className="w-4 h-4" />
      ) : (
        <Mic className="w-4 h-4" />
      )}
    </Button>
  );
}
