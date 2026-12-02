/**
 * Unit tests for documentLocale (no React / no jsdom).
 * Run: npx tsx --test client/src/lib/documentLocale.test.ts
 */
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  localeFromSurveyLanguage,
  applyDocumentLocale,
  readStoredDocumentLocale,
  resolveInitialDocumentLocale,
} from "./documentLocale.ts";

function installDom() {
  const store: Record<string, string> = {};
  const html = { lang: "en", dir: "ltr" };
  (globalThis as any).document = { documentElement: html };
  (globalThis as any).localStorage = {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = String(v);
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
  };
}

describe("localeFromSurveyLanguage", () => {
  it("maps English and codes to en", () => {
    assert.equal(localeFromSurveyLanguage("English"), "en");
    assert.equal(localeFromSurveyLanguage("en"), "en");
    assert.equal(localeFromSurveyLanguage("Bilingual"), "en");
  });
  it("maps Arabic to ar", () => {
    assert.equal(localeFromSurveyLanguage("Arabic"), "ar");
    assert.equal(localeFromSurveyLanguage("ar"), "ar");
  });
});

describe("applyDocumentLocale", () => {
  beforeEach(() => {
    installDom();
  });

  it("sets English lang/dir", () => {
    applyDocumentLocale("en");
    assert.equal(document.documentElement.lang, "en");
    assert.equal(document.documentElement.dir, "ltr");
  });

  it("sets Arabic lang/dir", () => {
    applyDocumentLocale("ar");
    assert.equal(document.documentElement.lang, "ar");
    assert.equal(document.documentElement.dir, "rtl");
  });

  it("persists and restores preference", () => {
    applyDocumentLocale("ar");
    assert.equal(readStoredDocumentLocale(), "ar");
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
    assert.equal(resolveInitialDocumentLocale(), "ar");
  });

  it("switches Arabic back to English", () => {
    applyDocumentLocale("ar");
    applyDocumentLocale("en");
    assert.equal(document.documentElement.lang, "en");
    assert.equal(document.documentElement.dir, "ltr");
  });
});
