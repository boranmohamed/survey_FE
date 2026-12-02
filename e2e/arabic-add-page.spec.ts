import { test, expect } from "@playwright/test";
import { attachCollectors } from "./helpers/network";
import { createQaSurveyPlan, rejectPlanWithFeedback } from "./helpers/survey-flow";

test.describe("Scenario F — Arabic reject plan and add page", () => {
  test("Arabic add-page feedback increases page count by one and persists", async ({ page }) => {
    const collectors = attachCollectors(page);

    const ctx = await createQaSurveyPlan(page, {
      name: `Arabic Add Page QA ${Date.now()}`,
      language: "Arabic",
      typeLabel: /General/i,
    });
    const initialPages = ctx.pageCount;
    expect(initialPages).toBeGreaterThanOrEqual(2);

    const pageIdsBefore = (ctx.planJson?.plan?.pages || []).map((p: any) => p.id);

    const { response, json } = await rejectPlanWithFeedback(
      page,
      "أضف صفحة إضافية عن تجربة التوصيل والشحن",
    );
    expect(response.ok(), `reject HTTP ${response.status()}`).toBeTruthy();

    const plan = json?.plan || json?.data?.plan || json;
    const pagesAfter = plan?.pages || [];
    expect(pagesAfter.length).toBe(initialPages + 1);
    expect(Number(plan?.attempt ?? json?.attempt)).toBe(ctx.attempt + 1);
    expect(plan?.approval_status || json?.approval_status).toMatch(/awaiting_approval/i);

    const pageIdsAfter = pagesAfter.map((p: any) => p.id);
    for (const id of pageIdsBefore) {
      expect(pageIdsAfter).toContain(id);
    }
    // Order of existing pages preserved as prefix
    expect(pageIdsAfter.slice(0, pageIdsBefore.length)).toEqual(pageIdsBefore);

    const newPage = pagesAfter.find((p: any) => !pageIdsBefore.includes(p.id));
    expect(newPage).toBeTruthy();
    const titleAr = String(newPage?.title?.ar || newPage?.title || "");
    const focus = String(newPage?.section_brief?.summary?.ar || newPage?.page_focus || "");
    expect(`${titleAr} ${focus}`).toMatch(/تجربة التوصيل والشحن/);

    await page.reload();
    // After reload we may need to re-open config with thread — blueprint should still show after generate path;
    // soft check: Reject/Approve still available if SPA state restored from localStorage/session.
    // Stronger API check:
    const threadId = ctx.threadId;
    const reloaded = await page.request.get(
      `${process.env.E2E_BACKEND_ORIGIN || "http://localhost:8001"}/api/upsert-survey/survey-plan/${threadId}`,
    );
    expect(reloaded.ok()).toBeTruthy();
    const reloadedJson = await reloaded.json();
    const reloadedPages = reloadedJson?.plan?.pages || reloadedJson?.data?.plan?.pages || [];
    expect(reloadedPages.length).toBe(initialPages + 1);

    // Mixed Arabic feedback
    // Re-open UI reject if blueprint visible; otherwise use API-backed UI path via regenerate screen
    if (await page.getByRole("button", { name: /Reject Plan/i }).isVisible().catch(() => false)) {
      const mixed = await rejectPlanWithFeedback(
        page,
        "أضف صفحة عن تجربة التوصيل والشحن، وعدّل عنوان الصفحة الأولى إلى معلومات العميل",
      );
      expect(mixed.response.ok()).toBeTruthy();
      const mixedPlan = mixed.json?.plan || mixed.json?.data?.plan || mixed.json;
      expect((mixedPlan?.pages || []).length).toBe(initialPages + 2);
      const firstTitle = String(mixedPlan.pages?.[0]?.title?.ar || mixedPlan.pages?.[0]?.title || "");
      expect(firstTitle).toMatch(/معلومات العميل/);
    }

    collectors.assertClean({ allowStatus: [400] });
    collectors.dispose();
  });
});
