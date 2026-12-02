import { test } from "node:test";
import assert from "node:assert/strict";
import { createSurveyDraft, getSurveyDraft, listSurveyDrafts, updateSurveyDraft } from "./surveyDrafts";
import { portalIdentity } from "./portalIdentity";
import { plannerPayload } from "./plannerPayload";

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}

test("draft save, reload and generated structure update need no survey API", () => {
  Object.defineProperty(globalThis, "localStorage", { value: storage(), configurable: true });
  const draft = createSurveyDraft({ name: "Customer feedback", language: "English", collectionMode: "web" });
  const other = createSurveyDraft({ name: "Other survey" });
  assert.notEqual(draft.id, other.id);
  const structure = { sections: [{ title: "Feedback", questions: [{ text: "Satisfied?", type: "radio" }] }] };
  updateSurveyDraft(draft.id, { structure });
  assert.deepEqual(getSurveyDraft(draft.id)?.structure, structure);
  assert.equal(getSurveyDraft(draft.id)?.name, "Customer feedback");
  assert.ok(getSurveyDraft(draft.id)?.createdAt instanceof Date);
  assert.equal(listSurveyDrafts().length, 2);
  assert.equal(getSurveyDraft(1), null);
  assert.throws(() => updateSurveyDraft(1, { name: "Missing" }), /not found/);
});

test("storage failures do not report a successful draft save", () => {
  Object.defineProperty(globalThis, "localStorage", { value: {
    ...storage(), setItem: () => { throw new Error("Storage quota exceeded"); },
  }, configurable: true });
  assert.throws(() => createSurveyDraft({ name: "Blocked save" }), /quota/);
});

test("portal identity survives navigation but incomplete new identity clears the old pair", () => {
  Object.defineProperty(globalThis, "sessionStorage", { value: storage(), configurable: true });
  const location = { search: "?srv_id=123&user_id=456" };
  Object.defineProperty(globalThis, "window", { value: { location }, configurable: true });
  assert.deepEqual(portalIdentity(), { srv_id: 123, user_id: 456 });
  location.search = "";
  assert.deepEqual(portalIdentity(), { srv_id: 123, user_id: 456 });
  location.search = "?srv_id=789";
  assert.equal(portalIdentity(), null);
  location.search = "";
  assert.equal(portalIdentity(), null);
});

test("generation payload matches Python DTO and excludes client recovery ID", () => {
  assert.deepEqual(plannerPayload({ title: "Survey", numQuestions: 4, numPages: 2,
    model: "gpt-5.4-mini", generation_request_id: "request-id", prompt: "Feedback" }), {
    title: "Survey", prompt: "Feedback", number_of_questions: 4,
    number_of_pages: 2, selected_model: "gpt-5.4-mini",
  });
});
