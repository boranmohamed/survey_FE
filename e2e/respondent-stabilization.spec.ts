import { expect, test } from "@playwright/test";

test.use({ channel: "msedge" });

test("SB-006 SB-007 SB-009 SB-010 SB-011 respondent preview preserves valid data", async ({ page }) => {
  const origin = process.env.E2E_FRONTEND_ORIGIN || "http://localhost:5000";
  await page.route("**/api/**", response => response.fulfill({ json: {} }));
  await page.goto(origin);
  const main = await (await page.request.get(origin + "/survey_builder/src/main.tsx")).text();
  const previewPath = "/survey_builder/src/components/RespondentPreview.tsx";
  const source = await (await page.request.get(origin + previewPath)).text();
  const react = source.match(/from "([^"]*\/react\.js[^"]*)"/)![1];
  const reactDom = main.match(/from "([^"]*\/react-dom_client\.js[^"]*)"/)![1];
  await page.evaluate(async ({ react, reactDom, previewPath }) => {
    const { default: React } = await import(react);
    const { default: ReactDOM } = await import(reactDom);
    const { RespondentPreview } = await import(previewPath);
    const mount = document.createElement("div");
    mount.id = "stabilization-preview";
    document.body.append(mount);
    const label = (en: string, ar = en) => ({ en, ar });
    const options = (...labels: string[]) => labels.map((en, i) => ({ id: String(i + 1), label: label(en) }));
    const control = (id: string, title: string, type: string, props = {}, validations = {}, constraints = {}) =>
      ({ id, label: label(title), type, settings: { props, validations }, constraints });
    const legacyRule = {
      if: { logicalOperator: "AND", when: [{
        leftOperand: { type: "question", value: "census-38" }, operator: "not_equal_to",
        rightOperand: { type: "constant", value: "Regular rent" },
      }], then: [{ type: "hide_question", target: { ids: ["census-39"] } }] },
    };
    const survey = {
      id: "stabilization-test", language: "both", title: label("Census regression", "اختبار التعداد"),
      pages: [
        { id: "building", title: label("Building"), controls: [
          { ...control("census-14", "Building type", "radio", { options: options("Palace", "Multi‑story building") }),
            source_reference: { rows: [14] } },
          control("census-22", "Number of levels", "number"),
        ] },
        { id: "dwelling", entity_level: "dwelling", title: label("Dwelling"), controls: [
          { ...control("census-36", "Occupancy", "radio", { options: options("At least one household resides here", "Vacant (form completed)") }),
            source_reference: { rows: [36] } },
          control("census-38", "Tenure", "radio", { options: options("Regular rent", "Owned") }),
          control("census-39", "Rent", "number", {}, { min: 1, max: 300 }),
        ] },
        { id: "person", entity_level: "person", title: label("Person"), controls: [
          control("census-64", "Age", "number"),
          control("census-74", "Enrollment", "radio", { options: options("Enrolled", "Never enrolled") }, {}, { minimum_age: 3 }),
          control("date", "Birth date", "date", {}, { required: true }),
          control("list", "Select several", "checkbox_list", { options: options("One", "Two") }),
          control("comments", "Comments", "text_area"),
        ] },
      ], rules: [legacyRule],
    };
    ReactDOM.createRoot(mount).render(React.createElement(RespondentPreview, { survey }));
  }, { react, reactDom, previewPath });

  await page.locator("#stabilization-preview").getByRole("button").click();
  const dialog = page.getByRole("dialog");
  const choose = (question: string, value: string) =>
    dialog.getByRole("group", { name: question, exact: true }).locator(`input[value="${value}"]`).check();
  await dialog.getByRole("button", { name: "English" }).click();
  await choose("Building type", "1");
  await expect(dialog.getByLabel("Number of levels")).toHaveCount(0);
  await choose("Building type", "2");
  await expect(dialog.getByLabel("Number of levels")).toBeVisible();
  await dialog.getByRole("button", { name: "Dwelling" }).click();
  await choose("Occupancy", "1");
  await choose("Tenure", "1");
  const rent = dialog.getByRole("spinbutton", { name: "Rent", exact: true });
  await expect(rent).toBeVisible();
  await rent.fill("301");
  await dialog.getByRole("button", { name: "Save preview draft" }).click();
  expect(await rent.evaluate(input => (input as HTMLInputElement).validity.rangeOverflow)).toBe(true);
  await expect(dialog.getByRole("alert")).toContainText("Rent");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await rent.fill("100");
  await choose("Tenure", "2");
  await expect(rent).toHaveCount(0);
  await choose("Tenure", "1");
  await expect(rent).toHaveValue("");

  await dialog.getByRole("button", { name: "Person" }).click();
  const enrollment = dialog.getByRole("group", { name: "Enrollment", exact: true });
  await expect(enrollment).toBeVisible();
  await dialog.getByLabel("Age").fill("0");
  await expect(enrollment).toHaveCount(0);
  await expect(dialog.getByLabel("Birth date")).toHaveAttribute("type", "date");
  await expect(dialog.getByLabel("Birth date")).toHaveAttribute("required", "");
  await expect(dialog.getByLabel("Comments")).toHaveJSProperty("tagName", "TEXTAREA");
  await dialog.getByRole("checkbox", { name: "One" }).check();
  await dialog.getByRole("checkbox", { name: "Two" }).check();
  await expect(dialog.getByRole("checkbox", { name: "One" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "Two" })).toBeChecked();

  await dialog.getByRole("button", { name: "Dwelling" }).click();
  await choose("Occupancy", "2");
  await expect(dialog.getByRole("button", { name: "Person" })).toHaveCount(0);
});
