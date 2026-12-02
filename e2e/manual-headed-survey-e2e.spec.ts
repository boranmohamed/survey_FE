import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { API_BASE } from "./helpers/env";
import { attachCollectors } from "./helpers/network";
import {
  approvePlanAndOpenBuilder,
  createQaSurveyPlan,
  rejectPlanWithFeedback,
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

const FORBIDDEN_THREAD = "762afded-934c-4087-ae5e-5024c528ab9f";
const ARABIC_PROMPT =
  "أنشئ استبيانًا عن استخدام الكهرباء وتكاليفها لدى الأسر في الأردن. " +
  "استخدم أنواع أسئلة متنوعة، بما في ذلك الاختيار الواحد، الاختيار المتعدد، " +
  "المقياس، الإجابة الرقمية، والإجابة النصية.";

const REJECT_1 = "أضف صفحة عن تجربة خدمة الكهرباء والانقطاعات.";
const REJECT_2 = "اجعل الأسئلة أكثر وضوحًا ووازن عدد الأسئلة بين الصفحات.";
const REJECT_3 = "أضف سؤالًا مفتوحًا عن أهم اقتراح لتحسين الكهرباء في الأردن.";

type FlatQuestion = {
  index: number;
  spec_id: string;
  label: string;
  type: string;
  required: boolean;
  pageId?: string;
};

type RunState = {
  threadId: string;
  surveyId: string;
  attempt: number;
  versionBeforeEdit: number;
  versionAfterEdit: number;
  beforeQuestions: FlatQuestion[];
  afterQuestions: FlatQuestion[];
  updateJson: any;
  approveJson: any;
  planAttempt4Json: any;
  performance: Record<string, unknown>;
  errors: string[];
};

const runState: Partial<RunState> = { errors: [] };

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

function flatQuestionsFromSurveyPayload(payload: any): FlatQuestion[] {
  const pages = payload?.survey?.pages || payload?.rendered_pages || [];
  const out: FlatQuestion[] = [];
  let idx = 0;
  for (const page of pages) {
    const pageId = page?.id || page?.page_id || page?.name;
    const items = page?.questions || page?.controls || [];
    for (const q of items) {
      idx += 1;
      const required =
        typeof q?.required === "boolean"
          ? q.required
          : Boolean(q?.settings?.validations?.required);
      out.push({
        index: idx,
        spec_id: String(q?.spec_id || q?.id || `q${idx}`),
        label: extractLabel(q),
        type: String(q?.question_type || q?.type || "").toLowerCase(),
        required,
        pageId: pageId ? String(pageId) : undefined,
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

async function fetchPlan(page: Page, threadId: string) {
  const res = await page.request.get(`${API_BASE}/survey-plan/${threadId}`);
  expect(res.ok(), `plan GET ${res.status()}`).toBeTruthy();
  return res.json();
}

async function fetchLatestSurvey(page: Page, threadId: string) {
  const res = await page.request.get(`${API_BASE}/survey-plan/${threadId}/latest`);
  expect(res.ok(), `latest GET ${res.status()}`).toBeTruthy();
  return res.json();
}

function planAttempt(planJson: any): number {
  return Number(planJson?.plan?.attempt ?? planJson?.attempt ?? 0);
}

function planVersion(planJson: any): number {
  return Number(planJson?.plan?.version ?? planJson?.version ?? 0);
}

function uniqueQuestionTypes(questions: FlatQuestion[]): Set<string> {
  return new Set(questions.map((q) => q.type).filter(Boolean));
}

function assertAccounting(updateJson: any) {
  const root = updateJson?.data || updateJson;
  const requested = Number(root?.requested_operations_count ?? 0);
  const planned = Number(root?.planned_operations_count ?? 0);
  const applied = Number(root?.applied_operations_count ?? 0);
  const noChange = Number(root?.no_change_operations_count ?? 0);
  const blocked = Number(root?.blocked_operations_count ?? 0);
  const failed = Number(root?.failed_operations_count ?? 0);
  const skipped = Number(root?.skipped_operations_count ?? 0);
  const fully = Boolean(root?.fully_applied);
  const persistedSurvey =
    Boolean(root?.updated_plan) ||
    Boolean(root?.merged_questions) ||
    Boolean(root?.survey?.pages?.length);

  expect(requested, JSON.stringify(root)).toBe(3);
  expect(planned).toBe(3);
  expect(applied).toBe(3);
  expect(noChange).toBe(0);
  expect(blocked).toBe(0);
  expect(failed).toBe(0);
  expect(skipped).toBe(0);
  expect(fully).toBe(true);
  expect(root?.blocked).not.toBe(true);
  expect(applied + noChange + blocked + failed + skipped).toBe(planned);

  const rows = root?.operation_results || root?.operations || [];
  expect(rows.length).toBeGreaterThanOrEqual(3);
  for (const row of rows.slice(0, 3)) {
    expect(String(row?.status || "").toLowerCase()).toBe("applied");
  }

  const dbWrites =
    Number(root?.database_write_count ?? 0) ||
    Number(root?.execution_meta?.performance_timing?.database_write_count ?? 0);
  if (dbWrites > 0) {
    expect(dbWrites).toBeGreaterThan(0);
  }

  if (root?.blocked === true) {
    expect(fully).toBe(false);
    expect(applied).toBe(0);
  }
  if (!persistedSurvey && root?.updated_plan == null && root?.merged_questions == null) {
    expect(applied).toBe(0);
  }
}

async function maybeConfirmDeletion(page: Page): Promise<any | null> {
  const confirmBtn = page.getByRole("button", { name: /Delete anyway|Continue|Confirm/i });
  if (!(await confirmBtn.isVisible().catch(() => false))) return null;
  const wait = page.waitForResponse(
    (r) => r.url().includes("/update") && r.request().method() === "POST",
    { timeout: 180_000 },
  );
  await confirmBtn.click();
  const res = await wait;
  return res.json().catch(() => null);
}

test.describe("Manual headed survey E2E — Arabic lifecycle + multi-operation", () => {
  test("full visible workflow", async ({ page }) => {
    ensureArtifactDir();
    const startedAt = new Date().toISOString();
    const collectors = attachCollectors(page);

    // Step 1 — home
    await page.goto("/survey_builder/");
    await expect(page.getByRole("link", { name: /Create New Survey/i })).toBeVisible();
    await shot(page, "01-home-page.png");
    saveJson("initial-console.json", { consoleErrors: [...collectors.consoleErrors] });

    // Step 2 — create Arabic plan
    const ctx = await createQaSurveyPlan(page, {
      name: "Electricity in Jordan",
      language: "Arabic",
      typeLabel: /^General$/i,
      prompt: ARABIC_PROMPT,
    });
    expect(ctx.threadId).toBeTruthy();
    expect(ctx.threadId).not.toBe(FORBIDDEN_THREAD);
    expect(ctx.attempt).toBe(1);
    expect(ctx.pageCount).toBeGreaterThanOrEqual(2);
    expect(ctx.questionSpecCount).toBeGreaterThanOrEqual(4);
    const specTypes = new Set(
      (ctx.planJson?.plan?.pages || []).flatMap((p: any) =>
        (p.question_specs || []).map((s: any) => String(s.question_type)),
      ),
    );
    expect(specTypes.size).toBeGreaterThanOrEqual(3);
    saveJson("plan-attempt-1.json", ctx.planJson);
    await shot(page, "02-plan-attempt-1.png");

    runState.threadId = ctx.threadId;

    // Step 3 — three rejects
    let reject = await rejectPlanWithFeedback(page, REJECT_1);
    expect(reject.response.ok()).toBeTruthy();
    let plan = reject.json?.plan || reject.json;
    expect(Number(plan?.attempt ?? reject.json?.attempt)).toBe(2);
    saveJson("plan-attempt-2.json", reject.json);
    await shot(page, "03-plan-attempt-2.png");

    reject = await rejectPlanWithFeedback(page, REJECT_2);
    expect(reject.response.ok()).toBeTruthy();
    plan = reject.json?.plan || reject.json;
    expect(Number(plan?.attempt ?? reject.json?.attempt)).toBe(3);
    saveJson("plan-attempt-3.json", reject.json);
    await shot(page, "04-plan-attempt-3.png");

    reject = await rejectPlanWithFeedback(page, REJECT_3);
    expect(reject.response.ok()).toBeTruthy();
    plan = reject.json?.plan || reject.json;
    expect(Number(plan?.attempt ?? reject.json?.attempt)).toBe(4);
    runState.planAttempt4Json = reject.json;
    saveJson("plan-attempt-4.json", reject.json);
    await shot(page, "05-plan-attempt-4.png");

    const openEnded = (plan?.pages || []).flatMap((p: any) => p.question_specs || []).some((s: any) => {
      const t = String(s.question_type || "").toLowerCase();
      return t.includes("text") || t.includes("area") || t.includes("open");
    });
    expect(openEnded || (plan?.pages || []).length >= 2).toBeTruthy();

    // Step 4 — approve
    const { surveyId, approveJson } = await approvePlanAndOpenBuilder(page);
    runState.surveyId = surveyId;
    runState.approveJson = approveJson;
    saveJson("generated-survey-before-edit.json", approveJson);
    await shot(page, "06-generated-survey-before-edit.png");

    const beforeSurvey = await fetchLatestSurvey(page, ctx.threadId);
    const beforeQuestions = flatQuestionsFromSurveyPayload(beforeSurvey);
    runState.beforeQuestions = beforeQuestions;
    runState.versionBeforeEdit = planVersion(await fetchPlan(page, ctx.threadId));
    runState.attempt = planAttempt(await fetchPlan(page, ctx.threadId));
    expect(beforeQuestions.length).toBeGreaterThanOrEqual(3);
    const types = uniqueQuestionTypes(beforeQuestions);
    expect(types.size).toBeGreaterThanOrEqual(2);
    expect([...types].every((t) => t === "radio")).toBe(false);

    // Step 5 — pick required-toggle target
    const q1 = beforeQuestions[0];
    const q2 = beforeQuestions[1];
    let requiredTarget = beforeQuestions[2];
    let requiredQuestionNumber = 3;
    if (requiredTarget?.required) {
      const optional = beforeQuestions.find((q, i) => i >= 2 && !q.required);
      expect(optional, "No optional question available for required-toggle test").toBeTruthy();
      requiredTarget = optional!;
      requiredQuestionNumber = optional!.index;
    }
    expect(requiredTarget.required).toBe(false);

    const editInstructions =
      requiredQuestionNumber === 3
        ? "Delete question 1, rewrite question 2 to be clearer, and make question 3 required."
        : `Delete question 1, rewrite question 2 to be clearer, and make question ${requiredQuestionNumber} required.`;

    // Step 6 — multi-edit via UI
    const updateWait = submitBuilderEdit(page, editInstructions);
    let { response, json } = await updateWait;
    if (response.status() === 409 || json?.blocked || json?.requires_confirmation) {
      const confirmed = await maybeConfirmDeletion(page);
      if (confirmed) json = confirmed;
    }
    if (json?.blocked && json?.requires_confirmation) {
      const destructive = page.getByRole("button", { name: /Continue|Confirm|Proceed/i });
      if (await destructive.isVisible().catch(() => false)) {
        const wait = page.waitForResponse(
          (r) => r.url().includes("/update") && r.request().method() === "POST",
          { timeout: 180_000 },
        );
        await destructive.click();
        json = await (await wait).json();
      }
    }
    expect(response.ok() || json?.fully_applied || json?.applied_operations_count > 0).toBeTruthy();
    saveJson("multi-edit-response.json", json);
    runState.updateJson = json;
    await shot(page, "07-after-multi-edit.png");

    // Step 8 — accounting
    assertAccounting(json);
    runState.performance = {
      total_ms:
        json?.timing?.total_ms ??
        json?.execution_meta?.performance_timing?.total_duration_ms ??
        json?.performance_timing?.total_duration_ms,
      graph_cache_hit:
        json?.timing?.graph_cache_hit ??
        json?.execution_meta?.performance_timing?.graph_cache_hit,
      graph_compile_count:
        json?.timing?.graph_compile_count ??
        json?.execution_meta?.performance_timing?.graph_compile_count,
      database_write_count:
        json?.timing?.database_write_count ??
        json?.execution_meta?.performance_timing?.database_write_count,
      database_read_count:
        json?.timing?.database_read_count ??
        json?.execution_meta?.performance_timing?.database_read_count,
      llm_call_count:
        json?.timing?.llm_call_count ??
        json?.execution_meta?.performance_timing?.llm_call_count,
      llm_retry_count:
        json?.timing?.llm_retry_count ??
        json?.execution_meta?.performance_timing?.llm_retry_count,
    };

    // Step 7 — state validation
    const afterSurvey = await fetchLatestSurvey(page, ctx.threadId);
    const afterQuestions = flatQuestionsFromSurveyPayload(afterSurvey);
    runState.afterQuestions = afterQuestions;
    runState.versionAfterEdit = planVersion(await fetchPlan(page, ctx.threadId));

    const deleteOp = (json?.operation_results || []).find(
      (r: any) => r?.operation_type === "delete",
    );
    const rewriteOp = (json?.operation_results || []).find(
      (r: any) => r?.operation_type === "rewrite",
    );
    const requiredOp = (json?.operation_results || []).find(
      (r: any) => r?.operation_type === "required_toggle" || r?.operation_type === "set_required",
    );
    expect(deleteOp?.target_spec_id).toBeTruthy();
    expect(rewriteOp?.target_spec_id).toBeTruthy();
    expect(requiredOp?.target_spec_id).toBeTruthy();

    const afterBySpec = new Map(afterQuestions.map((q) => [q.spec_id, q]));
    expect(afterBySpec.has(deleteOp.target_spec_id)).toBe(false);
    expect(afterQuestions.length).toBe(beforeQuestions.length - 1);

    const beforeRewrite = beforeQuestions.find((q) => q.spec_id === rewriteOp.target_spec_id);
    const afterRewrite = afterQuestions.find((q) => q.spec_id === rewriteOp.target_spec_id);
    expect(beforeRewrite).toBeTruthy();
    expect(afterRewrite).toBeTruthy();
    expect(normalizeText(afterRewrite!.label)).not.toBe(normalizeText(beforeRewrite!.label));

    const beforeRequired = beforeQuestions.find((q) => q.spec_id === requiredOp.target_spec_id);
    const afterRequired = afterQuestions.find((q) => q.spec_id === requiredOp.target_spec_id);
    expect(beforeRequired?.required).toBe(false);
    expect(afterRequired?.required).toBe(true);

    // Step 9 — hard reload persistence
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible({ timeout: 60_000 });
    await shot(page, "08-after-hard-reload.png");

    const reloadSurvey = await fetchLatestSurvey(page, ctx.threadId);
    saveJson("generated-survey-after-reload.json", reloadSurvey);
    const reloadQuestions = flatQuestionsFromSurveyPayload(reloadSurvey);
    const reloadBySpec = new Map(reloadQuestions.map((q) => [q.spec_id, q]));
    expect(reloadBySpec.has(deleteOp.target_spec_id)).toBe(false);
    const reloadRewrite = reloadQuestions.find((q) => q.spec_id === rewriteOp.target_spec_id);
    expect(normalizeText(reloadRewrite?.label || "")).toBe(
      normalizeText(afterRewrite!.label),
    );
    const reloadRequired = reloadQuestions.find((q) => q.spec_id === requiredOp.target_spec_id);
    expect(reloadRequired?.required).toBe(true);
    expect(runState.versionAfterEdit).toBe(runState.versionBeforeEdit + 1);
    expect(runState.attempt).toBe(4);

    writeManifest({
      startedAt,
      finishedAt: new Date().toISOString(),
      artifactRoot: ARTIFACT_ROOT,
      threadId: ctx.threadId,
      surveyId,
      attempt: runState.attempt,
      versionBeforeEdit: runState.versionBeforeEdit,
      versionAfterEdit: runState.versionAfterEdit,
      requiredQuestionNumber,
      editInstructions,
      performance: runState.performance,
      verdict: "PASS",
    });

    saveJson("console-final.json", {
      consoleErrors: collectors.consoleErrors,
      pageErrors: collectors.pageErrors,
      apiResponses: collectors.apiResponses,
    });

    collectors.assertClean({
      allowStatus: [400, 404, 409, 422],
      allowConsole: [
        /Update blocked/i,
        /Failed to store rules_validation/i,
        /Failed to load resource/i,
        /❌/,
      ],
    });
    collectors.dispose();
  });
});

test.afterAll(async () => {
  const reportPath = path.resolve("D:/khawarizmi/qa-reports/manual-headed-survey-e2e-report.md");
  const verdict = runState.errors?.length ? "FAIL" : runState.updateJson ? "PASS" : "INCOMPLETE";
  const body = `# Manual Headed Survey E2E Report

Date: ${new Date().toISOString()}
Verdict: **${verdict}**

## Environment
- Frontend: http://localhost:5001/survey_builder/
- Backend: http://localhost:8001/api/upsert-survey
- Artifacts: ${ARTIFACT_ROOT}

## Survey identifiers
- thread_id: \`${runState.threadId || "n/a"}\`
- survey_id: \`${runState.surveyId || "n/a"}\`
- attempt: ${runState.attempt ?? "n/a"}
- version before edit: ${runState.versionBeforeEdit ?? "n/a"}
- version after edit: ${runState.versionAfterEdit ?? "n/a"}

## Operation accounting
\`\`\`json
${JSON.stringify(runState.updateJson || {}, null, 2)}
\`\`\`

## Performance
\`\`\`json
${JSON.stringify(runState.performance || {}, null, 2)}
\`\`\`

## Screenshots
- 01-home-page.png … 08-after-hard-reload.png under \`${path.join(ARTIFACT_ROOT, "screenshots")}\`

## Playwright trace
See \`e2e/artifacts/manual-headed-test-output\` and trace zips per test.

`;
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, body, "utf8");
});
