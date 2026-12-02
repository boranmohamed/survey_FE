import { expect, test, type Page, type Route } from "@playwright/test";

import { APP_BASE } from "./helpers/env";

const fingerprint = "a".repeat(64);
const recommendationId = "11111111-1111-4111-8111-111111111111";
const requiredQuestionMemoryId = "22222222-2222-4222-8222-222222222222";

const decisionPayload = {
  memory_decision_required: true,
  status: "memory_decision_required",
  memory: {
    prompt_fingerprint: fingerprint,
    suggestions: [
      {
        kind: "preference",
        category: "tone",
        value: "formal",
        scope_type: "global",
        scope_label: null,
      },
    ],
    recommendations: [
      {
        memory_id: recommendationId,
        kind: "preference",
        category: "rating_scale",
        value: "5_point",
        scope_type: "global",
        scope_label: null,
        enabled: true,
        provenance: "user_confirmed",
        created_at: "2026-08-31T00:00:00Z",
        updated_at: "2026-08-31T00:00:00Z",
      },
    ],
    persisted: false,
    applied: false,
    preflight_ms: 12,
  },
};

const planPayload = {
  thread_id: "memory-e2e-thread",
  approval_status: "pending",
  plan: {
    title: "Memory browser QA",
    language: "en",
    attempt: 1,
    version: 1,
    pages: [
      {
        page_id: "page-1",
        title: "Experience",
        section_brief: {
          purpose: "Measure the customer experience.",
          question_count: 2,
        },
      },
    ],
  },
};

const requiredQuestionDecisionPayload = {
  memory_decision_required: true,
  status: "memory_decision_required",
  memory: {
    prompt_fingerprint: fingerprint,
    suggestions: [],
    recommendations: [
      {
        memory_id: requiredQuestionMemoryId,
        kind: "constraint",
        category: "must_include_questions",
        value: [
          {
            intent: "whether the respondent has visited Petra",
            answer_format: "yes_no",
            response_required: false,
          },
        ],
        scope_type: "scoped",
        scope_label: "Surveys about Jordan",
        enabled: true,
        provenance: "user_confirmed",
        created_at: "2026-09-01T00:00:00Z",
        updated_at: "2026-09-01T00:00:00Z",
      },
    ],
    persisted: false,
    applied: false,
    preflight_ms: 12,
  },
};

const conflictingToneDecisionPayload = {
  memory_decision_required: true,
  status: "memory_decision_required",
  memory: {
    prompt_fingerprint: fingerprint,
    suggestions: [],
    recommendations: [
      {
        memory_id: "33333333-3333-4333-8333-333333333333",
        kind: "preference",
        category: "tone",
        value: "formal",
        scope_type: "global",
        scope_label: null,
        enabled: true,
        provenance: "user_confirmed",
        created_at: "2026-09-01T00:00:00Z",
        updated_at: "2026-09-01T00:00:00Z",
      },
      {
        memory_id: "44444444-4444-4444-8444-444444444444",
        kind: "preference",
        category: "tone",
        value: "conversational",
        scope_type: "scoped",
        scope_label: "Satisfaction surveys",
        enabled: true,
        provenance: "user_confirmed",
        created_at: "2026-09-01T00:00:00Z",
        updated_at: "2026-09-01T00:00:00Z",
      },
    ],
    persisted: false,
    applied: false,
    preflight_ms: 12,
  },
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function enterAiStep(page: Page, prompt: string) {
  await page.goto(`${APP_BASE}/config?srv_id=90001&user_id=7`);
  await page.getByLabel(/Survey Name/i).fill("Memory browser QA");

  await page.getByRole("combobox").nth(0).click();
  await page.getByRole("option", { name: /^General$/i }).click();
  await page.getByRole("button", { name: /Save\s*&\s*Continue/i }).click();

  const promptBox = page.getByPlaceholder(/Create a customer satisfaction survey/i);
  await promptBox.fill(prompt);
  return promptBox;
}

test.describe("Generate-owned Survey Memory decision", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/*generation-capabilities*", async (route) => {
      await fulfillJson(route, {
        generation_idempotency: "durable-v1",
        same_key_retry: true,
        application_deadline_seconds: 180,
      });
    });
    await page.route("**/api/surveys", async (route) => {
      if (route.request().method() === "POST") {
        await fulfillJson(route, {
          id: 701,
          name: "Memory browser QA",
          type: "general",
          language: "English",
          collectionMode: "web",
        }, 201);
        return;
      }
      await route.continue();
    });
    await page.route("**/api/surveys/701", async (route) => {
      await fulfillJson(route, { id: 701, structure: null });
    });
  });

  test("keeps choices unchecked and submits one exact continuation on a rapid double click", async ({ page }) => {
    const createBodies: any[] = [];
    const idempotencyKeys: string[] = [];
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      createBodies.push(body);
      idempotencyKeys.push(route.request().headers()["idempotency-key"] || "");
      await fulfillJson(route, body.memory_decision ? { thread_id: planPayload.thread_id } : decisionPayload);
    });
    await page.route("**/api/upsert-survey/survey-plan/memory-e2e-thread*", async (route) => {
      await fulfillJson(route, planPayload);
    });

    await enterAiStep(page, "Create a concise customer experience survey.");
    await page.getByRole("button", { name: /^Generate$/i }).click();
    await expect.poll(() => createBodies.length, { timeout: 10_000 }).toBe(1);

    const dialog = page.getByTestId("memory-decision-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Before we generate" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Remember" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Use now" })).toBeVisible();

    const remember = dialog.getByRole("checkbox", { name: /Remember .*Formal tone/i });
    const useSaved = dialog.getByRole("checkbox", { name: /Use .*5-point rating scale/i });
    await expect(remember).not.toBeChecked();
    await expect(useSaved).not.toBeChecked();
    await remember.click();
    await useSaved.click();

    await dialog.getByRole("button", { name: /^Continue$/i }).dblclick();
    await expect.poll(() => createBodies.length).toBe(2);
    expect(createBodies[1].memory_decision).toBeDefined();
    await expect(dialog).toBeHidden();

    expect(createBodies).toHaveLength(2);
    expect(idempotencyKeys[0]).toMatch(/^[0-9a-f-]{36}$/i);
    expect(idempotencyKeys[1]).toBe(idempotencyKeys[0]);
    expect(createBodies[0]).toMatchObject({ memory_preflight: true });
    expect(createBodies[0].memory_decision).toBeUndefined();
    expect(createBodies[1]).toMatchObject({
      memory_preflight: true,
      selected_memory_ids: [recommendationId],
      memory_decision: {
        prompt_fingerprint: fingerprint,
        confirmed_suggestions: [decisionPayload.memory.suggestions[0]],
      },
    });
  });

  test("shows and explicitly applies a scoped required Yes/No question", async ({ page }) => {
    const createBodies: any[] = [];
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      createBodies.push(body);
      await fulfillJson(route, body.memory_decision
        ? { thread_id: planPayload.thread_id }
        : requiredQuestionDecisionPayload);
    });
    await page.route("**/api/upsert-survey/survey-plan/memory-e2e-thread*", async (route) => {
      await fulfillJson(route, planPayload);
    });

    await enterAiStep(page, "Create a school survey in Jordan.");
    await page.getByRole("button", { name: /^Generate$/i }).click();

    const dialog = page.getByTestId("memory-decision-dialog");
    const useRequiredQuestion = dialog.getByRole("checkbox", {
      name: /Use Surveys about Jordan: Ask whether the respondent has visited Petra \(Yes\/No\)/i,
    });
    await expect(useRequiredQuestion).toBeVisible();
    await expect(useRequiredQuestion).not.toBeChecked();
    await useRequiredQuestion.click();
    await dialog.getByRole("button", { name: /^Use & continue$/i }).click();

    await expect.poll(() => createBodies.length).toBe(2);
    expect(createBodies[1]).toMatchObject({
      selected_memory_ids: [requiredQuestionMemoryId],
      memory_decision: {
        prompt_fingerprint: fingerprint,
        confirmed_suggestions: [],
      },
    });
  });

  test("prevents selecting two different values from the same Memory category", async ({ page }) => {
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await fulfillJson(route, conflictingToneDecisionPayload);
    });

    await enterAiStep(page, "Create a satisfaction survey.");
    await page.getByRole("button", { name: /^Generate$/i }).click();

    const dialog = page.getByTestId("memory-decision-dialog");
    const formal = dialog.getByRole("checkbox", { name: /Use .*Formal tone/i });
    const conversational = dialog.getByRole("checkbox", { name: /Use .*Friendly tone/i });
    await formal.click();
    await conversational.click();

    await expect(formal).toBeChecked();
    await expect(conversational).not.toBeChecked();
    await expect(dialog.getByTestId("memory-selection-conflict")).toHaveText(
      "Choose one tone preference for this survey.",
    );
  });

  test("invalidates an open decision when the prompt changes", async ({ page }) => {
    let preflightRequests = 0;
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      preflightRequests += 1;
      await fulfillJson(route, decisionPayload);
    });

    const promptBox = await enterAiStep(page, "Create an employee experience survey.");
    await page.getByRole("button", { name: /^Generate$/i }).click();
    await expect(page.getByTestId("memory-decision-dialog")).toBeVisible();

    await promptBox.fill("Create an employee experience survey with quarterly trends.");
    await expect(page.getByTestId("memory-decision-dialog")).toBeHidden();
    expect(preflightRequests).toBe(1);
  });

  test("Skip continues without saving or applying Memory", async ({ page }) => {
    const createBodies: any[] = [];
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      createBodies.push(body);
      await fulfillJson(route, body.memory_decision ? { thread_id: planPayload.thread_id } : decisionPayload);
    });
    await page.route("**/api/upsert-survey/survey-plan/memory-e2e-thread*", async (route) => {
      await fulfillJson(route, planPayload);
    });

    await enterAiStep(page, "Create a survey without using optional Memory.");
    await page.getByRole("button", { name: /^Generate$/i }).click();
    const dialog = page.getByTestId("memory-decision-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /^Skip$/i }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => createBodies.length).toBe(2);

    expect(createBodies[1].selected_memory_ids).toBeUndefined();
    expect(createBodies[1].memory_decision).toEqual({
      prompt_fingerprint: fingerprint,
      confirmed_suggestions: [],
    });
  });

  test("fits a narrow viewport and keyboard dismissal continues nothing", async ({ page }) => {
    const createBodies: any[] = [];
    await page.setViewportSize({ width: 360, height: 740 });
    await page.route("**/api/upsert-survey/survey-plan*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      createBodies.push(route.request().postDataJSON());
      await fulfillJson(route, decisionPayload);
    });

    await enterAiStep(page, "Create a narrow-screen customer survey.");
    const generate = page.getByRole("button", { name: /^Generate$/i });
    await generate.click();

    const dialog = page.getByTestId("memory-decision-dialog");
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360);
    await expect(dialog.getByRole("checkbox").first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("checkbox").nth(1)).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0].memory_decision).toBeUndefined();
  });
});
