import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Each test is a different visitor, so they don't use up each other's limits. */
let visitors = 0;
test.beforeEach(async ({ page }, info) => {
  await page.setExtraHTTPHeaders({ 'x-real-ip': `10.${info.workerIndex % 250}.${info.retry}.${++visitors}` });
  // The map itself comes from outside, so it is replaced by a plain background.
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({
      json: {
        version: 8,
        sources: {},
        layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eee' } }],
      },
    }),
  );
});

const ask = async (page: Page, request: string) => {
  await page.getByLabel('Describe your ride').fill(request);
  await page.getByRole('button', { name: 'Plan my ride' }).click();
};
/** The step in progress, in the server's words. */
const working = (page: Page) =>
  page.getByText(/^(Looking at the roads nearby|Comparing loops: \d of up to 6 tried)…/);
/** Waits for the phone's sheet to stop moving. */
const still = (page: Page) => page.waitForFunction(() => document.getAnimations().length === 0);
const loops = (page: Page) => page.getByRole('radio', { name: /^Loop [ABC]/ });

test('a first visit shows an example without planning anything', async ({ page }) => {
  let planned = 0;
  page.on('request', (r) => (planned += r.url().includes('/api/plan') ? 1 : 0));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Example: 40 km of quiet lanes from Bath' })).toBeVisible();
  await expect(loops(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Boulder' }).click();
  await expect(page.getByText('Nothing matched everything you asked for.')).toBeVisible();
  await expect(page.getByLabel('Describe your ride')).toHaveValue(/Boulder/);
  expect(planned).toBe(0);
});

test('goes from a request to loops, their details and how they were planned', async ({ page }) => {
  await page.goto('/');
  await ask(page, '30 km from Testford on quiet roads');
  await expect(working(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: '30 km from Testford on quiet roads' })).toBeVisible();
  await expect(loops(page).nth(1)).toBeAttached();
  await expect(loops(page).first()).toBeChecked();

  // Arrow keys move between loops, as in any set of radio buttons.
  await loops(page).first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('heading', { name: 'Loop B' })).toBeVisible();

  // And along the climb profile.
  const slider = page.getByRole('slider', { name: 'Move along loop B' });
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', /km .*high/);

  await page.getByText('How this was planned').click();
  await expect(page.getByLabel('The ride plan as data')).toContainText('"name": "Testford"');
  await expect(page.getByText('Testford, Testshire, UK, at 52.2000, -1.5000.')).toBeVisible();
});

test('switches to miles, and follows the rider’s speed', async ({ page }) => {
  await page.goto('/');
  const first = page.getByRole('row', { name: /Loop A/ });
  await expect(first).toContainText('42.9 km');
  await expect(first).toContainText('2 h 41 min');
  await page.getByRole('button', { name: 'Faster' }).click();
  await expect(first).toContainText('2 h 31 min');
  await page.getByText('mi', { exact: true }).click();
  await expect(first).toContainText('26.7 mi');
});

test('asks which place was meant', async ({ page }) => {
  await page.goto('/');
  await ask(page, '20 km from Twinton');
  await expect(page.getByRole('heading', { name: 'Which Twinton?' })).toBeFocused();
  await page.getByRole('button', { name: 'Twinton, OH, USA' }).click();
  await expect(page.getByRole('heading', { name: '20 km from Twinton' })).toBeVisible();
  await expect(loops(page).first()).toBeAttached();
});

test('says when a limit is reached, and keeps the examples working', async ({ page }) => {
  await page.goto('/');
  const poem = page.getByRole('heading', { name: 'That doesn’t sound like a bike ride' });
  for (let i = 0; i < 5; i++) {
    await ask(page, 'Write me a poem');
    await expect(poem).toBeVisible();
    await page.getByRole('button', { name: 'Close this message' }).click();
    await expect(poem).toBeHidden();
  }
  await ask(page, '30 km from Testford');
  await expect(page.getByRole('heading', { name: 'That was a lot of requests at once' })).toBeVisible();
  await expect(page.getByText(/You can plan another ride in \d+ seconds/)).toBeVisible();
  await page.getByRole('button', { name: 'Utrecht' }).click();
  await expect(page.getByRole('heading', { name: /^Example: 2 easy hours from Utrecht/ })).toBeVisible();
});

test('meets WCAG AA in its main states', async ({ page }) => {
  await page.goto('/');
  await page.getByText('How this was planned').click();
  const check = () =>
    new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect((await check()).violations).toEqual([]);
  await ask(page, 'Write me a poem');
  await expect(page.getByRole('heading', { name: 'That doesn’t sound like a bike ride' })).toBeVisible();
  await still(page);
  expect((await check()).violations).toEqual([]);
  await ask(page, '20 km from Twinton');
  await expect(page.getByRole('heading', { name: 'Which Twinton?' })).toBeVisible();
  await still(page);
  expect((await check()).violations).toEqual([]);
});

test('fits a phone, with a sheet that opens and closes', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const panel = page.getByRole('region', { name: 'Plan a ride' });
  const height = async () => (await panel.boundingBox())!.height / page.viewportSize()!.height;
  await expect.poll(height).toBeCloseTo(0.56, 1);
  await page.getByRole('button', { name: 'Show more of the details' }).click();
  await expect.poll(height).toBeCloseTo(0.94, 1);
  await page.getByRole('button', { name: 'Show more of the map' }).click();
  await expect.poll(height).toBeLessThan(0.25);

  // Progress must be on screen, not below the edge of the sheet.
  // A distance nothing else uses, because the server remembers answers.
  await ask(page, `${45 + info.repeatEachIndex} km from Testford`);
  await expect(working(page)).toBeInViewport();
  // And so must the comparison.
  await expect(page.getByRole('row', { name: /Loop B/ })).toBeInViewport({ timeout: 15_000 });
});
