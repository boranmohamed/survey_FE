import { test, expect, type Page } from '@playwright/test';
import { APP_BASE, API_BASE } from './helpers/env';

test.use({
  launchOptions: { executablePath: process.env.E2E_CHROME_EXECUTABLE },
  trace: 'on',
  video: 'off',
  actionTimeout: 180_000,
});
test.setTimeout(600_000);

async function option(page: Page, index: number, value: string) {
  await page.getByRole('combobox').nth(index).click();
  await page.getByRole('option', { name: value, exact: true }).click();
}

async function create(page: Page, staged: boolean, language = 'English') {
  await page.goto(`${APP_BASE}/`);
  await page.getByRole('link', { name: /Create new survey/i }).click();
  await page.getByLabel(/Survey Name/i).fill(`Milestone A ${staged ? 'staged' : 'legacy'} ${Date.now()}`);
  await option(page, 0, 'Population');
  if (language !== 'English') await option(page, 1, language);
  await page.getByRole('button', { name: /Save & Continue/i }).click();
  await page.locator('textarea').first().fill(
    'Small Ajman census design. Exactly two separate sections: Building (building type and number of floors) and Dwelling (occupancy and monthly rent in AED). Structure first; keep module reviews independent.',
  );
  await expect(page.getByRole('switch', { name: 'Review by section', exact: true })).toBeVisible();
  if (staged) await page.getByRole('switch', { name: 'Review by section', exact: true }).click();
  const pending = page.waitForResponse(
    r => r.request().method() === 'POST' && /\/survey-plan\?/.test(r.url()),
    { timeout: 180_000 },
  );
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(200);
  const body = response.request().postDataJSON();
  if (staged) {
    expect(body.review_stages).toBe(true);
    expect(body.number_of_pages).toBeUndefined();
    expect(body.number_of_questions).toBeUndefined();
  } else expect(body).not.toHaveProperty('review_stages');
  const result = await response.json();
  await test.info().attach('create-request-response', { body: JSON.stringify({ request: body, response: result }), contentType: 'application/json' });
  return result;
}

test('real staged handoff, module isolation, stale approval and persisted recovery', async ({ page, context }) => {
  const created = await create(page, true);
  const tid = created.thread_id;
  const base = `${API_BASE}/survey-plan/${tid}`;
  const srvId = Number(process.env.E2E_SRV_ID || 900001);
  const userId = Number(process.env.E2E_USER_ID || 900001);
  const ids = { srv_id: srvId, user_id: userId };
  const params = `?srv_id=${srvId}&user_id=${userId}`;
  expect(created.plan.pages.map((p: any) => p.entity_level).sort()).toEqual(['building', 'dwelling']);
  const blocked = await page.request.post(base + '/generate-questions' + params, { data: { ...ids, module_id: 'building', generation_scope: 'module' } });
  expect(blocked.status()).toBe(409);
  expect((await blocked.json()).detail.code).toBe('STRUCTURE_APPROVAL_REQUIRED');
  const approval = page.waitForResponse(r => r.url().includes(`/${tid}/approve`) && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Approve structure', exact: true }).click();
  expect((await approval).request().postDataJSON().approve_stage).toBe('structure');
  await page.waitForURL(/\/builder\//);
  const generation = page.waitForResponse(r => r.url().includes(`/${tid}/generate-questions`), { timeout: 180_000 });
  await page.getByRole('button', { name: 'Generate questions', exact: true }).click();
  const generated = await generation;
  expect(generated.status(), await generated.text()).toBe(200);
  expect(generated.request().postDataJSON()).toMatchObject({ module_id: 'building', generation_scope: 'module' });
  expect((await generated.json()).rendered_pages.every((p: any) => p.entity_level === 'building')).toBe(true);
  await page.reload();
  await expect(page.getByRole('tab')).toHaveCount(2);
  const dwellingTab = page.getByRole('tab').filter({ hasText: /Dwelling/i });
  await dwellingTab.click();
  await expect(page.getByRole('tabpanel')).toContainText('0 questions on this page');
  await page.getByRole('tab').filter({ hasText: /Building/i }).click();
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByRole('button', { name: 'Approve section', exact: true })).toBeEnabled();
  const moduleApproval = page.waitForResponse(r => r.url().includes(`/${tid}/approve`) && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Approve section', exact: true }).click();
  expect((await moduleApproval).status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Approve section', exact: true })).toBeDisabled();
  const before = (await (await page.request.get(base + params)).json()).plan;
  const fp = before.module_approvals.building.content_fingerprint;
  const duplicate = await page.request.post(base + '/approve', { data: { ...ids, approve_stage: 'module', module_id: 'building', expected_content_fingerprint: fp } });
  expect(duplicate.status()).toBe(200);
  expect((await duplicate.json()).plan.module_approvals.building).toEqual(before.module_approvals.building);
  await page.getByPlaceholder(/update instructions/i).fill('Change only the Building number of floors question wording to "How many floors above ground does this building have?". Preserve its ID, type, options and all Dwelling content.');
  const edit = page.waitForResponse(
    r => r.url().includes(`/${tid}/update`) && r.request().method() === 'POST',
    { timeout: 180_000 },
  );
  await page.getByRole('button', { name: /^Submit edit$/i }).click();
  const edited = await edit;
  expect(edited.status(), await edited.text()).toBe(200);
  await expect(page.getByRole('tabpanel')).toContainText('above ground');
  await expect(page.getByRole('tabpanel')).toContainText('Needs review');
  const after = (await (await page.request.get(base + params)).json()).plan;
  expect(after.module_approvals.dwelling).toEqual(before.module_approvals.dwelling);
  const stale = other.waitForResponse(r => r.url().includes(`/${tid}/approve`) && r.request().method() === 'POST');
  await other.getByRole('button', { name: 'Approve section', exact: true }).click();
  expect((await stale).status()).toBe(409);
  await expect(other.getByText('Section changed', { exact: true })).toBeVisible();
  await expect(other.getByRole('tabpanel')).toContainText('above ground');
  await other.getByRole('button', { name: 'Approve section', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Approve section', exact: true })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole('tabpanel')).toContainText('above ground');
  await expect(page.getByRole('tabpanel')).toContainText('Approved');
  await test.info().attach('repro', { body: JSON.stringify({ tid, builder: page.url() }), contentType: 'application/json' });
});

test('regular Arabic create omits staged review and approval still generates', async ({ page }) => {
  await create(page, false, 'Arabic');
  await page.getByRole('button', { name: /Approve & Build Survey/i }).click();
  await page.waitForURL(/\/builder\//);
  await expect(page.getByRole('tabpanel')).toContainText(/[\u0600-\u06ff]/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('button', { name: 'Generate questions', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tabpanel')).toContainText(/[\u0600-\u06ff]/);
});
