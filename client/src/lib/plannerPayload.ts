/** Translate UI field names to SurveyPlanRequestDTO without changing recovery/Memory fields. */
export function plannerPayload<T extends {
  numQuestions?: number;
  numPages?: number;
  model?: string;
  generation_request_id?: string;
  review_stages?: boolean;
}>(data: T) {
  const { numQuestions, numPages, model, generation_request_id, review_stages, ...rest } = data;
  return {
    ...rest,
    ...(numQuestions === undefined ? {} : { number_of_questions: numQuestions }),
    ...(numPages === undefined ? {} : { number_of_pages: numPages }),
    ...(model === undefined ? {} : { selected_model: model }),
    // Opt-in only: omit review_stages for the legacy approve→generate flow.
    ...(review_stages === true ? { review_stages: true } : {}),
  };
}
