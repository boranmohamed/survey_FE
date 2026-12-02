import { test, expect } from "@playwright/test";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  readOperationAccounting,
  submitBuilderEdit,
} from "./helpers/survey-flow";
import { API_BASE } from "./helpers/env";
import fs from "node:fs";
import path from "node:path";

const ART = path.join(process.cwd(), "e2e", "artifacts", "conversion-direct");

function ensureArt() {
  fs.mkdirSync(ART, { recursive: true });
}

function flatQuestions(payload: any) {
  const pages = payload?.survey?.pages || payload?.rendered_pages || [];
  const out: any[] = [];
  for (const page of pages) {
    for (const q of page?.questions || page?.controls || []) {
      out.push(q);
    }
  }
  return out;
}

function optionCount(q: any): number {
  const opts =
    q?.options ||
    q?.settings?.props?.options ||
    [];
  return Array.isArray(opts) ? opts.length : 0;
}

test.use({ headless: false, launchOptions: { slowMo: 300 } });

test.describe("Direct conversion — no confirmation", () => {
  test("English conversion applies immediately on approved survey", async ({ page }) => {
    ensureArt();
    const collectors = attachCollectors(page);
    await createQaSurveyPlan(page, { name: `Direct Convert EN ${Date.now()}` });
    const { surveyId } = await approvePlanAndOpenBuilder(page);

    await page.screenshot({ path: path.join(ART, "en-01-before.png"), fullPage: true });

    const instructions = "Change question 2 to a checkbox question.";
    const { response, json } = await submitBuilderEdit(page, instructions);
    fs.writeFileSync(path.join(ART, "en-update-response.json"), JSON.stringify(json, null, 2));

    const acct = readOperationAccounting(json);
    expect(response.ok()).toBeTruthy();
    expect(json?.requires_confirmation).not.toBe(true);
    expect(json?.blocked).not.toBe(true);
    expect(json?.confirmation_type).not.toBe("destructive_question_transformation");
    expect(acct.applied_operations_count).toBeGreaterThanOrEqual(1);
    expect(acct.fully_applied).toBe(true);

    const confirmModal = page.getByRole("heading", { name: /Confirm question type change/i });
    await expect(confirmModal).toHaveCount(0);

    await page.screenshot({ path: path.join(ART, "en-02-after.png"), fullPage: true });

    const threadMatch = page.url().match(/builder\/(\d+)/);
    expect(threadMatch?.[1]).toBe(surveyId);

    await page.reload({ waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(ART, "en-03-after-reload.png"), fullPage: true });

    collectors.dispose();
  });

  test("Arabic conversion applies immediately", async ({ page }) => {
    ensureArt();
    attachCollectors(page);
    const plan = await createQaSurveyPlan(page, {
      name: `Direct Convert AR ${Date.now()}`,
      language: "Arabic",
    });
    await approvePlanAndOpenBuilder(page);

    const { json } = await submitBuilderEdit(page, "حوّل السؤال الثالث إلى قائمة منسدلة.");
    fs.writeFileSync(path.join(ART, "ar-update-response.json"), JSON.stringify(json, null, 2));

    expect(json?.requires_confirmation).not.toBe(true);
    expect(json?.blocked).not.toBe(true);
    expect(json?.confirmation_type).not.toBe("destructive_question_transformation");

    const latest = await page.request.get(`${API_BASE}/survey-plan/${plan.threadId}/latest`);
    expect(latest.ok()).toBeTruthy();
    const latestJson = await latest.json();
    fs.writeFileSync(path.join(ART, "ar-latest.json"), JSON.stringify(latestJson, null, 2));
    const q3 = flatQuestions(latestJson)[2];
    expect(String(q3?.type || q3?.question_type || "").toLowerCase()).toMatch(
      /dropdown|select/,
    );
    expect(optionCount(q3)).toBeGreaterThanOrEqual(2);

    await page.screenshot({ path: path.join(ART, "ar-after.png"), fullPage: true });
  });

  test("Multi-operation request includes conversion without confirmation pause", async ({ page }) => {
    ensureArt();
    attachCollectors(page);
    await createQaSurveyPlan(page, { name: `Direct Convert Multi ${Date.now()}` });
    await approvePlanAndOpenBuilder(page);

    const instructions =
      "Delete question 1, convert question 2 to checkbox, and rewrite question 3.";
    const { json } = await submitBuilderEdit(page, instructions);
    fs.writeFileSync(path.join(ART, "multi-update-response.json"), JSON.stringify(json, null, 2));

    expect(json?.requires_confirmation).not.toBe(true);
    expect(json?.confirmation_type).not.toBe("destructive_question_transformation");
    expect(json?.pending_operation).toBeFalsy();

    await page.screenshot({ path: path.join(ART, "multi-after.png"), fullPage: true });
  });
});
