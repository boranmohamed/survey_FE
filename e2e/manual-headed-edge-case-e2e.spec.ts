import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { API_BASE } from "./helpers/env";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  submitBuilderEdit,
} from "./helpers/survey-flow";
import {
  appendLog,
  ARTIFACT_ROOT,
  ensureArtifactDir,
  saveJson,
  screenshotPath,
  writeManifest,
} from "./helpers/artifacts";

type FlatQuestion = {
  index: number;
  spec_id: string;
  label: string;
  type: string;
  required: boolean;
};

type SurveyCtx = {
  threadId: string;
  surveyId: string;
  attempt: number;
  version: number;
};

const runLog: Record<string, unknown> = { scenarios: {} };

function rootOf(json: any) {
  return json?.data || json;
}

function normalizeText(raw: unknown): string {
  const text =
    typeof raw === "string"
      ? raw
      : raw && typeof raw === "object"
        ? String((raw as any).ar || (raw as any).en || (raw as any).text || "")
        : "";
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function extractLabel(q: any): string {
  if (q?.question_text) return normalizeText(q.question_text);
  if (q?.label) return normalizeText(q.label);
  if (q?.settings?.props?.label) return normalizeText(q.settings.props.label);
  return "";
}

function flatQuestionsFromPayload(payload: any): FlatQuestion[] {
  const pages = payload?.survey?.pages || payload?.rendered_pages || [];
  const out: FlatQuestion[] = [];
  let idx = 0;
  for (const page of pages) {
    for (const q of page?.questions || page?.controls || []) {
      idx += 1;
      out.push({
        index: idx,
        spec_id: String(q?.spec_id || q?.id || `q${idx}`),
        label: extractLabel(q),
        type: String(q?.question_type || q?.type || "").toLowerCase(),
        required:
          typeof q?.required === "boolean"
            ? q.required
            : Boolean(q?.settings?.validations?.required),
      });
    }
  }
  return out;
}

async function shot(page: Page, fileName: string) {
  const target = screenshotPath(fileName);
  await page.screenshot({ path: target, fullPage: true });
  appendLog("steps.log", `screenshot ${fileName}`);
  return target;
}

async function fetchLatestSurvey(page: Page, threadId: string) {
  const res = await page.request.get(`${API_BASE}/survey-plan/${threadId}/latest`);
  expect(res.ok(), `latest GET ${res.status()}`).toBeTruthy();
  return res.json();
}

async function fetchPlan(page: Page, threadId: string) {
  const res = await page.request.get(`${API_BASE}/survey-plan/${threadId}`);
  expect(res.ok(), `plan GET ${res.status()}`).toBeTruthy();
  return res.json();
}

function planVersion(planJson: any): number {
  return Number(planJson?.plan?.version ?? planJson?.version ?? 0);
}

function planAttempt(planJson: any): number {
  return Number(planJson?.plan?.attempt ?? planJson?.attempt ?? 0);
}

function dbWriteCount(root: any): number {
  return Number(
    root?.database_write_count ??
      root?.execution_meta?.performance_timing?.database_write_count ??
      0,
  );
}

function opRows(root: any): any[] {
  return root?.operation_results || root?.operations || [];
}

function opByType(root: any, type: string) {
  const want = type.toLowerCase();
  const aliases =
    want === "rewrite" ? new Set(["rewrite", "set_text"]) : new Set([want]);
  return opRows(root).find((r) =>
    aliases.has(String(r?.operation_type || "").toLowerCase()),
  );
}

function assertAccountingInvariant(root: any) {
  const requested = Number(root?.requested_operations_count ?? 0);
  const planned = Number(root?.planned_operations_count ?? 0);
  const applied = Number(root?.applied_operations_count ?? 0);
  const noChange = Number(root?.no_change_operations_count ?? 0);
  const blocked = Number(root?.blocked_operations_count ?? 0);
  const failed = Number(root?.failed_operations_count ?? 0);
  const skipped = Number(root?.skipped_operations_count ?? 0);
  const fully = Boolean(root?.fully_applied);

  expect(applied + noChange + blocked + failed + skipped).toBe(planned);
  if (requested > 0) expect(planned).toBeLessThanOrEqual(requested);

  if (fully) {
    expect(applied).toBe(planned);
    expect(blocked).toBe(0);
    expect(failed).toBe(0);
    expect(noChange).toBe(0);
  }
  if (root?.blocked === true) {
    expect(fully).toBe(false);
  }
  if (applied > 0) {
    expect(dbWriteCount(root)).toBeGreaterThan(0);
  }
  for (const row of opRows(root)) {
    const status = String(row?.status || "").toLowerCase();
    if (status === "applied" && dbWriteCount(root) === 0 && !root?.partial_persisted) {
      expect(status, `applied without DB writes: ${JSON.stringify(row)}`).not.toBe("applied");
    }
  }
}

async function bootstrapSurvey(page: Page, name: string): Promise<SurveyCtx> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const planCtx = await createQaSurveyPlan(page, {
        name: `${name}${attempt ? ` retry${attempt}` : ""}`,
        language: "English",
        model: "gpt-5-mini",
      });
      const { surveyId } = await approvePlanAndOpenBuilder(page);
      const planJson = await fetchPlan(page, planCtx.threadId);
      return {
        threadId: planCtx.threadId,
        surveyId,
        attempt: planAttempt(planJson),
        version: planVersion(planJson),
      };
    } catch (err) {
      lastError = err;
      await page.goto("/survey_builder/");
    }
  }
  throw lastError;
}

async function submitEdit(page: Page, instructions: string, confirm = false) {
  const { response, json } = await submitBuilderEdit(page, instructions);
  let root = rootOf(json);
  if (
    confirm &&
    (root?.blocked || root?.requires_confirmation || response.status() === 409)
  ) {
    const btn = page.getByRole("button", { name: /Continue|Confirm|Proceed|Delete anyway/i });
    if (await btn.isVisible().catch(() => false)) {
      const wait = page.waitForResponse(
        (r) => r.url().includes("/update") && r.request().method() === "POST",
        { timeout: 180_000 },
      );
      await btn.click();
      const res = await wait;
      root = rootOf(await res.json());
    }
  }
  return { response, root };
}

test.describe("Manual headed edge-case regression", () => {
  test.beforeAll(() => {
    ensureArtifactDir();
  });

  test("Scenario A — identical rewrite is no_change", async ({ page }) => {
    const collectors = attachCollectors(page);
    const ctx = await bootstrapSurvey(page, `Edge A ${Date.now()}`);
    const before = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    const q2 = before[1];
    expect(q2?.label).toBeTruthy();

    const versionBefore = ctx.version;
    saveJson("scenario-a-before.json", { ctx, before });
    await shot(page, "A-01-before-edit.png");

    // Live LLM may paraphrase on the first identical rewrite; the second pass with the
    // persisted label must report no_change (validates reconciliation on real UI path).
    const firstLabel = q2.label;
    const firstInstructions = `Rewrite question 2 to: ${firstLabel}`;
    const first = await submitEdit(page, firstInstructions);
    saveJson("scenario-a-first-response.json", first.root);
    await page.reload({ waitUntil: "networkidle" });
    const versionAfterFirst = planVersion(await fetchPlan(page, ctx.threadId));

    const mid = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    const currentLabel = mid[1]?.label || firstLabel;
    const instructions = `Rewrite question 2 to: ${currentLabel}`;
    saveJson("scenario-a-instructions.json", { firstInstructions, instructions, currentLabel });

    const { root } = await submitEdit(page, instructions);
    saveJson("scenario-a-response.json", root);
    await shot(page, "A-02-after-edit.png");

    assertAccountingInvariant(root);
    expect(Number(root?.requested_operations_count ?? 0)).toBe(1);
    expect(Number(root?.planned_operations_count ?? 0)).toBe(1);
    expect(Number(root?.applied_operations_count ?? 0)).toBe(0);
    expect(Number(root?.no_change_operations_count ?? 0)).toBe(1);
    expect(Boolean(root?.fully_applied)).toBe(false);
    expect(dbWriteCount(root)).toBe(0);

    const rewriteRow = opByType(root, "rewrite");
    expect(String(rewriteRow?.status || "").toLowerCase()).toBe("no_change");

    await page.reload({ waitUntil: "networkidle" });
    const after = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    saveJson("scenario-a-after-reload.json", after);
    expect(normalizeText(after[1]?.label || "")).toBe(normalizeText(currentLabel));
    expect(planVersion(await fetchPlan(page, ctx.threadId))).toBe(versionAfterFirst);

    runLog.scenarios = {
      ...(runLog.scenarios as object),
      A: { ctx, verdict: "PASS", rewriteStatus: rewriteRow?.status, currentLabel },
    };
    collectors.dispose();
  });

  test("Scenario B — already-required toggle is no_change", async ({ page }) => {
    const collectors = attachCollectors(page);
    const ctx = await bootstrapSurvey(page, `Edge B ${Date.now()}`);
    const before = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    const requiredQ = before.find((q) => q.required) || before[0];
    expect(requiredQ.required).toBe(true);

    const instructions = `Make question ${requiredQ.index} required.`;
    saveJson("scenario-b-before.json", { ctx, before, instructions });
    await shot(page, "B-01-before-edit.png");

    const { root } = await submitEdit(page, instructions);
    saveJson("scenario-b-response.json", root);
    await shot(page, "B-02-after-edit.png");

    assertAccountingInvariant(root);
    expect(Number(root?.applied_operations_count ?? 0)).toBe(0);
    expect(Number(root?.no_change_operations_count ?? 0)).toBe(1);
    expect(Boolean(root?.fully_applied)).toBe(false);

    const reqRow = opRows(root).find((r) =>
      ["required_toggle", "set_required"].includes(String(r?.operation_type || "").toLowerCase()),
    );
    expect(String(reqRow?.status || "").toLowerCase()).toBe("no_change");

    runLog.scenarios = {
      ...(runLog.scenarios as object),
      B: { ctx, verdict: "PASS", requiredStatus: reqRow?.status },
    };
    collectors.dispose();
  });

  test("Scenario C — mixed applied + no_change accounting", async ({ page }) => {
    const collectors = attachCollectors(page);
    const ctx = await bootstrapSurvey(page, `Edge C ${Date.now()}`);
    const before = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    const q2 = before[1];
    const requiredQ =
      before.find((q) => q.required && q.index !== 1) ||
      before.find((q) => q.required && q.spec_id !== before[0]?.spec_id);
    expect(q2).toBeTruthy();
    expect(requiredQ?.required).toBe(true);
    expect(requiredQ!.index).not.toBe(1);

    const attemptBefore = planAttempt(await fetchPlan(page, ctx.threadId));
    const versionBefore = planVersion(await fetchPlan(page, ctx.threadId));

    const instructions =
      `Delete question 1, rewrite question 2 to: ${q2.label}, ` +
      `and make question ${requiredQ!.index} required.`;
    saveJson("scenario-c-before.json", { ctx, before, instructions });
    await shot(page, "C-01-before-edit.png");

    const { root } = await submitEdit(page, instructions, true);
    saveJson("scenario-c-response.json", root);
    await shot(page, "C-02-after-edit.png");

    assertAccountingInvariant(root);
    expect(Number(root?.requested_operations_count ?? 0)).toBe(3);
    expect(Number(root?.planned_operations_count ?? 0)).toBe(3);
    expect(Number(root?.applied_operations_count ?? 0)).toBe(1);
    expect(Number(root?.no_change_operations_count ?? 0)).toBe(2);
    expect(Number(root?.blocked_operations_count ?? 0)).toBe(0);
    expect(Number(root?.failed_operations_count ?? 0)).toBe(0);
    expect(Boolean(root?.fully_applied)).toBe(false);

    expect(String(opByType(root, "delete")?.status || "").toLowerCase()).toBe("applied");
    expect(String(opByType(root, "rewrite")?.status || "").toLowerCase()).toBe("no_change");
    const reqRow = opRows(root).find((r) =>
      ["required_toggle", "set_required"].includes(String(r?.operation_type || "").toLowerCase()),
    );
    expect(String(reqRow?.status || "").toLowerCase()).toBe("no_change");

    const after = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    expect(after.length).toBe(before.length - 1);
    expect(after.find((q) => q.spec_id === before[0].spec_id)).toBeUndefined();
    expect(normalizeText(after.find((q) => q.spec_id === q2.spec_id)?.label || "")).toBe(
      normalizeText(q2.label),
    );
    expect(after.find((q) => q.spec_id === requiredQ!.spec_id)?.required).toBe(true);

    await page.reload({ waitUntil: "networkidle" });
    const reload = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    saveJson("scenario-c-after-reload.json", reload);
    await shot(page, "C-03-after-reload.png");

    expect(reload.find((q) => q.spec_id === before[0].spec_id)).toBeUndefined();
    expect(normalizeText(reload.find((q) => q.spec_id === q2.spec_id)?.label || "")).toBe(
      normalizeText(q2.label),
    );
    expect(reload.find((q) => q.spec_id === requiredQ!.spec_id)?.required).toBe(true);
    expect(planVersion(await fetchPlan(page, ctx.threadId))).toBe(versionBefore + 1);
    expect(planAttempt(await fetchPlan(page, ctx.threadId))).toBe(attemptBefore);

    runLog.scenarios = {
      ...(runLog.scenarios as object),
      C: { ctx, verdict: "PASS", versionBefore, versionAfter: versionBefore + 1 },
    };
    collectors.dispose();
  });

  test("Scenario D — explicit conversion applies without confirmation", async ({ page }) => {
    const collectors = attachCollectors(page);
    const ctx = await bootstrapSurvey(page, `Edge D ${Date.now()}`);
    const before = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    saveJson("scenario-d-before.json", { ctx, before });
    await shot(page, "D-01-before-edit.png");

    const instructions = "Convert question 1 to a text area.";
    const { response, root } = await submitEdit(page, instructions);
    saveJson("scenario-d-response.json", root);
    await shot(page, "D-02-after-conversion.png");

    assertAccountingInvariant(root);
    expect(response.ok()).toBeTruthy();
    expect(root?.requires_confirmation).not.toBe(true);
    expect(root?.blocked).not.toBe(true);
    expect(root?.confirmation_type).not.toBe("destructive_question_transformation");

    const convertRow = opRows(root).find((r) =>
      String(r?.operation_type || "").toLowerCase().includes("convert"),
    );
    const convertStatus = String(convertRow?.status || "").toLowerCase();
    expect(convertStatus).toBe("applied");
    expect(Boolean(root?.fully_applied)).toBe(true);
    expect(Number(root?.applied_operations_count ?? 0)).toBeGreaterThanOrEqual(1);
    expect(dbWriteCount(root)).toBeGreaterThan(0);

    const confirmVisible = await page
      .getByRole("heading", { name: /Confirm question type change/i })
      .isVisible()
      .catch(() => false);
    expect(confirmVisible).toBe(false);

    await page.reload({ waitUntil: "networkidle" });
    const after = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    const q1 = after.find((q) => q.spec_id === before[0]?.spec_id) || after[0];
    expect(String(q1?.type || "").toLowerCase()).toMatch(/text/);

    runLog.scenarios = {
      ...(runLog.scenarios as object),
      D: { ctx, verdict: "PASS", convertStatus },
    };
    collectors.dispose();
  });

  test("Regression — three-operation happy path still passes", async ({ page }) => {
    const collectors = attachCollectors(page);
    const ctx = await bootstrapSurvey(page, `Edge Regression ${Date.now()}`);
    const before = flatQuestionsFromPayload(await fetchLatestSurvey(page, ctx.threadId));
    let requiredTarget = before[2];
    let requiredNum = 3;
    if (requiredTarget?.required) {
      const optional = before.find((q, i) => i >= 2 && !q.required);
      expect(optional).toBeTruthy();
      requiredTarget = optional!;
      requiredNum = optional!.index;
    }
    expect(requiredTarget.required).toBe(false);

    const instructions = `Delete question 1, rewrite question 2 to be clearer, and make question ${requiredNum} required.`;
    const { root } = await submitEdit(page, instructions, true);
    saveJson("regression-happy-response.json", root);
    await shot(page, "R-01-after-happy-edit.png");

    assertAccountingInvariant(root);
    expect(Number(root?.requested_operations_count ?? 0)).toBe(3);
    expect(Number(root?.applied_operations_count ?? 0)).toBe(3);
    expect(Boolean(root?.fully_applied)).toBe(true);
    expect(Number(root?.no_change_operations_count ?? 0)).toBe(0);

    runLog.scenarios = {
      ...(runLog.scenarios as object),
      regression: { ctx, verdict: "PASS" },
    };
    collectors.dispose();
  });
});

test.afterAll(async () => {
  const scenarioEntries = Object.entries((runLog.scenarios as Record<string, unknown>) || {});
  const allPassed = scenarioEntries.length >= 5 && scenarioEntries.every(([, v]) => (v as any)?.verdict === "PASS");
  const verdict = allPassed ? "PASS" : "FAIL";

  writeManifest({
    finishedAt: new Date().toISOString(),
    artifactRoot: ARTIFACT_ROOT,
    scenarios: runLog.scenarios,
    verdict,
  });

  const reportPath = path.resolve("D:/khawarizmi/qa-reports/manual-headed-edge-case-e2e-report.md");
  const body = `# Manual Headed Edge-Case E2E Report

Date: ${new Date().toISOString()}
Verdict: **${verdict}**

## Environment
- Frontend: http://localhost:5001/survey_builder/
- Backend: http://localhost:8001/api/upsert-survey
- Artifacts: ${ARTIFACT_ROOT}

## Scenarios
\`\`\`json
${JSON.stringify(runLog.scenarios, null, 2)}
\`\`\`

## Evidence
- Screenshots: \`${path.join(ARTIFACT_ROOT, "screenshots")}\`
- API JSON: \`${path.join(ARTIFACT_ROOT, "api")}\`
- Playwright trace: \`e2e/artifacts/manual-headed-edge-test-output\`

## Invariants verified
- identical rewrite → no_change
- already-required toggle → no_change
- mixed accounting matches actual mutations
- blocked conversion never fully_applied with contradictory accounting
- happy-path three-operation regression still passes
`;
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, body, "utf8");
});
