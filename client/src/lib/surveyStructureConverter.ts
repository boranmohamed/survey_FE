/**
 * Converts planner API survey response to the structure format used by BuilderPage.
 * Handles survey.pages (controls format) and generated_questions.rendered_pages formats.
 */

interface StructureSection {
  id: string;
  entity_level?: string;
  title: string | { en: string; ar: string };
  questions: Array<{
    text: string | { en: string; ar: string };
    type: string;
    options?: any[];
    spec_id?: string;
    required: boolean;
    validation: Record<string, unknown>;
    constraints?: Record<string, unknown>;
    source_reference?: Record<string, unknown>;
    skip_logic?: unknown;
    scale?: unknown;
  }>;
}

export interface SurveyStructure {
  sections: StructureSection[];
}

/**
 * Extract question text from label (bilingual object or string).
 */
function extractQuestionText(label: any): string | { en: string; ar: string } {
  if (typeof label === "string") return label;
  if (typeof label !== "object" || label === null) return "";
  if ("en" in label && "ar" in label && label.en && label.ar) {
    return { en: label.en, ar: label.ar };
  }
  if ("en" in label && label.en) return label.en;
  if ("ar" in label && label.ar) return label.ar;
  return "";
}

/**
 * Extract option label from option object.
 */
function extractOptionLabel(optLabel: any): string | { en: string; ar: string } {
  if (typeof optLabel === "string") return optLabel;
  if (typeof optLabel !== "object" || optLabel === null) return String(optLabel || "");
  if ("en" in optLabel && "ar" in optLabel && optLabel.en && optLabel.ar) {
    return { en: optLabel.en, ar: optLabel.ar };
  }
  if ("en" in optLabel && optLabel.en) return optLabel.en;
  if ("ar" in optLabel && optLabel.ar) return optLabel.ar;
  return String(optLabel || "");
}

/**
 * Convert survey.pages (controls format) to structure.
 */
function convertSurveyPagesToStructure(pages: any[]): SurveyStructure {
  return {
    sections: pages.map((page: any) => {
      const pageName = page.title ?? page.name ?? page.id;
      const pageTitle =
        typeof pageName === "object" && pageName !== null && ("en" in pageName || "ar" in pageName)
          ? pageName
          : typeof pageName === "string"
            ? pageName
            : "Untitled Page";

      const questions = (page.controls || []).map((control: any) => {
        const label = control.label || {};
        const questionText = extractQuestionText(label);
        const questionType = control.type || "text";

        let options: any[] | undefined;
        if (control.settings?.props?.options && Array.isArray(control.settings.props.options)) {
          options = control.settings.props.options.map((opt: any) =>
            typeof opt === 'object' && opt !== null
              ? { ...opt }
              : extractOptionLabel(opt)
          );
        }

        let scale: any;
        if (control.settings?.props?.scale) {
          scale = {
            min: control.settings.props.scale.min,
            max: control.settings.props.scale.max,
            labels: control.settings.props.scale.labels
              ? {
                  min: control.settings.props.scale.labels.min,
                  max: control.settings.props.scale.labels.max,
                }
              : undefined,
          };
        }

        const validation = control.settings?.validations || {};

        return {
          text: questionText,
          type: questionType,
          options,
          spec_id: control.id || control.spec_id,
          required: validation.required || false,
          validation,
          constraints: control.constraints,
          source_reference: control.source_reference,
          skip_logic: control.skip_logic,
          scale,
        };
      });

      return {
        id: page.id,
        entity_level: page.entity_level,
        title: pageTitle,
        questions,
      };
    }),
  };
}

/**
 * Convert rendered_pages format to structure.
 */
function convertRenderedPagesToStructure(renderedPages: any[]): SurveyStructure {
  return {
    sections: renderedPages.map((page: any) => ({
      id: page.id,
      entity_level: page.entity_level,
      title: page.title ?? page.name,
      questions: page.questions.map((q: any) => ({
        text: q.question_text,
        type: q.question_type,
        options: q.options || [],
        spec_id: q.spec_id,
        required: q.required,
        validation: q.validation || {},
        constraints: q.constraints,
        source_reference: q.source_reference,
        skip_logic: q.skip_logic,
        scale: q.scale,
      })),
    })),
  };
}

/**
 * Convert planner API response to BuilderPage structure format.
 * Returns null if response format is not recognized.
 */
export function convertSurveyResponseToStructure(response: any): SurveyStructure | null {
  if (!response || typeof response !== "object") return null;

  if (response.survey?.pages && Array.isArray(response.survey.pages)) {
    return convertSurveyPagesToStructure(response.survey.pages);
  }

  const renderedPages = response.generated_questions?.rendered_pages;
  if (renderedPages && Array.isArray(renderedPages)) {
    return convertRenderedPagesToStructure(renderedPages);
  }

  return null;
}
