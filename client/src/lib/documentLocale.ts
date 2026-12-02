/**
 * Single source of truth for document lang/dir.
 * Survey-language (and optional UI locale) drive <html lang> and <html dir>.
 */
export type DocumentLocaleCode = "en" | "ar";

const STORAGE_KEY = "survey_builder_document_locale";

export function localeFromSurveyLanguage(
  input: string | null | undefined,
): DocumentLocaleCode {
  const n = (input ?? "").trim().toLowerCase();
  if (n === "ar" || n === "arabic") return "ar";
  // Bilingual keeps LTR chrome unless a stored UI preference says otherwise.
  return "en";
}

export function readStoredDocumentLocale(): DocumentLocaleCode | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "ar" || v === "en") return v;
  } catch {
    /* ignore */
  }
  return null;
}

export function persistDocumentLocale(code: DocumentLocaleCode): void {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* ignore */
  }
}

/** Apply lang/dir on documentElement (never only on an inner wrapper). */
export function applyDocumentLocale(
  code: DocumentLocaleCode,
  options?: { persist?: boolean },
): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  html.lang = code;
  html.dir = code === "ar" ? "rtl" : "ltr";
  if (options?.persist !== false) {
    persistDocumentLocale(code);
  }
}

/** Resolve initial locale: stored preference > survey language hint > en */
export function resolveInitialDocumentLocale(
  surveyLanguageHint?: string | null,
): DocumentLocaleCode {
  return readStoredDocumentLocale() ?? localeFromSurveyLanguage(surveyLanguageHint);
}
