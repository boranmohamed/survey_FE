type TranscriptionResponse = unknown;

const TRANSCRIBE_URL = "http://192.168.2.30:8008/api/voice/transcription/transcribe";

function tryExtractTranscript(data: TranscriptionResponse): string | null {
  if (!data || typeof data !== "object") return null;

  const candidateKeys = [
    "text",
    "transcript",
    "transcription",
    "result",
    "output",
    "message",
  ] as const;

  for (const key of candidateKeys) {
    const v = (data as any)[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }

  // Fallback: if API returns { data: { text: "..." } } etc.
  for (const key of ["data", "payload", "response"] as const) {
    const nested = (data as any)[key];
    if (nested && typeof nested === "object") {
      const nestedText = tryExtractTranscript(nested);
      if (nestedText) return nestedText;
    }
  }

  return null;
}

export async function transcribeAudio(args: {
  audioBlob: Blob;
  languageHint?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const form = new FormData();

  // Backend validates file type by extension; keep this aligned with supported types.
  const mime = args.audioBlob.type || "";
  const filename = mime.startsWith("audio/wav")
    ? "recording.wav"
    : mime.startsWith("audio/mpeg")
      ? "recording.mp3"
      : mime.startsWith("audio/mp4") || mime.startsWith("audio/x-m4a")
        ? "recording.m4a"
        : mime.startsWith("audio/flac")
          ? "recording.flac"
          : mime.startsWith("audio/ogg")
            ? "recording.ogg"
            : mime.startsWith("audio/aac")
              ? "recording.aac"
              : mime.startsWith("audio/x-ms-wma") || mime.startsWith("audio/wma")
                ? "recording.wma"
                : // Fallback: still provide a supported extension if the recorder returns odd mime strings.
                  "recording.ogg";

  form.append("audio_file", args.audioBlob, filename);
  if (args.languageHint && args.languageHint.trim()) {
    form.append("language_hint", args.languageHint.trim());
  }

  const res = await fetch(TRANSCRIBE_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
    },
    body: form,
    signal: args.signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Voice transcription failed (${res.status}). ${body}`.trim());
  }

  const data = (await res.json().catch(() => null)) as TranscriptionResponse;
  const transcript = tryExtractTranscript(data);
  if (!transcript) {
    throw new Error("Voice transcription succeeded but returned no transcript text.");
  }
  return transcript;
}
