/** Shared E2E origins — keep in sync with playwright.config metadata. */
export const FRONTEND_ORIGIN =
  process.env.E2E_FRONTEND_ORIGIN || "http://localhost:5001";
export const BACKEND_ORIGIN =
  process.env.E2E_BACKEND_ORIGIN || "http://localhost:8001";
export const API_BASE = `${BACKEND_ORIGIN}/api/upsert-survey`;
export const APP_BASE = "/survey_builder";

/** Hosts that must never receive planner traffic during this QA run. */
export const FORBIDDEN_API_HOSTS = [
  "app.khwarizmi.ai",
  "localhost:8000",
  "127.0.0.1:8000",
];

export const MIXED_TYPE_PROMPT =
  "Create an employee-experience survey with pages covering overall satisfaction, detailed feedback, tools used, rating, office selection, and follow-up comments. Use appropriate mixed question types rather than making every question single choice.";

export const EXPECTED_CANONICAL_TYPES = new Set([
  "text_field",
  "text_area",
  "radio",
  "checkbox_list",
  "scale",
  "dropdown_list",
  "star_rating",
  "emoji_question",
  "rank",
  "checkbox",
]);
