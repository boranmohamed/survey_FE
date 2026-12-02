import type { CreateSurveyRequest, Survey, UpdateSurveyRequest } from "@shared/schema";
import { insertSurveySchema } from "@shared/schema";

// Draft metadata belongs to this browser. AI plans/questions remain on the Python backend.
const STORAGE_KEY = "survey_builder_drafts_v1";

export function listSurveyDrafts(): Survey[] {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw new Error("Saved survey drafts could not be read.");
  return rows.map((row) => {
    insertSurveySchema.parse(row);
    if (!Number.isSafeInteger(row.id) || row.id <= 0) throw new Error("Invalid saved survey draft.");
    return { ...row, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt) };
  });
}

export function getSurveyDraft(id: number): Survey | null {
  return listSurveyDrafts().find((survey) => survey.id === id) ?? null;
}

export function createSurveyDraft(data: CreateSurveyRequest): Survey {
  const validated = insertSurveySchema.parse(data);
  const drafts = listSurveyDrafts();
  const now = new Date();
  const survey: Survey = {
    ...data, ...validated,
    id: Math.max(Date.now(), ...drafts.map((draft) => draft.id + 1)),
    language: validated.language ?? "English",
    collectionMode: validated.collectionMode ?? "web",
    status: validated.status ?? "draft",
    structure: null, createdAt: now, updatedAt: now,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify([...drafts, survey]));
  return survey;
}

export function updateSurveyDraft(id: number, updates: UpdateSurveyRequest): Survey {
  insertSurveySchema.partial().parse(updates);
  const drafts = listSurveyDrafts();
  const index = drafts.findIndex((survey) => survey.id === id);
  if (index < 0) throw new Error("Survey draft was not found in this browser.");
  const survey = { ...drafts[index], ...updates, id, updatedAt: new Date() };
  insertSurveySchema.parse(survey);
  drafts[index] = survey;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
  return survey;
}
