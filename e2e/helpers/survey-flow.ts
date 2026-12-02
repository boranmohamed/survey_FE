import { expect, type Page } from "@playwright/test";
import { APP_BASE, MIXED_TYPE_PROMPT } from "./env";
import { waitForUpsertSurveyResponse } from "./network";

export type QaPlanContext = {
  threadId: string;
  surveyId?: string;
  attempt: number;
  version: number;
  pageCount: number;
  questionSpecCount: number;
  language: string;
  planJson: any;
};

async function selectRadixOption(
  page: Page,
  combobox: string | RegExp | { index: number },
  optionName: string | RegExp,
) {
  // Close any open listbox first so subsequent combobox clicks are not intercepted.
  await page.keyboard.press("Escape").catch(() => undefined);
  const box =
    typeof combobox === "object" && "index" in combobox
      ? page.getByRole("combobox").nth(combobox.index)
      : page.getByRole("combobox", { name: combobox });
  await box.scrollIntoViewIfNeeded();
  await box.click();
  const option = page.getByRole("option", { name: optionName });
  await option.waitFor({ state: "visible" });
  await option.click();
  // Do NOT press Escape after selecting — Radix may treat Escape as cancel.
  await page.getByRole("listbox").waitFor({ state: "hidden" }).catch(() => undefined);
}

/**
 * Walk Config metadata → AI prompt → Generate, returning the create-plan response.
 */
export async function createQaSurveyPlan(
  page: Page,
  opts?: {
    name?: string;
    language?: "English" | "Arabic" | "Bilingual";
    typeLabel?: string | RegExp;
    prompt?: string;
    model?: string;
  },
): Promise<QaPlanContext> {
  const name = opts?.name ?? `E2E QA ${Date.now()}`;
  const language = opts?.language ?? "English";
  const prompt = opts?.prompt ?? MIXED_TYPE_PROMPT;
  const model = opts?.model ?? "gpt-5-mini";

  await page.goto(`${APP_BASE}/`);
  await page.getByRole("link", { name: /Create New Survey/i }).click();
  await expect(page).toHaveURL(/\/survey_builder\/config/);

  await page.getByLabel(/Survey Name/i).fill(name);

  if (language === "Bilingual") {
    await selectRadixOption(page, /Survey Language|English|Arabic|Bilingual/i, /Bilingual/i);
    await page.getByPlaceholder(/Survey Name in Arabic/i).fill(`استبيان ${name}`);
  } else if (language === "Arabic") {
    await selectRadixOption(page, /Survey Language|English|Arabic|Bilingual/i, /^Arabic$/i);
  }

  // Combobox order on metadata step: Survey Type, Survey Language, AI Model
  await selectRadixOption(page, { index: 0 }, opts?.typeLabel ?? /^General$/i);
  await selectRadixOption(page, { index: 2 }, new RegExp(`^${model}$`, "i"));
  await expect(page.getByRole("combobox").nth(2)).toContainText(model);

  const continueBtn = page.getByRole("button", { name: /Save\s*&\s*Continue|Next Step/i });
  await continueBtn.scrollIntoViewIfNeeded();
  await continueBtn.click();

  const promptBox = page.getByPlaceholder(/Create a customer satisfaction survey/i);
  if (await promptBox.isVisible().catch(() => false)) {
    await promptBox.fill(prompt);
  } else {
    await page.locator("textarea").first().fill(prompt);
  }

  const generateBtn = page.getByRole("button", { name: /^Generate$/i });
  await expect(generateBtn).toBeEnabled({ timeout: 15_000 });

  const createWait = waitForUpsertSurveyResponse(page, "/survey-plan", "POST");
  await generateBtn.click();
  const { response, json } = await createWait;
  expect(response.ok(), `create plan HTTP ${response.status()}`).toBeTruthy();

  const threadId = json?.thread_id || json?.data?.thread_id;
  expect(threadId, "thread_id missing from create plan response").toBeTruthy();

  const plan = json?.plan || json?.data?.plan || json;
  const pages = plan?.pages || [];
  const specs = pages.flatMap((p: any) => p.question_specs || []);

  await expect(page.getByRole("button", { name: /Approve & Build Survey/i })).toBeVisible({
    timeout: 120_000,
  });

  return {
    threadId,
    attempt: Number(plan?.attempt ?? json?.attempt ?? 1),
    version: Number(plan?.version ?? json?.version ?? 1),
    pageCount: pages.length,
    questionSpecCount: specs.length,
    language: String(plan?.language ?? language),
    planJson: json,
  };
}

export async function approvePlanAndOpenBuilder(page: Page): Promise<{ surveyId: string; approveJson: any }> {
  const approve = async () => {
    const approveWait = waitForUpsertSurveyResponse(page, "/approve", "POST");
    await page.getByRole("button", { name: /Approve & Build Survey/i }).click();
    return approveWait;
  };

  let { response, json } = await approve();
  // A writer can save the plan but fail before saving any questions. Retry only
  // when the backend explicitly guarantees the operation is safe to retry.
  const retrySafe = response.status() >= 500 &&
    json?.detail?.retry_safe === true &&
    json?.detail?.work_saved === true &&
    json?.detail?.questions_saved === false;
  if (retrySafe) {
    const threadId = response.url().match(/survey-plan\/([^/?#]+)\/approve/)?.[1];
    expect(threadId, "thread id missing while recovering a retry-safe approval").toBeTruthy();
    const beforeRetry = await page.request.get(`${API_BASE}/survey-plan/${threadId}`);
    expect(beforeRetry.ok()).toBeTruthy();
    const savedPlan = await beforeRetry.json();
    expect(savedPlan.approval_status).toBe("awaiting_approval");
    expect(savedPlan.generated_questions ?? null).toBeNull();
    ({ response, json } = await approve());
  }
  expect(response.ok(), `approve HTTP ${response.status()}: ${JSON.stringify(json?.detail ?? json)}`).toBeTruthy();

  await page.waitForURL(/\/survey_builder\/builder\/\d+/, { timeout: 120_000 });
  const match = page.url().match(/builder\/(\d+)/);
  const surveyId = match?.[1] ?? "";
  expect(surveyId).toBeTruthy();
  return { surveyId, approveJson: json };
}

export async function rejectPlanWithFeedback(page: Page, feedback: string) {
  await page.getByRole("button", { name: /Reject Plan/i }).click();
  await page.getByLabel(/Feedback/i).fill(feedback);
  const rejectWait = waitForUpsertSurveyResponse(page, "/reject", "POST");
  await page.getByRole("button", { name: /Reject & Regenerate/i }).click();
  return rejectWait;
}

export async function submitBuilderEdit(page: Page, instructions: string) {
  await page.getByPlaceholder(/update instructions/i).fill(instructions);
  const updateWait = waitForUpsertSurveyResponse(page, "/update", "POST");
  await page.getByRole("button", { name: /Submit Edit/i }).click();
  return updateWait;
}

export function extractGeneratedTypeMap(approveJson: any): Record<string, string> {
  const survey = approveJson?.survey || approveJson?.data?.survey || approveJson;
  const pages = survey?.pages || approveJson?.generated_questions?.pages || [];
  const map: Record<string, string> = {};

  const normalize = (t: string) => {
    const raw = String(t || "").toLowerCase();
    if (raw === "text" || raw === "textfield") return "text_field";
    if (raw === "textarea") return "text_area";
    if (raw === "select" || raw === "dropdown") return "dropdown_list";
    if (raw === "checkbox") return "checkbox_list";
    return raw;
  };

  for (const page of pages) {
    const items = page.questions || page.controls || [];
    for (const q of items) {
      const specId = q.spec_id || q.id;
      const qType = normalize(q.question_type || q.type || "");
      if (specId && qType) map[String(specId)] = qType;
    }
  }
  return map;
}

export function extractSpecTypeMap(planJson: any): Record<string, string> {
  const plan = planJson?.plan || planJson?.data?.plan || planJson;
  const pages = plan?.pages || [];
  const map: Record<string, string> = {};
  for (const page of pages) {
    for (const spec of page.question_specs || []) {
      if (spec?.spec_id) map[spec.spec_id] = String(spec.question_type);
    }
  }
  return map;
}

export function readOperationAccounting(updateJson: any) {
  const root = updateJson?.data || updateJson;
  return {
    fully_applied: root?.fully_applied,
    applied_operations_count: root?.applied_operations_count,
    blocked_operations_count: root?.blocked_operations_count,
    failed_operations_count: root?.failed_operations_count,
    operations: root?.operations || root?.operation_results || [],
    version: root?.version ?? root?.plan?.version,
    rendered_pages: root?.rendered_pages || root?.survey?.pages,
  };
}
