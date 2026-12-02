import { test, expect } from "@playwright/test";

for (const fast of [false, true]) {
  test(`static deployment saves drafts and targets Python ${fast ? "fast" : "planner"} API`, async ({ page }) => {
    const surveyRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/surveys")) surveyRequests.push(request.url());
    });
    await page.route("**/survey_builder/devapi/**", async (route) => {
      const capability = route.request().url().includes("generation-capabilities");
      await route.fulfill({ status: capability ? 200 : 503, contentType: "application/json",
        body: JSON.stringify(capability ? { generation_idempotency: "durable-v1" } : { detail: { message: "Test backend unavailable" } }) });
    });
    await page.goto("/survey_builder/?srv_id=123&user_id=456");
    await page.getByRole("link", { name: /Create New Survey/i }).click();
    await page.getByLabel(/^Survey Name$/).fill("Static deployment draft");
    await page.getByRole("combobox", { name: /Survey Type/i }).click();
    await page.getByRole("option", { name: /^General$/ }).click();
    await page.getByRole("button", { name: /Save & Continue/ }).click();
    await expect(page.locator("textarea").first()).toBeVisible();
    const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("survey_builder_drafts_v1")!)[0]);
    expect(draft.name).toBe("Static deployment draft");
    await page.locator("textarea").first().fill("Create a short customer satisfaction survey with a comments question.");
    if (fast) await page.getByRole("switch", { name: "Planner mode" }).click();
    const pending = page.waitForRequest((request) => request.method() === "POST" &&
      request.url().includes("/api/upsert-survey/survey-plan"));
    await page.getByRole("button", { name: /^Generate$/ }).click();
    const request = await pending;
    const url = new URL(request.url());
    expect(url.pathname).toBe(`/survey_builder/devapi/api/upsert-survey/survey-plan${fast ? "/fast" : ""}`);
    expect(request.postDataJSON()).toMatchObject({ srv_id: 123, user_id: 456,
      title: "Static deployment draft", selected_model: "gpt-oss:20b" });
    if (fast) {
      expect(request.postDataJSON()).toMatchObject({
        number_of_questions: expect.any(Number), number_of_pages: expect.any(Number),
      });
    } else {
      expect(request.postDataJSON()).not.toHaveProperty("number_of_questions");
      expect(request.postDataJSON()).not.toHaveProperty("number_of_pages");
    }
    expect(request.postDataJSON()).not.toHaveProperty("numQuestions");
    expect(request.headers()["idempotency-key"]).toBeTruthy();
    await expect(page.getByText("Test backend unavailable", { exact: false }).first()).toBeVisible();
    expect(surveyRequests).toEqual([]);
    // Simulate a previously generated draft to exercise editor reload without Express.
    await page.evaluate(() => {
      const drafts = JSON.parse(localStorage.getItem("survey_builder_drafts_v1")!);
      drafts[0].structure = { sections: [{ title: "Feedback", questions: [
        { text: "How satisfied are you?", type: "text" },
      ] }] };
      localStorage.setItem("survey_builder_drafts_v1", JSON.stringify(drafts));
    });
    await page.goto(`/survey_builder/builder/${draft.id}`);
    await expect(page.getByText("How satisfied are you?", { exact: true }).first()).toBeVisible();
    expect(surveyRequests).toEqual([]);
  });
}

test("Qwen3:32B is selectable and sent with the survey plan request", async ({ page }) => {
  await page.route("**/survey_builder/devapi/**", async (route) => {
    const capability = route.request().url().includes("generation-capabilities");
    await route.fulfill({
      status: capability ? 200 : 503,
      contentType: "application/json",
      body: JSON.stringify(capability
        ? { generation_idempotency: "durable-v1" }
        : { detail: { message: "Test backend unavailable" } }),
    });
  });

  await page.goto("/survey_builder/?srv_id=123&user_id=456");
  await page.getByRole("link", { name: /Create New Survey/i }).click();
  await page.getByLabel(/^Survey Name$/).fill("Qwen model selection draft");
  await page.getByRole("combobox", { name: /Survey Type/i }).click();
  await page.getByRole("option", { name: /^General$/ }).click();

  // Model selection is on the first configuration step, before Save & Continue.
  const modelSelect = page.getByRole("combobox").nth(2);
  await modelSelect.scrollIntoViewIfNeeded();
  await modelSelect.click();
  await page.getByRole("option", { name: "qwen3:32b", exact: true }).click();
  await page.getByRole("button", { name: /Save & Continue/ }).click();

  await page.locator("textarea").first().fill("Create a short satisfaction survey with one comment question.");

  const pendingRequest = page.waitForRequest((request) =>
    request.method() === "POST" && request.url().includes("/api/upsert-survey/survey-plan"),
  );
  await page.getByRole("button", { name: /^Generate$/ }).click();
  const request = await pendingRequest;

  expect(request.postDataJSON().selected_model).toBe("qwen3:32b");
  await expect(page.getByText("Test backend unavailable", { exact: false }).first()).toBeVisible();
});
