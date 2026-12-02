import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ launchOptions: { executablePath: process.env.PLANNER_WORKSPACE_CHROMIUM } });

const base = process.env.PLANNER_WORKSPACE_URL ?? "http://127.0.0.1:5183/survey_builder/";

async function createPlan(page: Page, title: string, prompt: string, arabic = false) {
  await page.goto(base);
  await page.getByRole("link", { name: /Create new survey/i }).click();
  await page.getByLabel(/^Survey Name$/).fill(title);
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: "General", exact: true }).click();
  if (arabic) {
    await page.getByRole("combobox").nth(1).click();
    await page.getByRole("option", { name: "Arabic", exact: true }).click();
  }
  await page.getByRole("button", { name: /Save & Continue/ }).click();
  await page.locator("textarea").first().fill(prompt);
  await page.getByRole("button", { name: "Generate", exact: true }).click();
}

test("simple review preserves edits across a failed save and approves the saved revision", async ({ page }, info) => {
  const plan = {
    thread_id: "workspace-test", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: {
      title: "Customer satisfaction", language: "en", version: 1, estimated_question_count: 5,
      preparation_effort: undefined as undefined | {
        basis: string; source: string; traditional: { low: number; high: number }; assisted: { low: number; high: number };
      },
      preparation_workload: {
        sections: 1, planned_fields: 5, requirements: 1, entity_levels: 0, cross_entity_links: 0,
        planned_rules: 0, option_fields: 4, option_entries: 2, ai_drafts: 5, workbook_fields: 0,
        document_fields: 0, template_fields: 0, placeholders: 0, unattributed_fields: 0,
        attachment_used: false, workbook_translation: false,
      },
      pages: [{ id: "feedback", title: "Service feedback", section_brief: { summary: "Measure service satisfaction", question_count: 5 },
        question_specs: [
          { spec_id: "service", question_type: "radio", intent: "Service quality", options_hint: ["Good", "Poor"] },
          { spec_id: "time", question_type: "scale", intent: "Response time" },
          { spec_id: "staff", question_type: "scale", intent: "Staff professionalism" },
          { spec_id: "overall", question_type: "scale", intent: "Overall satisfaction" },
          { spec_id: "suggestion", question_type: "text_area", intent: "Suggestions for improvement" },
        ] }],
    },
  };
  let edits = 0;
  let approved = 0;
  let analyses = 0;
  await page.route("**/api/upsert-survey/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/research-potential")) {
      analyses++;
      return route.fulfill({ json: { status: "ready", analyzed_plan_version: plan.version, opportunities: [] } });
    }
    if (path.endsWith("/revise-structure")) {
      expect(request.postDataJSON()).toMatchObject({ expected_version: 1, question_counts: { feedback: 6 } });
      expect(request.postDataJSON().preparation_activity).toMatchObject({
        session_id: expect.any(String), review_ms: expect.any(Number), editing_ms: expect.any(Number), approval_ms: 0,
      });
      if (++edits === 1) {
        await route.fulfill({ status: 503, json: { detail: "Test save failure" } });
        return;
      }
      plan.version = plan.plan.version = 2;
      plan.plan.estimated_question_count = plan.plan.pages[0].section_brief.question_count = 6;
      plan.plan.preparation_workload.planned_fields = 6;
      plan.plan.preparation_workload.placeholders = 1;
      plan.plan.preparation_effort = {
        basis: "tasks", source: "Browser fixture benchmark", traditional: { low: 45, high: 65 }, assisted: { low: 20, high: 30 },
      };
    }
    if (path.endsWith("/approve")) {
      approved++;
      expect(request.postDataJSON()).toMatchObject({ expected_version: 2 });
      expect(request.postDataJSON().preparation_activity?.approval_ms).toBeGreaterThan(0);
      if (approved === 1) {
        await route.fulfill({ status: 503, json: { detail: "Test generation failure" } });
        return;
      }
      await route.fulfill({ json: { survey: {
        id: plan.thread_id, surveyVersion: "2", title: "Customer satisfaction", language: "en", rules: [],
        pages: [{ id: "feedback", title: "Service feedback",
          controls: Array.from({ length: 6 }, (_, index) => ({
            id: `feedback-${index}`, type: "text_field", label: { en: `Service question ${index + 1}` },
          })) }],
      } } });
      return;
    }
    await route.fulfill({ json: path.endsWith("/generation-capabilities") ? { generation_idempotency: "durable-v1" } : plan });
  });
  await createPlan(page, "Customer satisfaction", "Create a five-question customer satisfaction survey.");
  await expect(page.getByText("Survey planning workspace")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Plan views" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Discover Your Research Potential" }).getByRole("status"))
    .toHaveText("The diagnosis found no new research opportunities for this brief and plan.");
  const productivity = page.getByRole("region", { name: "Preparation progress" });
  const savings = productivity.getByTestId("preparation-savings");
  await expect(productivity).toHaveAttribute("dir", "ltr");
  await expect(productivity).toContainText("AI-drafted question specifications · 5");
  await expect(savings).toHaveCount(0);
  await expect(productivity.getByText("Traditional", { exact: true })).toHaveCount(0);
  await expect(productivity.locator("input")).toHaveCount(0);
  await expect(productivity).not.toContainText("unavailable");
  await productivity.screenshot({ path: info.outputPath("preparation-en-work.png") });
  await productivity.getByRole("button", { name: "Review planned sections" }).click();
  await expect(page.locator("#review-structure")).toBeFocused();
  const count = page.getByRole("spinbutton", { name: /Planned question count/ });
  await count.fill("6");
  await expect(page.getByText(/Unsaved changes/)).toBeVisible();
  await expect(productivity.getByRole("button", { name: "Open pending edits" })).toBeVisible();
  await count.fill("0");
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: "Save plan changes" })).toBeDisabled();
  await count.fill("6");
  const approval = page.getByRole("button", { name: /Approve & Build Survey|Approve plan and generate/ }).first();
  await expect(approval).toBeDisabled();
  await page.getByRole("button", { name: "Save plan changes" }).click();
  await expect(page.getByRole("alert")).toContainText("Test save failure");
  expect(analyses).toBe(1);
  await expect(count).toHaveValue("6");
  await page.getByRole("button", { name: "Save plan changes" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await expect(productivity).toContainText("Planned questions and fields · 6");
  await expect(savings).toContainText("15–45 min");
  await expect(productivity.getByLabel("Estimated active researcher effort")).toBeVisible();
  await productivity.screenshot({ path: info.outputPath("preparation-en-estimate.png") });
  await productivity.getByText("Preparation details", { exact: true }).press("Enter");
  await expect(productivity.getByText("Question slots awaiting drafting · 1")).toBeVisible();
  await expect(productivity).toContainText("Estimate from benchmarked task effort");
  await expect.poll(() => analyses).toBe(2);
  await page.reload();
  await expect(count).toHaveValue("6");
  await approval.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Approve this plan version?");
  expect(approved).toBe(0);
  await dialog.getByRole("button", { name: /Approve & Build Survey|Approve plan and generate/ }).click();
  await expect.poll(() => approved).toBe(1);
  await expect(approval).toBeEnabled();
  await approval.click();
  await dialog.getByRole("button", { name: /Approve & Build Survey|Approve plan and generate/ }).click();
  await page.waitForURL(/\/builder\//);
  await expect(page.getByText("Service question 6", { exact: true }).first()).toBeVisible();
  expect(approved).toBe(2);
});

test("count reductions reveal affected indicators and prevent removing protected questions", async ({ page }) => {
  const plan = {
    thread_id: "workspace-protection", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: {
      title: "Customer feedback", language: "en", version: 1, estimated_question_count: 3,
      pages: [{ id: "feedback", title: "Service feedback", section_brief: { question_count: 3 },
        question_specs: [
          { spec_id: "channel", question_type: "radio", intent: "Service channel" },
          { spec_id: "reported", question_type: "scale", intent: "Required service rating", required: true },
          { spec_id: "access", question_type: "scale", intent: "Ease of access" },
        ] }],
      indicator_coverage: [{ label: "Service", items: [{
        label: "Access score", status: "inputs_present", fields: [{ id: "access", label: "Ease of access" }],
      }] }],
    },
  };
  let saves = 0;
  await page.route("**/api/upsert-survey/**", async route => {
    const url = route.request().url();
    if (url.includes("generation-capabilities")) return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    if (new URL(url).pathname.endsWith("/revise-structure")) {
      saves++;
      expect(route.request().postDataJSON()).toMatchObject({ question_counts: { feedback: 2 }, expected_version: 1 });
      plan.version = plan.plan.version = 2;
      plan.plan.pages[0].section_brief.question_count = plan.plan.estimated_question_count = 2;
      plan.plan.pages[0].question_specs.pop();
      plan.plan.indicator_coverage[0].items[0].fields = [];
      plan.plan.indicator_coverage[0].items[0].status = "missing";
    }
    return route.fulfill({ json: plan });
  });
  await createPlan(page, "Customer feedback", "Review access to customer services.");
  await page.getByRole("button", { name: "Survey structure", exact: true }).click();
  const count = page.getByRole("spinbutton", { name: "Planned question count for Service feedback" });
  const save = page.getByRole("button", { name: "Save plan changes" });
  await count.fill("1");
  await expect(page.getByText("This reduction would remove protected fields.")).toBeVisible();
  await expect(save).toBeDisabled();
  await count.fill("2");
  await expect(page.getByText(/Affected indicators · Access score/)).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole("checkbox", { name: "Apply this reduction and recalculate coverage." }).check();
  await save.click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  expect(saves).toBe(1);
});

test("fieldwork estimates update instantly and preserve optional costing", async ({ page }, info) => {
  let researchRequests = 0;
  await page.route("**/api/upsert-survey/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/research-potential")) {
      researchRequests++;
      const label = (en: string, ar: string) => ({ en, ar });
      return route.fulfill({ json: { status: "ready", analyzed_plan_version: 1, opportunities: [{
        id: "reuse-rating", title: label("Reuse the service rating", "أعد استخدام تقييم الخدمة"),
        benefit: label("Avoid asking for the same rating twice.", "تجنّب طلب التقييم نفسه مرتين."),
        evidence: label("The feedback section records a service rating.", "يسجّل قسم الملاحظات تقييم الخدمة."),
        population: label("Service users", "مستخدمو الخدمة"),
        proposed_action: label("Check whether the second rating uses the same scale.", "تحقّق من استخدام المقياس نفسه للتقييم الثاني."),
        field_ids: ["rating"], section_ids: ["feedback"], analysis: "design_check",
        category: "collection_effort", additional_questions: "unknown", missing_prerequisites: [],
        feasibility: "confirm", analyzed_plan_version: 1,
      }] } });
    }
    return route.fulfill({ json: path.endsWith("/generation-capabilities")
    ? { generation_idempotency: "durable-v1" }
    : { thread_id: "workspace-fieldwork-test", approval_status: "awaiting_approval", attempt: 1, version: 1,
      plan: { title: "Fieldwork", language: "en", version: 1,
        interview_timing: { estimated_seconds: 1800, minimum_seconds: 300, intro_seconds: 30, section_seconds: 15,
          default_seconds: 20, type_seconds: { text_field: 30, rank: 45, text_area: 60 }, fields: [] },
        fieldwork_timing: {
          model: "fieldwork-v1", plan_version: 1, complete: true, levels: ["interview"],
          repeated_people: false, conditional_runtime: false, requirements: {}, opportunities: {}, complexity: {},
          profiles: [{ id: "unselected", label: "Single path", seconds: { interview: { low: 1815, high: 1815 } },
            skipped: [], unresolved: [] }],
        },
        pages: [{ id: "feedback", title: "Feedback", section_brief: { question_count: 5 },
          question_specs: [{ spec_id: "rating", question_type: "scale", intent: "Service rating" }] }] } },
    });
  });
  await createPlan(page, "Fieldwork", "Plan fieldwork for 100 interviews with 4 researchers within 3 working days.");
  await page.getByText("Time and Fieldwork Impact", { exact: true }).click();
  const fieldwork = page.getByRole("region", { name: "Plan your fieldwork smarter" });
  const result = fieldwork.getByRole("status");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(fieldwork).toHaveAttribute("dir", "ltr");
  await expect(result.locator("strong")).toHaveText("3");
  await expect(fieldwork.getByText(/Planned collection path/)).toBeVisible();
  await expect(fieldwork).toContainText("30 minutes and 15 seconds");
  await expect(fieldwork.getByLabel("Respondent profile")).toHaveCount(0);
  await expect(fieldwork.getByLabel("People per household")).toHaveCount(0);
  await expect(fieldwork.getByText("Estimated interviewing staff cost")).toHaveCount(0);
  const interviewsSlider = fieldwork.getByRole("slider", { name: "Adjust interviews" });
  const hoursSlider = fieldwork.getByRole("slider", { name: "Adjust daily hours" });
  const interviewCount = fieldwork.getByRole("spinbutton", { name: "Interviews", exact: true });
  const researcherCount = fieldwork.getByRole("spinbutton", { name: "Researchers", exact: true });
  const interviewingHours = fieldwork.getByText("Interviewing hours", { exact: true }).locator("..");
  const interviewsPerDay = fieldwork.getByText("Interviews per day", { exact: true }).locator("..");
  await expect(interviewsSlider).toHaveValue("100");
  await interviewsSlider.fill("200");
  await expect(interviewCount).toHaveValue("200");
  await expect(interviewingHours).toContainText("100.83");
  await expect(result.locator("strong")).toHaveText("5");
  await fieldwork.getByRole("button", { name: "Increase researchers" }).click();
  await expect(researcherCount).toHaveValue("5");
  await expect(fieldwork.getByRole("slider", { name: "Adjust researchers" })).toHaveValue("5");
  await expect(interviewsPerDay).toContainText("59.5");
  await expect(result.locator("strong")).toHaveText("4");
  await hoursSlider.fill("8");
  await expect(fieldwork.getByRole("spinbutton", { name: "Hours per researcher per day" })).toHaveValue("8");
  await expect(interviewsPerDay).toContainText("79.34");
  await expect(result.locator("strong")).toHaveText("3");
  await interviewCount.fill("-1");
  await interviewCount.press("Tab");
  await expect(interviewCount).toHaveValue("200");
  await fieldwork.getByRole("button", { name: "Reset fieldwork inputs" }).click();
  await expect(interviewsSlider).toHaveValue("100");
  await expect(researcherCount).toHaveValue("4");
  await expect(hoursSlider).toHaveValue("6");
  await fieldwork.getByRole("button", { name: "Meet my deadline" }).click();
  await expect(fieldwork.getByLabel("Target working days")).toHaveValue("3");
  await expect(result.locator("strong")).toHaveText("3");
  await fieldwork.getByLabel("Target working days").fill("1");
  await expect(result.locator("strong")).toHaveText("9");
  await expect(result).toContainText("Add 5 to your team of 4.");
  await fieldwork.getByRole("button", { name: "Use my current team" }).click();
  await expect(result.locator("strong")).toHaveText("3");
  await fieldwork.screenshot({ path: info.outputPath("fieldwork-en.png"), style: ".sticky, .app-header { position: static !important; }" });
  await fieldwork.getByRole("button", { name: "Settings" }).press("Enter");
  await settings.getByLabel("Staffing scenario").selectOption("faster");
  await expect(result.locator("strong")).toHaveText("2");
  await expect(fieldwork.getByText("Hypothetical staffing scenario")).toBeVisible();
  await settings.getByLabel("Interviews", { exact: true }).fill("10000");
  await settings.getByLabel("Minutes per interview", { exact: true }).fill("60");
  await settings.getByLabel("Researchers", { exact: true }).fill("50");
  await expect(settings.getByLabel("Staffing scenario")).toHaveValue("");
  await page.keyboard.press("Escape");
  await fieldwork.getByRole("button", { name: "Save time", exact: true }).click();
  await expect(fieldwork.getByText(/AI proposal · Reuse the service rating/)).toBeVisible();
  await expect(result.locator("strong")).toHaveCount(0);
  await fieldwork.getByRole("button", { name: "Try 5 minutes less" }).click();
  await expect(fieldwork.getByLabel("Alternative minutes per interview")).toHaveValue("55");
  await expect(result).toContainText("2.78 team days saved");
  await interviewsSlider.fill("5000");
  await expect(result).toContainText("1.39 team days saved");
  await interviewCount.fill("10000");
  await expect(interviewsSlider).toHaveValue("10000");
  await expect(fieldwork.getByText("Potential staff time value")).toHaveCount(0);
  await fieldwork.getByRole("button", { name: "Settings" }).click();
  await settings.getByLabel("Hourly staff cost (optional)").fill("40");
  await settings.getByLabel("Staff cost currency").selectOption("USD");
  await page.keyboard.press("Escape");
  await expect(fieldwork.getByText("Alternative interviewing hours").locator("..")).toContainText("9,166.67");
  await expect(fieldwork.getByText("Potential staff time value").locator("..")).toContainText("$33,333.33");
  await fieldwork.getByRole("button", { name: "Settings" }).click();
  await settings.getByLabel("Daily interviewing hours per researcher").fill("25");
  await expect(fieldwork.getByRole("alert")).toBeVisible();
  await settings.getByRole("button", { name: "Reset assumptions" }).click();
  await page.keyboard.press("Escape");
  await fieldwork.getByRole("button", { name: "Use my current team" }).click();
  await expect(result.locator("strong")).toHaveText("3");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await fieldwork.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(researchRequests).toBe(1);
});

test("household fieldwork uses selected routes and preserves overrides on save", async ({ page }) => {
  let version = 1;
  let researchRequests = 0;
  const model = () => {
    const effort = (low: number, high = low) => ({ low, high });
    const shared = { interview: effort(60), building: effort(300), dwelling: effort(180) };
    const profile = (id: string, label: string, seconds: object, skipped: string[] = [], unit = "interview") =>
      ({ id, label, unit, seconds: { ...shared, ...seconds }, skipped, unresolved: [] });
    return {
      model: "fieldwork-v1", plan_version: version, complete: true, conditional_runtime: true, repeated_people: true,
      levels: ["building", "dwelling", "household", "person", "interview"],
      requirements: { interviews: { value: 12, source: "organization" } },
      profiles: [
        profile("citizen", "Citizen household", { household: effort(version === 1 ? 240 : 300), person: effort(150) }),
        profile("non-citizen", "Non-citizen household", { household: effort(120), person: effort(150) }, ["digital"]),
        profile("vacant", "Vacant dwelling", {}, ["digital"], "dwelling"),
      ],
      opportunities: { prefill: [{ id: "building-code", label: "Building code" }] },
      complexity: { conditional: [{ id: "digital", label: "Digital use" }] },
    };
  };
  await page.route("**/api/upsert-survey/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/generation-capabilities")) return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    if (path.endsWith("/research-potential")) {
      researchRequests++;
      return route.fulfill({ json: { status: "ready", analyzed_plan_version: version, opportunities: [],
        fieldwork: { profile_ids: ["citizen"], complexity_field_ids: ["digital"] } } });
    }
    if (path.endsWith("/revise-structure")) version++;
    if (path.endsWith("/approve")) {
      expect(route.request().postDataJSON()).toMatchObject({ expected_version: 2 });
      return route.fulfill({ json: { survey: {
        id: "workspace-household-timing", surveyVersion: "2", title: "Household study", language: "en", rules: [],
        pages: [{ id: "household", title: "Household details", controls: [
          { id: "profile", type: "text_field", label: { en: "Household profile" } },
          { id: "building", type: "text_field", label: { en: "Building code" } },
        ] }],
      } } });
    }
    return route.fulfill({ json: { thread_id: "workspace-household-timing", approval_status: "awaiting_approval",
      attempt: 1, version, plan: { title: "Household study", language: "en", version,
        fieldwork_timing: model(),
        pages: [{ id: "household", title: "Household details", section_brief: { question_count: version } }],
      } } });
  });
  await createPlan(page, "Household study", "Plan household collection with 2 researchers.");
  await page.getByText("Time and Fieldwork Impact", { exact: true }).click();
  const fieldwork = page.getByRole("region", { name: "Plan your fieldwork smarter" });
  const settingsButton = fieldwork.getByRole("button", { name: "Settings" });
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const duration = fieldwork.getByText("Interview duration", { exact: true }).locator("..");
  await expect(duration).toContainText("20 minutes and 30 seconds");
  await expect(fieldwork.getByText("Organization default", { exact: true })).toBeVisible();
  await settingsButton.click();
  await expect(settings.getByRole("option", { name: "Citizen household · AI suggested", exact: true })).toHaveCount(1);
  await settings.getByLabel("People per household").fill("5");
  await expect(duration).toContainText("23 minutes");
  await settings.getByLabel("Respondent profile").selectOption("non-citizen");
  await expect(duration).toContainText("21 minutes");
  await settings.getByLabel("Respondent profile").selectOption("vacant");
  await expect(settings.getByLabel("Dwelling visits", { exact: true })).toHaveValue("12");
  await expect(fieldwork.getByText("Dwelling visit duration", { exact: true }).locator(".."))
    .toContainText("6 minutes and 30 seconds");
  await expect(settings.getByLabel("People per household")).toHaveCount(0);
  await settings.getByLabel("Respondent profile").selectOption("citizen");
  await settings.getByLabel("Minutes per interview", { exact: true }).fill("10");
  await page.keyboard.press("Escape");
  await fieldwork.getByRole("button", { name: "Save time", exact: true }).click();
  await expect(fieldwork.getByText(/Prefill requires runtime/)).toContainText("Building code");
  await fieldwork.getByLabel("Alternative minutes per interview").fill("8");
  await expect(fieldwork.getByText("interviewing hours saved")).toBeVisible();
  expect(researchRequests).toBe(1);

  await page.getByRole("spinbutton", { name: /Planned question count/ }).fill("2");
  await expect(fieldwork.getByText("Save plan changes to refresh the survey estimate.")).toBeVisible();
  await expect(duration).toContainText("10 minutes");
  await page.getByRole("button", { name: "Save plan changes", exact: true }).click();
  await expect(fieldwork.getByText("The plan or estimate changed. Review your alternative duration.")).toBeVisible();
  await expect(fieldwork.getByText("interviewing hours saved")).toHaveCount(0);
  await fieldwork.getByRole("button", { name: "Compare with updated estimate" }).click();
  await expect(fieldwork.getByText("interviewing hours saved")).toBeVisible();
  await settingsButton.click();
  await expect(settings.getByLabel("Minutes per interview", { exact: true })).toHaveValue("10");
  await expect(settings.getByLabel("People per household")).toHaveValue("5");
  await settings.getByLabel("Minutes per interview", { exact: true }).fill("");
  await page.keyboard.press("Escape");
  await expect(duration).toContainText("24 minutes");
  await page.getByRole("button", { name: /Approve & Build Survey|Approve plan and generate/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Approve & Build Survey|Approve plan and generate/ }).click();
  await page.waitForURL(/\/builder\//);
  await expect(page.getByText("Household profile", { exact: true }).first()).toBeVisible();
});

test("fieldwork stays readable and keyboard-operable in Arabic on mobile", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/upsert-survey/**", route => route.fulfill({ json: route.request().url().includes("generation-capabilities")
    ? { generation_idempotency: "durable-v1" }
    : { thread_id: "workspace-fieldwork-rtl", approval_status: "awaiting_approval", attempt: 1, version: 1,
      plan: { title: "العمل الميداني", language: "ar", version: 1, estimated_completion_time: { ar: "٦٠ دقيقة" },
        preparation_workload: {
          sections: 1, planned_fields: 5, requirements: 0, entity_levels: 1, cross_entity_links: 0,
          planned_rules: 0, option_fields: 2, option_entries: 6, ai_drafts: 0, workbook_fields: 5,
          document_fields: 0, template_fields: 0, placeholders: 0, unattributed_fields: 0,
          attachment_used: false, workbook_translation: false,
        },
        pages: [{ id: "feedback", title: "الملاحظات", section_brief: { question_count: 5 } }] } },
  }));
  await createPlan(page, "العمل الميداني", "احسب طاقة العمل الميداني لإجراء ١٬٠٠٠ مقابلة.", true);
  await page.getByText("الوقت وأثر العمل الميداني", { exact: true }).click();
  const fieldwork = page.getByRole("region", { name: "خطّط لتنفيذ بحثك بذكاء" });
  await expect(fieldwork).toHaveAttribute("dir", "rtl");
  await expect(fieldwork.getByRole("button", { name: "استخدم فريقي الحالي" })).toHaveAttribute("aria-pressed", "true");
  const arabicTeam = fieldwork.getByRole("spinbutton", { name: "عدد الباحثين" });
  const arabicTeamSlider = fieldwork.getByRole("slider", { name: "اضبط عدد الباحثين" });
  await arabicTeamSlider.press("ArrowRight");
  await expect(arabicTeam).toHaveValue("21");
  await fieldwork.getByRole("button", { name: "قلّل عدد الباحثين" }).press("Enter");
  await expect(arabicTeamSlider).toHaveValue("20");
  await fieldwork.getByRole("button", { name: "التزم بالموعد" }).press("Enter");
  await expect(fieldwork.getByRole("button", { name: "التزم بالموعد" })).toHaveAttribute("aria-pressed", "true");
  await fieldwork.getByLabel("أيام العمل المستهدفة").fill("5");
  await fieldwork.getByRole("button", { name: "الإعدادات" }).press("Enter");
  const settings = page.getByRole("dialog", { name: "الإعدادات", exact: true });
  await expect(settings).toHaveAttribute("dir", "rtl");
  await expect(settings.getByLabel("عدد المقابلات", { exact: true })).toHaveValue("1000");
  const bounds = (await settings.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(fieldwork.getByRole("button", { name: "الإعدادات" })).toBeFocused();
  expect(await fieldwork.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await fieldwork.screenshot({ path: info.outputPath("fieldwork-ar.png"), style: ".sticky, .app-header { position: static !important; }" });
});

test("preparation progress is readable in Arabic on mobile", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/upsert-survey/**", route => route.fulfill({ json: route.request().url().includes("generation-capabilities")
    ? { generation_idempotency: "durable-v1" }
    : { thread_id: "workspace-preparation-rtl", approval_status: "awaiting_approval", attempt: 1, version: 1,
      plan: { title: "العمل الميداني", language: "ar", version: 1, estimated_completion_time: { ar: "٦٠ دقيقة" },
        preparation_workload: {
          sections: 1, planned_fields: 5, requirements: 0, entity_levels: 1, cross_entity_links: 0,
          planned_rules: 0, option_fields: 2, option_entries: 6, ai_drafts: 0, workbook_fields: 5,
          document_fields: 0, template_fields: 0, placeholders: 0, unattributed_fields: 0,
          attachment_used: false, workbook_translation: false,
        },
        pages: [{ id: "feedback", title: "الملاحظات", section_brief: { question_count: 5 } }] } },
  }));
  await createPlan(page, "العمل الميداني", "احسب طاقة العمل الميداني لإجراء ١٬٠٠٠ مقابلة.", true);
  const preparation = page.getByRole("region", { name: "ما تم إنجازه في إعداد الاستمارة" });
  await expect(preparation).toHaveAttribute("dir", "rtl");
  await expect(preparation).toContainText(`حقول مستندة إلى المصنف · ${new Intl.NumberFormat("ar").format(5)}`);
  await expect(preparation.getByText("مواصفات أسئلة صاغها الخوارزمي", { exact: false })).toHaveCount(0);
  await expect(preparation.getByRole("spinbutton")).toHaveCount(0);
  await preparation.screenshot({ path: info.outputPath("preparation-ar-work.png") });
  await preparation.getByText("تفاصيل الإعداد", { exact: true }).press("Enter");
  await expect(preparation.getByText("تعقيد الخطة · منخفض", { exact: true })).toBeVisible();
  expect(await preparation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("review findings takes the Ajman reviewer to the bilingual approval decision", async ({ page }) => {
  const savedDraft = process.env.PLANNER_WORKSPACE_LANGUAGE_CONFLICT_DRAFT;
  const plan = savedDraft ? JSON.parse(readFileSync(savedDraft, "utf8")) : {
    thread_id: "census-language-review", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: {
      title: { ar: "تعداد عجمان", en: "Ajman Census" }, language: "both", version: 1,
      preparation_effort: { basis: "cohort", source: "Browser fixture cohort",
        traditional: { low: 40, high: 60 }, assisted: { low: 20, high: 30 } },
      pages: [{ id: "household", title: { ar: "الأسرة", en: "Household" }, question_specs: [
        { spec_id: "size", question_type: "numeric", intent: { ar: "حجم الأسرة", en: "Household size" } },
      ] }],
      conflict_resolution: { language_conflict: {
        detected: true, brief_requests: "both", settings_language: "ar", plan_language: "both",
        resolution: null, confirmation_required: true,
      } },
      requirement_coverage: [],
    },
  };
  await page.route("**/api/upsert-survey/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/generation-capabilities")) {
      return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    }
    if (path.endsWith("/approve")) {
      return route.fulfill({ status: 503, json: { detail: "Test approval intercepted" } });
    }
    await route.fulfill({ json: path.endsWith("/research-potential")
      ? { status: "ready", analyzed_plan_version: plan.version, opportunities: [] }
      : plan });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await createPlan(page, "Ajman Census", "أنشئ استمارة تعداد بالعربية والإنجليزية", true);
  if (!savedDraft) {
    const preparation = page.getByRole("region", { name: "ما تم إنجازه في إعداد الاستمارة" });
    const ar = new Intl.NumberFormat("ar");
    await expect(preparation.getByTestId("preparation-savings")).toHaveText(`${ar.format(10)}–${ar.format(40)} دقيقة`);
    expect(await preparation.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  const review = page.getByRole("button", { name: "راجع الملاحظات" });
  const confirm = page.getByRole("button", { name: "أكّد استخدام العربية والإنجليزية" });
  const approve = page.getByRole("button", { name: "اعتماد الخطة وتوليد الأسئلة" });
  await expect(approve).toBeDisabled();
  await expect(page.getByText("أكّد لغة الاستمارة قبل الاعتماد.")).toBeVisible();
  await review.click();
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeInViewport();
  await page.getByRole("button", { name: "هيكل الاستمارة", exact: true }).click();
  await expect(confirm).toBeHidden();
  await review.click();
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeInViewport();
  await confirm.click();
  const confirmed = page.getByText("تم تأكيد لغة الاستمارة: العربية والإنجليزية.", { exact: true });
  await expect(confirmed).toBeFocused();
  await expect(confirmed).toBeInViewport();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("تعارض اللغة:", { exact: true })).toHaveCount(0);
  await expect(approve).toBeEnabled();
  await expect(review).toBeHidden();
  if (!savedDraft) {
    await page.getByText("الوقت وأثر العمل الميداني", { exact: true }).click();
    await page.getByRole("slider", { name: "اضبط عدد الباحثين" }).fill("25");
  }
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(page.getByText("Survey language confirmed: Arabic and English.", { exact: true })).toBeVisible();
  if (!savedDraft) {
    const fieldwork = page.getByRole("region", { name: "Plan your fieldwork smarter" });
    await expect(fieldwork.getByRole("spinbutton", { name: "Researchers", exact: true })).toHaveValue("25");
    await expect(fieldwork.getByRole("slider", { name: "Adjust researchers" })).toHaveValue("25");
  }
  await page.getByRole("button", { name: "العربية", exact: true }).click();
  await approve.click();
  const approval = page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname.endsWith("/approve"));
  await page.getByRole("dialog").getByRole("button", { name: "اعتماد الخطة وتوليد الأسئلة" }).click();
  expect((await approval).postDataJSON()).toMatchObject({ confirm_bilingual: true, expected_version: plan.version });
});

test("Arabic coverage filters and details work on a narrow layout", async ({ page }, info) => {
  const fixture = process.env.PLANNER_WORKSPACE_CENSUS_FIXTURE;
  const plan = fixture ? JSON.parse(readFileSync(fixture, "utf8")) : {
    thread_id: "workspace-ar-test", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: {
      title: { ar: "تغطية الخدمات", en: "Service coverage" }, language: "ar", version: 1,
      pages: [{ id: "services", title: { ar: "الخدمات" }, section_brief: { question_count: 2, audience: { ar: "الأسر" } } }],
      indicator_coverage: [
        { label: { ar: "مؤشرات الخدمات" }, items: [{ label: { ar: "توفر الخدمة" }, status: "inputs_present", fields: [{ id: "service", label: { ar: "نوع الخدمة" } }] }] },
        { label: { ar: "مؤشرات السكان" }, items: [{ label: { ar: "التوزيع السكاني" }, status: "missing", fields: [] }] },
      ],
      rule_planning: { rule_opportunities: [{ display_ar: "اعرض قسم الخدمات للأسر المؤهلة" }] },
    },
  };
  const groups = plan.plan.indicator_coverage;
  const label = groups[0].items[0].localized_label ?? groups[0].items[0].label;
  const searchTerm = typeof label === "string" ? label : label.ar ?? label.en;
  await page.route("**/api/upsert-survey/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/generation-capabilities")) {
      return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    }
    if (!fixture && path.endsWith("/research-potential")) {
      return route.fulfill({ json: { status: "ready", analyzed_plan_version: plan.version, opportunities: [] } });
    }
    await route.fulfill({ json: plan });
  });
  const promptFile = process.env.PLANNER_WORKSPACE_CENSUS_PROMPT;
  await page.setViewportSize({ width: 1366, height: 960 });
  await createPlan(page, "تغطية الخدمات", promptFile ? readFileSync(promptFile, "utf8") : "أنشئ استمارة لتغطية الخدمات", true);
  const workspace = page.locator('main [lang="ar"][dir="rtl"]').first();
  await expect(workspace).toBeVisible();
  await expect(page.getByText("مراجعة الخطة", { exact: true })).toBeVisible();
  const coverage = page.getByRole("region", { name: "ماذا ستتمكن من قياسه؟" });
  await expect(coverage).toBeVisible();
  await expect(coverage.getByRole("table")).toHaveCount(0);
  const cards = coverage.getByRole("button", { expanded: false }).filter({ hasText: "للمراجعة" });
  await expect(cards).toHaveCount(groups.length);
  const number = new Intl.NumberFormat("ar");
  for (const [index, group] of groups.entries()) {
    const available = group.items.filter((item: { status: string }) => item.status === "inputs_present").length;
    await expect(cards.nth(index)).toContainText(number.format(available) + " بمدخلات");
    await expect(cards.nth(index)).toContainText(number.format(group.items.length - available) + " للمراجعة");
  }
  const panel = page.getByRole("region", { name: "اكتشف إمكانيات بحثك" });
  if (fixture) {
    await expect(panel).toHaveCount(1);
    const discoveries = panel.getByRole("button", { expanded: false });
    expect(await discoveries.count()).toBeLessThanOrEqual(3);
    await discoveries.first().click();
    await expect(panel.getByText("المتغيرات الداعمة وأدلة الخطة", { exact: true })).toBeVisible();
    await panel.getByRole("button", { expanded: true }).click();
    const buttons = page.getByRole("region", { name: "قرارات تحتاج انتباهك" });
    if (groups.some((group: { items: { cause_id?: string }[] }) => group.items.some(item => item.cause_id === "labour-force-definition"))) {
      await expect(buttons.getByText(/أكّد سن العمل/)).toHaveCount(1);
      await buttons.getByText("تعريف القوة العاملة", { exact: true }).click();
      await expect(buttons.getByText("معدل البطالة", { exact: true })).toBeVisible();
      await expect(buttons.getByText("معدل المشاركة في سوق العمل", { exact: true })).toBeVisible();
      await buttons.getByText("تعريف القوة العاملة", { exact: true }).click();
    }
    await workspace.screenshot({ path: info.outputPath("coverage-ar-desktop.png"), style: ".sticky, .app-header { position: static !important; }" });
    if (plan.plan.language === "both") {
      await page.getByRole("button", { name: "English", exact: true }).click();
      await expect(page.getByRole("region", { name: "What will your survey measure?" })).toBeVisible();
      await expect(page.locator('[lang="en"][dir="ltr"]').first()).toBeVisible();
      await page.getByRole("button", { name: "العربية", exact: true }).click();
    }
  } else {
    await expect(panel.getByRole("status")).toContainText("لم يجد التقييم فرصاً بحثية جديدة");
  }
  await cards.first().click();
  await expect(coverage.getByRole("row")).toHaveCount(groups[0].items.length + 1);
  await coverage.getByRole("button", { name: "ابحث في جميع المؤشرات" }).click();
  await coverage.getByRole("searchbox").fill(searchTerm);
  await coverage.getByRole("button", { name: searchTerm, exact: true }).click();
  const detail = coverage.locator("aside");
  await expect(detail).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await coverage.evaluate(element => element.scrollWidth <= element.clientWidth)).toBeTruthy();
  await detail.scrollIntoViewIfNeeded();
  await coverage.screenshot({ path: info.outputPath("coverage-ar-mobile.png"), style: ".sticky, .app-header { position: static !important; }" });
  await page.getByRole("button", { name: "هيكل الاستمارة", exact: true }).click();
  await expect(page.getByRole("spinbutton", { name: /عدد الأسئلة المخططة/ }).first()).toBeVisible();
  await expect(coverage).toBeHidden();
});

test("Arabic employee findings respect eligibility and restore a field through the saved plan", async ({ page }, info) => {
  const plan = {
    thread_id: "workspace-employee-impact", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: {
      title: { ar: "رضا الموظفين", en: "Employee satisfaction" }, language: "ar", version: 1,
      target_audience: { ar: "الموظفون", en: "Employees" },
      pages: [{ id: "work", title: { ar: "بيئة العمل", en: "Work environment" },
        section_brief: { question_count: 3 }, question_specs: [
          { spec_id: "balance", question_type: "scale", intent: { ar: "التوازن بين العمل والحياة", en: "Work-life balance" } },
          { spec_id: "job", question_type: "scale", intent: { ar: "الرضا الوظيفي", en: "Job satisfaction" } },
          { spec_id: "parents", question_type: "radio", intent: { ar: "هل لديك أطفال؟", en: "Do you have children?" } },
        ] }],
      rule_planning: { rule_opportunities: [{
        trigger_question: "parents", target_questions: ["balance"], suggested_rule_type: "show_question",
        display_ar: "يظهر سؤال التوازن للموظفين الذين لديهم أطفال",
      }] },
      indicator_coverage: [{ label: { ar: "مؤشرات العمل" }, items: [
        { label: { ar: "فرص التطور المهني", en: "Career development opportunities" }, status: "missing", fields: [],
          ids: ["career"], restore_id: "career", restore_preview: { section_id: "work",
            label: { ar: "فرص التعلم والتدريب", en: "Learning and training opportunities" } } },
        { label: { ar: "إجازات الوالدية", en: "Parental leave" }, status: "missing", fields: [],
          ids: ["leave"], restore_id: "leave", restore_preview: { section_id: "work",
            label: { ar: "تجربة إجازة الوالدية", en: "Parental leave experience" } } },
      ] }],
    },
  };
  let attempts = 0;
  await page.route("**/api/upsert-survey/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/generation-capabilities")) {
      return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    }
    if (path.endsWith("/research-potential")) {
      const label = (en: string, ar: string) => ({ en, ar });
      expect(route.request().postDataJSON()).toEqual({
        expected_version: plan.version, original_prompt: expect.any(String),
      });
      const query = new URL(route.request().url()).searchParams;
      expect(query.has("srv_id")).toBe(true);
      expect(query.has("user_id")).toBe(true);
      return route.fulfill({ json: {
        status: "ready", analyzed_plan_version: plan.version, opportunities: [{
          id: "employee-balance", title: label("Compare job satisfaction and work-life balance", "قارن الرضا الوظيفي والتوازن"),
          benefit: label("Identify where scheduling may merit review.", "حدّد أين تستحق جداول العمل المراجعة."),
          evidence: label("Work-life balance is conditional.", "سؤال التوازن مشروط."),
          population: label("Employees with children", "الموظفون الذين لديهم أطفال"),
          proposed_action: label("Confirm who receives both questions.", "تحقّق ممن يتلقى السؤالين."),
          field_ids: ["balance", "job"], section_ids: ["work"], feasibility: "confirm",
          additional_questions: "unknown", missing_prerequisites: [], analysis: "comparison", analyzed_plan_version: plan.version,
        }],
      } });
    }
    if (path.endsWith("/revise-structure")) {
      expect(route.request().postDataJSON()).toMatchObject({
        expected_version: 1, indicator_restore: { field_id: "career", version: 1 },
      });
      if (++attempts === 1) return route.fulfill({ status: 503, json: { detail: "Test restore failure" } });
      const career = plan.plan.indicator_coverage[0].items[0];
      plan.version = plan.plan.version = 2;
      plan.plan.pages[0].section_brief.question_count = 4;
      plan.plan.pages[0].question_specs.push({ spec_id: "career", question_type: "scale", intent: career.restore_preview.label });
      plan.plan.indicator_coverage[0].items[0] = { ...career, status: "inputs_present", restore_id: "",
        fields: [] };
    }
    return route.fulfill({ json: plan });
  });

  await createPlan(page, "رضا الموظفين", "أنشئ استبياناً لقياس الرضا الوظيفي والتوازن بين العمل والحياة وفرص التطور المهني، مع أسئلة عن إجازات الوالدية للموظفين الذين لديهم أطفال.", true);
  const research = page.getByRole("region", { name: "اكتشف إمكانيات بحثك" });
  await expect(research).toHaveCount(1);
  await research.getByRole("button", { name: /قارن الرضا الوظيفي والتوازن/ }).click();
  await expect(research.getByText("تحقّق ممن يتلقى السؤالين.")).toBeVisible();
  await expect(research.getByText("سؤال التوازن مشروط.")).not.toBeVisible();
  await research.getByText("المتغيرات الداعمة وأدلة الخطة", { exact: true }).click();
  await expect(research.getByText("سؤال التوازن مشروط.")).toBeVisible();
  await research.getByRole("button", { name: "افتح الأسئلة الداعمة", exact: true }).click();
  await expect(page.locator("#structure-field-balance")).toBeFocused();
  await expect(research.getByRole("button", { name: /فرص التطور المهني/ })).toHaveCount(0);
  await page.getByRole("button", { name: "التغطية البحثية", exact: true }).click();
  const coverage = page.locator("#review-coverage");
  await coverage.getByRole("button", { name: /^العمل / }).click();
  await coverage.getByRole("button", { name: /فرص التطور المهني/ }).click();
  await coverage.getByRole("button", { name: "راجع الحقل المفقود", exact: true }).click();
  await expect(coverage.getByText("فرص التعلم والتدريب", { exact: true })).toBeVisible();
  const restore = coverage.getByRole("button", { name: "طبّق على الخطة المحفوظة", exact: true });
  await restore.click();
  await expect(page.getByRole("alert").filter({ hasText: "تعذرت استعادة الحقل" })).toBeVisible();
  await restore.click();
  await expect(page.getByText("الإصدار 2", { exact: true })).toBeVisible();
  await page.reload();
  await expect(research.getByRole("button", { name: /فرص التطور المهني/ })).toHaveCount(0);
  await research.screenshot({ path: info.outputPath("impact-employee-ar.png"), style: ".sticky, .app-header { position: static !important; }" });
  await expect(research.getByRole("button", { name: /قارن الرضا الوظيفي والتوازن/ })).toBeVisible();
  await expect(research.getByRole("button", { name: /إجازات الوالدية/ })).toHaveCount(0);
});

test("research cards distinguish unavailable features and save a reviewed optional follow-up", async ({ page }) => {
  const label = (en: string, ar: string) => ({ en, ar });
  const plan = {
    thread_id: "workspace-research-actions", approval_status: "awaiting_approval", attempt: 1, version: 1,
    plan: { title: "Volunteer workshop", language: "en", version: 1, estimated_question_count: 1, pages: [{
      id: "workshop", title: "Workshop experience", section_brief: { question_count: 1 },
      question_specs: [{ spec_id: "rating", question_type: "scale", intent: "Workshop satisfaction" }],
    }] },
  };
  await page.route("**/api/upsert-survey/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/generation-capabilities")) {
      return route.fulfill({ json: { generation_idempotency: "durable-v1" } });
    }
    if (path.endsWith("/research-potential")) {
      const card = (id: string, title: string, feasibility: string) => ({
        id, title: label(title, "فرصة بحثية"), feasibility,
        benefit: label("Review workshop delivery.", "راجع تنفيذ الورشة."),
        evidence: label("Workshop satisfaction is a planned question.", "رضا المشاركين سؤال مخطط."),
        population: label("Workshop volunteers", "المتطوعون في الورشة"),
        proposed_action: label("Review the rating question.", "راجع سؤال التقييم."),
        field_ids: ["rating"], section_ids: ["workshop"], analysis: "distribution",
        additional_questions: "unknown", missing_prerequisites: [], analyzed_plan_version: plan.version,
      });
      return route.fulfill({ json: {
        status: "ready", analyzed_plan_version: plan.version,
        opportunities: [
          card("ratings", "Inspect the spread of ratings", "supported"),
          card("anchors", "Review how volunteers interpret scale anchors", "confirm"),
          card("training-records", "Link external attendance records", "unsupported"),
          { ...card("anchors-check", "Check the anchor interpretation", "confirm"), analysis: "design_check" },
          { ...card("reuse", "Reuse the rating in the facilitator review", "confirm"), category: "collection_effort" },
        ],
      } });
    }
    if (path.endsWith("/revise-structure")) {
      expect(route.request().postDataJSON()).toMatchObject({
        expected_version: 1, question_counts: { workshop: 1 }, research_followup_field_id: "rating",
      });
      plan.version = plan.plan.version = 2;
      plan.plan.estimated_question_count = plan.plan.pages[0].section_brief.question_count = 2;
      plan.plan.pages[0].question_specs.push({
        spec_id: "rating-reason", question_type: "text_area", intent: "Explain your satisfaction rating.",
      });
    }
    return route.fulfill({ json: plan });
  });

  await createPlan(page, "Volunteer workshop", "Ask volunteers about their satisfaction with the workshop.");
  const research = page.getByRole("region", { name: "Discover Your Research Potential" });
  await expect(research.getByText("Link external attendance records")).toHaveCount(0);
  await expect(research.getByText("Check the anchor interpretation")).toHaveCount(0);
  await expect(research.getByText("Reuse the rating in the facilitator review")).toHaveCount(0);
  await page.getByText("Methodological checks", { exact: true }).click();
  await expect(page.locator("#review-coverage").getByText("Check the anchor interpretation")).toBeVisible();
  await page.getByText("Runtime limitations", { exact: true }).click();
  await expect(page.locator("#review-coverage").getByText("Link external attendance records")).toBeVisible();

  await page.getByText("Time and Fieldwork Impact", { exact: true }).click();
  await page.getByText("Collection and preparation improvements", { exact: true }).click();
  await expect(page.getByText("Reuse the rating in the facilitator review")).toBeVisible();
  const refinements = page.getByRole("region", { name: "Optional plan refinements" });
  const followup = refinements.getByRole("button", { name: /Understand what drove a rating/ });
  await followup.click();
  await refinements.getByRole("button", { name: "Review optional follow-up" }).click();
  await expect(refinements.getByText("What is the main reason for your satisfaction rating in this section?")).toBeVisible();
  await refinements.getByRole("button", { name: "Apply to saved plan" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await expect(followup).toHaveCount(0);
});

test("live approval generates the revised saved plan and opens the Visual Editor", async ({ page }, info) => {
  test.skip(!process.env.PLANNER_WORKSPACE_LIVE, "Requires the local model-backed planner");
  test.setTimeout(420_000);
  const backend = process.env.PLANNER_WORKSPACE_LIVE!;
  const savedThread = process.env.PLANNER_WORKSPACE_SAVED_THREAD;
  if (savedThread) {
    await page.route(url => url.origin === backend && url.pathname === "/api/upsert-survey/survey-plan", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const query = new URL(route.request().url()).search;
      const saved = await page.request.get(`${backend}/api/upsert-survey/survey-plan/${savedThread}${query}`);
      expect(saved.ok(), await saved.text()).toBeTruthy();
      await route.fulfill({ json: await saved.json(), headers: {
        "Access-Control-Allow-Origin": new URL(base).origin,
        "Access-Control-Allow-Credentials": "true",
      } });
    });
  }
  const matches = (suffix: string) => (response: import("@playwright/test").Response) =>
    response.url().startsWith(backend + "/api/upsert-survey/") &&
    new URL(response.url()).pathname.endsWith(suffix) && response.request().method() === "POST";
  const created = page.waitForResponse(matches("/survey-plan"), { timeout: 150_000 });
  const analyzed = page.waitForResponse(matches("/research-potential"), { timeout: 180_000 });
  await createPlan(page, "Research impact live QA " + Date.now(),
    "Ask all customers the same questions in the same order about their overall satisfaction with the service.");
  const creation = await created;
  expect(creation.ok(), (await creation.text()).slice(0, 500)).toBeTruthy();
  const initialBody = await creation.json();
  const initial = initialBody.data ?? initialBody;
  const analysis = await analyzed;
  expect(analysis.ok(), (await analysis.text()).slice(0, 500)).toBeTruthy();
  expect(await analysis.json()).toMatchObject({ status: "ready", analyzed_plan_version: initial.version });
  await page.getByText("Time and Fieldwork Impact", { exact: true }).click();
  const fieldwork = page.getByRole("region", { name: "Plan your fieldwork smarter" });
  const settingsButton = fieldwork.getByRole("button", { name: "Settings" });
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const currentTeam = fieldwork.getByRole("button", { name: "Use my current team" });
  const saveTime = fieldwork.getByRole("button", { name: "Save time", exact: true });
  const durationMetric = fieldwork.getByText("Interview duration", { exact: true }).locator("..");
  const estimatedDays = fieldwork.getByRole("status").locator("strong");
  const initialModel = initial.plan.fieldwork_timing;
  expect(initialModel.plan_version).toBe(initial.version);
  const initialSeconds = initialModel.profiles[0].seconds.interview.high;
  const durationLabel = (seconds: number) => {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return [minutes && `${minutes} ${minutes === 1 ? "minute" : "minutes"}`,
      remainder && `${remainder} ${remainder === 1 ? "second" : "seconds"}`].filter(Boolean).join(" and ");
  };
  await expect(durationMetric).toContainText(durationLabel(initialSeconds));
  await expect(durationMetric).toContainText("Planned collection path");
  const initialInterviews = initialModel.requirements.interviews?.value ?? 1000;
  const initialResearchers = initialModel.requirements.researchers?.value ?? 20;
  const initialHours = initialModel.requirements.daily_hours?.value ?? 6;
  await expect(estimatedDays).toHaveText(String(Math.ceil(initialInterviews * initialSeconds / 3600 / (initialResearchers * initialHours))));
  await settingsButton.click();
  await expect(settings.getByLabel("Interviews", { exact: true })).toHaveValue(String(initialInterviews));
  await expect(settings.getByLabel("Researchers", { exact: true })).toHaveValue(String(initialResearchers));
  await settings.getByLabel("Interviews", { exact: true }).fill("1200");
  await settings.getByLabel("Researchers", { exact: true }).fill("5");
  await settings.getByLabel("Minutes per interview", { exact: true }).fill("12");
  await settings.getByLabel("Daily interviewing hours per researcher", { exact: true }).fill("4");
  await page.keyboard.press("Escape");
  await expect(estimatedDays).toHaveText("12");
  await saveTime.click();
  await fieldwork.getByLabel("Alternative minutes per interview").fill("3");
  const structure = page.getByRole("button", { name: "Survey structure", exact: true });
  if (await structure.isVisible()) await structure.click();
  const count = page.getByRole("spinbutton", { name: /Planned question count/ }).first();
  await count.fill(String(Number(await count.inputValue()) + 1));
  const revisedResponse = page.waitForResponse(matches("/revise-structure"));
  await page.getByRole("button", { name: "Save plan changes" }).click();
  const revision = await revisedResponse;
  expect(revision.ok(), await revision.text()).toBeTruthy();
  const url = backend + "/api/upsert-survey/survey-plan/" + initial.thread_id;
  const savedResponse = await page.request.get(url + new URL(creation.url()).search);
  expect(savedResponse.ok()).toBeTruthy();
  const savedBody = await savedResponse.json();
  const saved = savedBody.data ?? savedBody;
  expect(saved.version).toBe(initial.version + 1);
  expect(saved.plan.estimated_question_count).toBe(initial.plan.estimated_question_count + 1);
  const savedModel = saved.plan.fieldwork_timing;
  expect(savedModel.plan_version).toBe(saved.version);
  const savedSeconds = savedModel.profiles[0]?.seconds.interview.high ?? 3600;
  if (savedModel.complete) expect(savedSeconds).toBeGreaterThan(initialSeconds);
  await expect(page.getByText("Version " + saved.version, { exact: true })).toBeVisible();
  await expect(fieldwork.getByLabel("Alternative minutes per interview")).toHaveValue("3");
  await expect(fieldwork.getByText("The plan or estimate changed. Review your alternative duration.")).toBeVisible();
  await currentTeam.click();
  await expect(estimatedDays).toHaveText("12");
  await settingsButton.click();
  await expect(settings.getByLabel("Interviews", { exact: true })).toHaveValue("1200");
  await expect(settings.getByLabel("Researchers", { exact: true })).toHaveValue("5");
  await expect(settings.getByLabel("Minutes per interview", { exact: true })).toHaveValue("12");
  await expect(settings.getByLabel("Daily interviewing hours per researcher", { exact: true })).toHaveValue("4");
  await settings.getByLabel("Minutes per interview", { exact: true }).fill("");
  await page.keyboard.press("Escape");
  await expect(durationMetric).toContainText(durationLabel(savedSeconds));
  await expect(estimatedDays).toHaveText(String(Math.ceil(1200 * savedSeconds / 3600 / (5 * 4))));
  console.log(JSON.stringify({ initialSeconds, savedSeconds, overridesPreserved: true,
    refreshedWorkingDays: await estimatedDays.textContent() }));
  await fieldwork.screenshot({ path: info.outputPath("live-fieldwork-revised.png"), style: ".sticky, .app-header { position: static !important; }" });
  await page.reload();
  await expect(page.getByText("Version " + saved.version, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Approve & Build Survey/ }).click();
  const approved = page.waitForResponse(matches("/approve"), { timeout: 240_000 });
  await page.getByRole("dialog").getByRole("button", { name: /Approve & Build Survey/ }).click();
  const approval = await approved;
  expect(approval.request().postDataJSON()).toMatchObject({ expected_version: saved.version });
  expect(approval.ok(), (await approval.text()).slice(0, 500)).toBeTruthy();
  await page.waitForURL(/\/builder\//, { timeout: 60_000 });
  const generatedBody = await approval.json();
  const generated = generatedBody.data ?? generatedBody;
  const survey = generated.survey ?? generated.generated_questions?.survey;
  expect(survey).toBeTruthy();
  const controls = survey.pages.flatMap((section: { controls: unknown[] }) => section.controls);
  expect(controls).toHaveLength(saved.plan.estimated_question_count);
  await page.screenshot({ path: info.outputPath("live-visual-editor.png") });
  console.log(JSON.stringify({ thread: initial.thread_id, initialVersion: initial.version,
    approvedVersion: saved.version, plannedQuestions: saved.plan.estimated_question_count, renderedControls: controls.length,
    approvalStatus: approval.status(), editorOpened: true }));
});

test("malformed optional impact data leaves review and approval usable", async ({ page }) => {
  await page.route("**/api/upsert-survey/**", route => route.fulfill({
    json: route.request().url().includes("generation-capabilities") ? { generation_idempotency: "durable-v1" } : {
      thread_id: "workspace-invalid-optional-impact", approval_status: "awaiting_approval", attempt: 1, version: 1,
      plan: {
        title: "Optional impact failure", language: "en",
        pages: [{ id: "feedback", title: "Feedback", section_brief: { question_count: 1 } }],
        indicator_coverage: [{ label: "Feedback", items: [{ id: "optional", label: "Summary", ids: 7, fields: [], status: "missing" }] }],
      },
    },
  }));
  await createPlan(page, "Optional impact failure", "Plan a small survey about general feedback.");
  await expect(page.getByText(/Research opportunities could not be assessed/)).toBeVisible();
  await page.getByRole("button", { name: /Approve & Build Survey/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Approve this plan version?");
});

test("live respondent preview follows an approved numeric-scale visibility rule", async ({ page }) => {
  const backend = process.env.PLANNER_WORKSPACE_LIVE;
  const thread = process.env.PLANNER_WORKSPACE_SCALE_THREAD;
  test.skip(!backend || !thread, "Requires the live numeric-scale replay survey");
  const response = await page.request.get(`${backend}/api/upsert-survey/survey-plan/${thread}/survey`);
  expect(response.ok()).toBeTruthy();
  const { survey } = await response.json();
  const show = survey.rules.find((rule: any) => rule.if.then[0]?.type === "show_question" &&
    rule.if.when.some((condition: any) => condition.operator === "in" &&
      JSON.stringify(condition.rightOperand.value) === "[1,2,3]"));
  expect(show).toBeTruthy();
  const trigger = show.if.when[0].leftOperand.value;
  const target = show.if.then[0].target.ids[0];
  const targetPage = survey.pages.find((section: any) => section.controls.some((c: any) => c.id === target));
  const controls = survey.pages.flatMap((section: any) => section.controls);
  const score = controls.find((control: any) => control.id === trigger || control.spec_id === trigger);
  const followup = controls.find((control: any) => control.id === target);

  const localSurveyId = 900001;
  await page.addInitScript(({ surveyId, threadId }) => {
    localStorage.setItem(`survey_${surveyId}_thread_id`, threadId);
  }, { surveyId: localSurveyId, threadId: thread! });
  await page.goto(new URL(`builder/${localSurveyId}`, base).toString());
  await page.getByRole("button", { name: "Respondent preview", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const scoreInput = dialog.getByRole("spinbutton", { name: score.label.en, exact: true });
  const section = dialog.getByRole("button", { name: targetPage.title.en, exact: true });
  const question = dialog.getByLabel(followup.label.en, { exact: true });
  await expect(question).toHaveCount(0);
  await scoreInput.fill("2");
  await section.click();
  await expect(question).toBeVisible();
  const triggerPage = survey.pages.find((item: any) => item.controls.some((c: any) => c.id === score.id));
  await dialog.getByRole("button", { name: triggerPage.title.en, exact: true }).click();
  await scoreInput.fill("5");
  if (await section.isVisible()) await section.click();
  await expect(question).toHaveCount(0);
});

test("live Planner QA Lab checks a brief and runs its verified checklist", async ({ page }, info) => {
  test.skip(!process.env.PLANNER_QA_LAB_LIVE, "Requires a local model-backed Planner QA Lab");
  test.setTimeout(300_000);
  await page.goto(process.env.PLANNER_QA_LAB_LIVE!);
  await expect(page.getByRole("heading", { name: "Planner QA Lab", exact: true })).toBeVisible();
  await page.getByLabel("Survey title").fill("Research impact QA Lab smoke");
  await page.locator(".qa-grid select").first().selectOption("en");
  await page.locator(".qa-grid textarea").fill(
    "Create a customer survey. Ask customers to rate overall satisfaction and describe what could improve.",
  );
  const checkResult = page.waitForResponse(response => response.url().endsWith("/planner-qa-lab/check"), { timeout: 120_000 });
  await page.getByRole("button", { name: "Run Checker Only" }).click();
  const checked = await checkResult;
  expect(checked.ok(), await checked.text()).toBeTruthy();
  const body = await checked.json();
  expect(body.requirements.length).toBeGreaterThanOrEqual(2);
  await expect(page.getByText("Checklist is current for these inputs.")).toBeVisible();
  const planned = page.waitForResponse(response => response.url().endsWith("/survey-plan") && response.request().method() === "POST", { timeout: 150_000 });
  await page.getByRole("button", { name: "Run Planner With This Checklist" }).click();
  const response = await planned;
  expect(response.ok(), (await response.text()).slice(0, 500)).toBeTruthy();
  const payload = await response.json();
  expect((payload.data ?? payload).thread_id).toBeTruthy();
  await expect(page.locator(".qa-error")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Requirement links reported by the planner" })).toBeVisible();
  await expect(page.locator(".qa-plan-page p").first()).toBeVisible();
  await expect(page.locator(".qa-plan-page").first()).not.toContainText("[object Object]");
  await page.screenshot({ path: info.outputPath("live-planner-qa-lab.png"), fullPage: true });
  console.log(JSON.stringify({ model: body.model, requirements: body.requirements.length,
    findings: body.findings.length, planStatus: response.status() }));
});
