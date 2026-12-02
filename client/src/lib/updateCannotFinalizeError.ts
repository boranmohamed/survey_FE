/**
 * Custom error for Update Survey API 422 when survey cannot be finalized due to broken rules.
 * FE should open/focus Rules UI and highlight broken_rules; do not treat the survey as saved.
 */
export type CannotFinalizeDetail = {
  cannot_finalize: true;
  broken_rules: Array<Record<string, unknown>>;
  message: string;
};

export class UpdateCannotFinalizeError extends Error {
  readonly statusCode = 422;
  readonly detail: CannotFinalizeDetail;

  constructor(detail: CannotFinalizeDetail) {
    super(detail.message ?? "Survey cannot be finalized while rules are invalid. Repair or delete broken rules.");
    this.name = "UpdateCannotFinalizeError";
    this.detail = detail;
  }
}
