import type { GenerationCapabilities } from "@shared/routes";

export const GENERATION_IDEMPOTENCY_CAPABILITY = "durable-v1";

export class GenerationUncertainError extends Error {
  constructor(public readonly generationRequestId: string) {
    super(
      "Generation is taking longer than expected. It may still have completed. Retry to safely resume the same request.",
    );
    this.name = "GenerationUncertainError";
  }
}

function generationTimeoutMs(applicationDeadlineSeconds?: number): number {
  const defaultTimeout = applicationDeadlineSeconds && Number.isFinite(applicationDeadlineSeconds)
    ? applicationDeadlineSeconds * 1_000 + 10_000
    : 190_000;
  const raw = Number((import.meta as any).env?.VITE_SURVEY_GENERATION_TIMEOUT_MS ?? defaultTimeout);
  return Math.max(30_000, Math.min(Number.isFinite(raw) ? raw : defaultTimeout, 910_000));
}

let cachedCapabilities: GenerationCapabilities | null = null;
let cachedCapabilitiesKey: string | null = null;

export async function fetchGenerationCapabilities(
  fetchImpl: typeof globalThis.fetch,
  candidateUrls: readonly string[],
): Promise<GenerationCapabilities | null> {
  const cacheKey = candidateUrls.join("|");
  if (cachedCapabilities && cachedCapabilitiesKey === cacheKey) {
    return cachedCapabilities;
  }
  for (const url of candidateUrls) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetchImpl(url, {
        method: "GET",
        credentials: "include",
        signal: controller.signal,
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as GenerationCapabilities;
      cachedCapabilities = payload;
      cachedCapabilitiesKey = cacheKey;
      return payload;
    } catch {
      // Try the next deployment-prefix candidate.
    } finally {
      globalThis.clearTimeout(timer);
    }
  }
  return null;
}

export function advertisesStagedReview(capabilities: GenerationCapabilities | null | undefined): boolean {
  return capabilities?.survey_design?.staged_review === true;
}

export async function requireGenerationCapability(
  fetchImpl: typeof globalThis.fetch,
  candidateUrls: readonly string[],
): Promise<GenerationCapabilities> {
  const payload = await fetchGenerationCapabilities(fetchImpl, candidateUrls);
  if (payload?.generation_idempotency === GENERATION_IDEMPOTENCY_CAPABILITY) return payload;
  throw new Error(
    "The planner backend does not advertise safe generation recovery. Generation was not started; update the backend first.",
  );
}

export async function fetchGeneration(
  fetchImpl: typeof globalThis.fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  generationRequestId: string,
  applicationDeadlineSeconds?: number,
): Promise<Response> {
  const controller = new AbortController();
  const headers = new Headers(init.headers);
  headers.set("Idempotency-Key", generationRequestId);
  const timer = globalThis.setTimeout(() => controller.abort(), generationTimeoutMs(applicationDeadlineSeconds));
  try {
    return await fetchImpl(input, { ...init, headers, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new GenerationUncertainError(generationRequestId);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function generationFailureMessage(
  serviceLabel: string,
  status: number,
  responseText: string,
): string {
  try {
    const payload = responseText ? JSON.parse(responseText) : null;
    const message = payload?.error?.message
      ?? payload?.detail?.message
      ?? payload?.detail?.error?.message
      ?? payload?.message
      ?? payload?.status?.message;
    if (typeof message === "string" && message.trim()) return message.trim();
  } catch {
    // Fall through to a bounded generic message; never echo an arbitrary body.
  }
  return `${serviceLabel} request failed (${status}). Please try again.`;
}

export function newGenerationRequestId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}
