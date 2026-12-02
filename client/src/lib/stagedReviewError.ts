/** Structured 409 conflicts from staged review approve/generate endpoints. */

export type StagedReviewErrorCode =
  | "STALE_MODULE_APPROVAL"
  | "STRUCTURE_APPROVAL_REQUIRED"
  | "MODULE_ALREADY_APPROVED"
  | "MODULE_APPROVALS_INCOMPLETE"
  | "STAGED_REVIEW_REQUIRED"
  | "UNKNOWN_MODULE";

export class StagedReviewConflictError extends Error {
  readonly code: StagedReviewErrorCode | string;
  readonly status: number;
  readonly detail: Record<string, unknown>;
  readonly currentFingerprint?: string;

  constructor(opts: {
    code: string;
    message: string;
    status?: number;
    detail?: Record<string, unknown>;
  }) {
    super(opts.message);
    this.name = "StagedReviewConflictError";
    this.code = opts.code;
    this.status = opts.status ?? 409;
    this.detail = opts.detail ?? {};
    const fp = this.detail.current_fingerprint;
    this.currentFingerprint = typeof fp === "string" ? fp : undefined;
  }

  get isStaleModuleApproval(): boolean {
    return this.code === "STALE_MODULE_APPROVAL";
  }
}

/** Parse planner 409 (or other) bodies into StagedReviewConflictError when a detail.code is present. */
export function throwIfStagedReviewConflict(status: number, text: string): void {
  if (status !== 409 && status !== 422) return;
  try {
    const payload = text ? JSON.parse(text) : null;
    const detail = payload?.detail;
    if (!detail || typeof detail !== "object") return;
    const code = typeof detail.code === "string" ? detail.code : null;
    if (!code) return;
    const message =
      (typeof detail.message === "string" && detail.message.trim()) ||
      `Planner conflict (${code}).`;
    throw new StagedReviewConflictError({
      code,
      message,
      status,
      detail: detail as Record<string, unknown>,
    });
  } catch (e) {
    if (e instanceof StagedReviewConflictError) throw e;
  }
}
