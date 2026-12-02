import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { API_BASE } from "./helpers/env";
import { approvePlanAndOpenBuilder, createQaSurveyPlan } from "./helpers/survey-flow";

test.use({ launchOptions: { executablePath: process.env.E2E_CHROME_EXECUTABLE } });

const STRUCTURE_TEMPLATE_PATH = process.env.E2E_SURVEY_STRUCTURE_TEMPLATE_PATH;
const ATTACHED_EXECUTIVE_PROMPT =
  "نحتاج من المنصة اقتراح استمارة التعداد العام للسكان والمساكن لإمارة عجمان 2027 لمركز عجمان للإحصاء، " +
  "تُجمع بالجهاز اللوحي مع إتاحة العد الذاتي، باللغتين العربية والإنجليزية، وتستفيد من بيانات الحصر وGIS " +
  "في التعبئة التلقائية. تغطي الاستمارة المبنى والمسكن والأسرة والأفراد حسب ليلة الإسناد الزمني، " +
  "وتشمل التعليم والحالة العملية والصحة، ومحوراً للمجتمع الرقمي والذكاء الاصطناعي للأسر المواطنة، " +
  "مع قواعد المطابقة والإغلاق واستبيان رضا يُرسل للأسرة بعد الانتهاء. نتوقع مراعاة خصوصية عجمان، " +
  "مثل أنواع المباني المحلية ونظام حصنتك للفلل، وأن تُذكر النقاط غير المحسومة كأسئلة للعميل.";

let originalTemplateText = "";

test.beforeAll(() => {
  if (!STRUCTURE_TEMPLATE_PATH) {
    throw new Error("Set E2E_SURVEY_STRUCTURE_TEMPLATE_PATH to the backend's saved survey-structure-template.json.");
  }
  originalTemplateText = fs.readFileSync(STRUCTURE_TEMPLATE_PATH, "utf8");
  const template = JSON.parse(originalTemplateText);
  template.constraints.max_questions_per_section = 2;
  fs.writeFileSync(STRUCTURE_TEMPLATE_PATH, `${JSON.stringify(template, null, 2)}\n`, "utf8");
});

test.afterAll(() => {
  if (STRUCTURE_TEMPLATE_PATH && originalTemplateText) {
    fs.writeFileSync(STRUCTURE_TEMPLATE_PATH, originalTemplateText, "utf8");
  }
});

async function fetchPlan(page: Page, threadId: string) {
  const response = await page.request.get(`${API_BASE}/survey-plan/${threadId}`);
  expect(response.ok(), `plan GET returned ${response.status()}`).toBeTruthy();
  const body = await response.json();
  return body?.data?.plan || body?.plan || body;
}

function planQuestionCount(section: any): number {
  return Number(section?.section_brief?.question_count ?? section?.question_specs?.length ?? 0);
}

function responsePages(body: any): any[] {
  const root = body?.data || body;
  const candidates = [
    root?.generated_questions?.rendered_pages,
    root?.generated_questions?.survey?.pages,
    root?.generated_questions?.pages,
    root?.survey?.pages,
    root?.rendered_pages,
  ];
  return candidates.find(Array.isArray) || [];
}

test("attached staged census prompt reads the saved template, waits for approval, and preserves coverage blockers", async ({ page }) => {
  test.setTimeout(600_000);
  const generationOrApprovalRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/approve(?:\?|$)|\/generate-questions(?:\?|$)/.test(request.url()) && request.method() === "POST") {
      generationOrApprovalRequests.push(request.url());
    }
  });

  const createRequest = page.waitForRequest(
    (request) => request.method() === "POST" && /\/survey-plan(?:\?|$)/.test(request.url()),
    { timeout: 180_000 },
  );
  const created = await createQaSurveyPlan(page, {
    name: `AI planning census E2E ${Date.now()}`,
    language: "Bilingual",
    typeLabel: /^General$/i,
    model: "gpt-5.4-mini",
    prompt: ATTACHED_EXECUTIVE_PROMPT,
  });
  const createBody = (await createRequest).postDataJSON();
  expect(createBody).not.toHaveProperty("attachedFileContent");
  expect(createBody).not.toHaveProperty("attachedFileName");
  expect(createBody).not.toHaveProperty("numQuestions");
  expect(createBody).not.toHaveProperty("numPages");

  let plan = await fetchPlan(page, created.threadId);
  expect(plan.structure_template?.constraints?.max_questions_per_section).toBe(2);
  expect(plan.pages.length).toBeGreaterThan(1);
  expect(Math.max(...plan.pages.map(planQuestionCount))).toBe(2);
  expect(plan.pages.every((section: any) => planQuestionCount(section) <= 2)).toBe(true);
  expect(generationOrApprovalRequests).toEqual([]);

  const sectionToEdit = plan.pages.find((section: any) => planQuestionCount(section) === 2);
  expect(sectionToEdit, "the saved two-question limit should produce an editable two-question section").toBeTruthy();
  const editedInput = page.getByTestId(`planned-question-count-${sectionToEdit.id}`);
  await editedInput.fill("1");
  await expect(page.getByRole("button", { name: "Save plan changes" })).toBeEnabled();
  const revisionResponse = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().includes("/revise-structure"),
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "Save plan changes" }).click();
  const revision = await revisionResponse;
  expect(revision.status(), await revision.text()).toBe(200);

  const revisedPlan = await fetchPlan(page, created.threadId);
  expect(revisedPlan.version).toBeGreaterThan(plan.version);
  expect(planQuestionCount(revisedPlan.pages.find((section: any) => section.id === sectionToEdit.id))).toBe(1);
  expect(revisedPlan.pages.every((section: any) => planQuestionCount(section) <= 2)).toBe(true);
  plan = revisedPlan;
  expect(generationOrApprovalRequests).toEqual([]);

  const approvalResponseWait = page.waitForResponse(
    (response) => response.request().method() === "POST" && /\/approve(?:\?|$)/.test(response.url()),
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: /Approve & Build Survey/i }).click();
  const approvalResponse = await approvalResponseWait;
  expect(approvalResponse.status()).toBe(409);
  const approvalBody = await approvalResponse.json();
  expect(approvalBody.detail.code).toBe("COVERAGE_INCOMPLETE");
  expect(approvalBody.detail.blocking_requirements.length).toBeGreaterThan(0);
  expect(generationOrApprovalRequests.some((url) => url.includes("/approve"))).toBe(true);

  const afterBlockedApproval = await fetchPlan(page, created.threadId);
  expect(afterBlockedApproval.approval_status).toBe("awaiting_approval");
  expect(afterBlockedApproval.version).toBe(plan.version);
  expect(afterBlockedApproval.generated_questions).toBeFalsy();
  await test.info().attach("ai-planning-e2e.json", {
    body: JSON.stringify({
      threadId: created.threadId,
      templateConstraint: plan.structure_template.constraints.max_questions_per_section,
      planVersion: plan.version,
      editedSectionId: sectionToEdit.id,
      approvalBlockedByCoverage: approvalBody.detail.blocking_requirements.map((item: any) => item.id),
      generatedQuestionCount: 0,
      workbookAttached: Boolean(createBody.attachedFileContent || createBody.attachedFileName),
    }, null, 2),
    contentType: "application/json",
  });
});

test("workplace plan uses the changed template count and saves approved questions in the editor", async ({ page }) => {
  test.setTimeout(600_000);
  const generationOrApprovalRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/approve(?:\?|$)|\/generate-questions(?:\?|$)/.test(request.url()) && request.method() === "POST") {
      generationOrApprovalRequests.push(request.url());
    }
  });

  const createRequest = page.waitForRequest(
    (request) => request.method() === "POST" && /\/survey-plan(?:\?|$)/.test(request.url()),
    { timeout: 180_000 },
  );
  const created = await createQaSurveyPlan(page, {
    name: `AI planning workplace E2E ${Date.now()}`,
    language: "English",
    typeLabel: /^General$/i,
    model: "gpt-5.4-mini",
    prompt: "Create a survey about women’s experiences in the workplace. Cover career progression, workplace flexibility, and barriers to advancement. Organize the main survey into ordered sections named Career progression, Workplace flexibility, and Barriers to advancement.",
  });
  const createBody = (await createRequest).postDataJSON();
  expect(createBody).not.toHaveProperty("attachedFileContent");
  expect(createBody).not.toHaveProperty("numQuestions");
  expect(createBody).not.toHaveProperty("numPages");

  let plan = await fetchPlan(page, created.threadId);
  expect(plan.structure_template?.constraints?.max_questions_per_section).toBe(2);
  expect(plan.pages.length).toBeGreaterThan(0);
  expect(Math.max(...plan.pages.map(planQuestionCount))).toBe(2);
  expect(plan.pages.every((section: any) => planQuestionCount(section) <= 2)).toBe(true);
  expect(JSON.stringify(plan).toLowerCase()).not.toMatch(/census|ajman|عجمان|التعداد/);
  const censusEntityLevels = new Set(["building", "dwelling", "household", "digital_society"]);
  expect(plan.pages.some((section: any) => censusEntityLevels.has(section.entity_level))).toBe(false);
  expect(plan.pages.some((section: any) =>
    (section.question_specs || []).some((spec: any) => censusEntityLevels.has(spec.entity_level))
  )).toBe(false);
  expect(generationOrApprovalRequests).toEqual([]);

  const sectionToEdit = [...plan.pages].reverse().find((section: any) => planQuestionCount(section) === 2);
  expect(sectionToEdit).toBeTruthy();
  await page.getByTestId(`planned-question-count-${sectionToEdit.id}`).fill("1");
  const branchTrigger = plan.pages.find((section: any) => /career|workplace|advancement|flexibility/i.test(JSON.stringify(section.title ?? section.name))) || plan.pages[0];
  if (String(branchTrigger.id) !== String(sectionToEdit.id)) {
    await page.getByTestId(`planned-question-count-${branchTrigger.id}`).fill("1");
  }
  await page.getByRole("button", { name: "Accept suggestion" }).click();
  const revisionResponse = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().includes("/revise-structure"),
    { timeout: 30_000 },
  );
  await page.getByRole("button", { name: "Save plan changes" }).click();
  expect((await revisionResponse).status()).toBe(200);
  plan = await fetchPlan(page, created.threadId);
  expect(planQuestionCount(plan.pages.find((section: any) => section.id === sectionToEdit.id))).toBe(1);
  expect(planQuestionCount(plan.pages.find((section: any) => section.id === branchTrigger.id))).toBe(2);
  expect(plan.pages.some((section: any) => /parental leave/i.test(JSON.stringify(section.title ?? section.name)))).toBe(true);
  expect(plan.rule_planning?.rule_opportunities?.some((rule: any) =>
    rule.trigger_question === "workplace_leave_taken"
  )).toBe(true);
  expect(generationOrApprovalRequests).toEqual([]);

  const { surveyId, approveJson } = await approvePlanAndOpenBuilder(page);
  const generatedPages = responsePages(approveJson);
  expect(generatedPages.length).toBeGreaterThan(0);
  const generatedEditedSection = generatedPages.find((section: any) =>
    String(section.id ?? section.page_id) === String(sectionToEdit.id)
  );
  expect(generatedEditedSection?.questions || generatedEditedSection?.controls || []).toHaveLength(1);
  expect(generatedPages.every((section: any) => (section.questions || section.controls || []).length <= 2)).toBe(true);
  const generatedSurvey = approveJson?.data?.survey || approveJson?.survey || approveJson;
  const generatedRules = generatedSurvey?.rules || generatedSurvey?.skip_logic || [];
  expect(generatedRules.length).toBeGreaterThan(0);
  expect(JSON.stringify(generatedRules)).toContain("workplace_leave_taken");

  await expect(page).toHaveURL(new RegExp(`/survey_builder/builder/${surveyId}`));
  await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();
  await page.reload();
  await expect(page.getByPlaceholder(/update instructions/i)).toBeVisible();

  const saved = await page.request.get(`${API_BASE}/survey-plan/${created.threadId}/latest`);
  expect(saved.ok(), `saved survey GET returned ${saved.status()}`).toBeTruthy();
  const savedPages = responsePages(await saved.json());
  expect(savedPages.length).toBeGreaterThan(0);
  const savedEditedSection = savedPages.find((section: any) =>
    String(section.id ?? section.page_id) === String(sectionToEdit.id)
  );
  expect(savedEditedSection?.questions || savedEditedSection?.controls || []).toHaveLength(1);

  await test.info().attach("workplace-ai-planning-e2e.json", {
    body: JSON.stringify({
      threadId: created.threadId,
      surveyId,
      templateConstraint: plan.structure_template.constraints.max_questions_per_section,
      planVersion: plan.version,
      editedSectionId: sectionToEdit.id,
      generatedQuestionCount: (generatedEditedSection.questions || generatedEditedSection.controls).length,
      savedQuestionCount: (savedEditedSection.questions || savedEditedSection.controls).length,
      workbookAttached: Boolean(createBody.attachedFileContent || createBody.attachedFileName),
    }, null, 2),
    contentType: "application/json",
  });
});
