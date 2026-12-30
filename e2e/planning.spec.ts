import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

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
/** A distance no other test uses. The server remembers answers, and those come too fast to see progress. */
const own = (km: number, info: TestInfo) =>
  (km + (info.project.name === 'phone' ? 0.5 : 0) + info.repeatEachIndex / 10).toFixed(1);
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

test('goes from a request to loops, their details and how they were planned', async ({ page }, info) => {
  await page.goto('/');
  await ask(page, `${own(30, info)} km from Testford on quiet roads`);
  await expect(working(page)).toBeVisible();
  await expect(
    page.getByRole('heading', { name: `${own(30, info)} km from Testford on quiet roads` }),
  ).toBeVisible();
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

/** The first loop's distance, as written. */
const distanceOf = (page: Page) =>
  page
    .getByRole('row', { name: /Loop A/ })
    .getByRole('cell')
    .first()
    .innerText();

test('changes a ride by chatting, shows what changed, and downloads it', async ({ page }, info) => {
  await page.goto('/');
  await ask(page, `${own(32, info)} km from Testford on quiet roads`);
  const changed = page.getByRole('region', { name: 'What changed' });
  await expect(page.getByRole('heading', { name: `${own(32, info)} km from Testford on quiet roads` })).toBeVisible({ timeout: 15_000 }); // prettier-ignore
  const first = await distanceOf(page);

  // In their own words.
  const box = page.getByLabel('Change loop A in your own words');
  await box.fill('make it shorter');
  await box.press('Enter');
  await expect(page.getByRole('region', { name: 'Changing your ride' })).toBeVisible();
  await expect(changed).toContainText(`was ${first}`, { timeout: 15_000 });
  const second = await distanceOf(page);
  expect(parseFloat(second)).toBeLessThan(parseFloat(first) * 0.95);

  // With a button: a real place, and where its text comes from.
  await page.getByRole('button', { name: 'Add a castle' }).click();
  await expect(changed).toContainText('Now stops at Testford Castle', { timeout: 15_000 });
  const source = page.getByRole('link', { name: /Wikipedia on Testford Castle/ });
  await expect(source).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Testford_Castle');
  await expect(page.getByRole('list', { name: 'Changes so far' }).getByRole('listitem')).toHaveText(['make it shorter', 'Add a castle']); // prettier-ignore

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download GPX' }).click()]); // prettier-ignore
  expect(file.suggestedFilename()).toMatch(/^lanewise-testford-\d+km\.gpx$/);
  const gpx = await readFile(await file.path(), 'utf8');
  expect(gpx).toContain('<gpx version="1.1"');
  expect(gpx).toContain('<name>Testford Castle</name>');
  expect(gpx.match(/<trkpt /g)!.length).toBeGreaterThan(50);

  // Undo goes back one change at a time.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => distanceOf(page)).toBe(second);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => distanceOf(page)).toBe(first);
  await expect(changed).toBeHidden();
});

test('keeps off a road that was picked from the list', async ({ page }, info) => {
  await page.goto('/');
  await ask(page, `${own(34, info)} km from Testford on quiet roads`);
  const avoid = page.getByRole('button', { name: 'Avoid A1', exact: true }).first();
  await avoid.click({ timeout: 15_000 });
  await expect(page.getByText(/^Keeps off A1, which you had for \d/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Avoid A1', exact: true })).toHaveCount(0);
});

test('keeps the ride when a change makes no sense', async ({ page }) => {
  await page.goto('/');
  // On a phone the change box waits until there are results in view to change.
  await page.getByRole('button', { name: 'Bath', exact: true }).click();
  const box = page.getByLabel('Change loop A in your own words');
  await box.fill('what is the capital of France');
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'That didn’t say what to change' })).toBeVisible();
  await expect(loops(page)).toHaveCount(3);
});

test('offers changes on a slow phone, where the browser reports several scrolls at once', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Real = window.IntersectionObserver;
    window.IntersectionObserver = class extends Real {
      constructor(done: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const late: IntersectionObserverEntry[] = [];
        let timer: ReturnType<typeof setTimeout> | undefined;
        super((entries, self) => {
          late.push(...entries);
          clearTimeout(timer);
          timer = setTimeout(() => done(late.splice(0), self), 1_500);
        }, options);
      }
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Utrecht', exact: true }).click();
  await expect(page.getByLabel('Change loop A in your own words')).toBeVisible({ timeout: 10_000 });
});

test('keeps the change box steady on a phone while the request is typed or scrolled', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'phone', 'Only a phone hides the change box');
  // An iPhone in Safari. Here the results start close to where the change box comes in.
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/');
  await expect(loops(page).first()).toBeAttached();
  /** How often the change box came or went since the last time this was asked. */
  const flips = await page.evaluateHandle(() => {
    let count = 0;
    const bar = document.querySelector('form[aria-label^="Change loop"]')!.parentElement!;
    new MutationObserver((all) => (count += all.length)).observe(bar, { attributeFilter: ['data-early'] });
    return () => count - (count = 0);
  });
  const settle = async () => {
    await still(page);
    await page.waitForTimeout(500);
    return flips.evaluate((f) => f());
  };

  // Wherever the results stop, the box comes in once at most.
  for (let y = 0; y < 200; y += 40) {
    await page.getByRole('main').evaluate((main, top) => {
      main.querySelector('h1')!.closest('header')!.parentElement!.scrollTop = top;
    }, y);
    expect(await settle(), `scrolled by ${y}`).toBeLessThanOrEqual(1);
  }

  await page.getByLabel('Describe your ride').tap();
  expect(await settle()).toBeLessThanOrEqual(2);
  await page.keyboard.type('50 km from Bath, flat and quiet, with a stop for coffee halfway around');
  expect(await settle()).toBeLessThanOrEqual(1);
});

test('saves a ride in the browser, and renames, opens and deletes it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeDisabled();
  await page.reload();
  await page.getByRole('button', { name: 'Saved (1)' }).click();
  await expect(page.getByRole('heading', { name: 'Saved rides' })).toBeFocused();
  await page.getByRole('button', { name: 'Rename Bath loop, 43 km' }).click();
  await page.getByLabel('New name').fill('Sunday lanes');
  await page.getByLabel('New name').press('Enter');
  await page.getByRole('button', { name: /^Sunday lanes/ }).click();
  await expect(page.getByRole('heading', { name: 'Sunday lanes' })).toBeVisible();
  await expect(loops(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Saved (1)' }).click();
  await page.getByRole('button', { name: 'Delete Sunday lanes' }).click();
  await expect(page.getByText('Deleted “Sunday lanes”.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Sunday lanes/ })).toBeVisible();
});

test('keeps the ride when the page is reloaded', async ({ page }, info) => {
  await page.goto('/');
  const request = `${own(38, info)} km from Testford on quiet roads`;
  await ask(page, request);
  await expect(page.getByRole('heading', { name: request })).toBeVisible({ timeout: 15_000 });
  await loops(page).nth(1).check({ force: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: request })).toBeVisible();
  await expect(loops(page).nth(1)).toBeChecked();
  // An example is a fresh start, and isn't remembered.
  await page.getByRole('button', { name: 'Utrecht' }).click();
  await expect(page.getByRole('heading', { name: /^Example: 2 easy hours/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Example: 40 km/ })).toBeVisible();
});

test('fits every window, with the main button and the map’s buttons in reach', async ({ page }) => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [667, 375],
    [844, 390],
    [820, 1180],
    [1024, 768],
    [1920, 1080],
  ] as const) {
    // prettier-ignore
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeInViewport({ ratio: 1 });
    const size = `${width} × ${height}`;
    expect(await page.evaluate(() => document.documentElement.scrollWidth), size).toBe(width);
    // The panel scrolls by itself, so what sticks out of it doesn't widen the page.
    const sticksOut = () => page.getByRole('table').evaluate((table) => table.scrollWidth - table.parentElement!.clientWidth); // prettier-ignore
    expect(await sticksOut(), size).toBeLessThanOrEqual(0);
    await page.getByText('mi', { exact: true }).click();
    expect(await sticksOut(), `${size}, in miles`).toBeLessThanOrEqual(0);
    // Nothing lies over the button that starts it all, once it is scrolled to.
    await page.getByRole('button', { name: 'Plan my ride' }).click({ trial: true });
    if (height > 560) await expect(page.getByRole('button', { name: 'Plan my ride' }), size).toBeInViewport({ ratio: 1 }); // prettier-ignore
  }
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

test('meets WCAG AA after a change and in the saved rides', async ({ page }, info) => {
  await page.goto('/');
  const check = () =>
    new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  await ask(page, `${own(36, info)} km from Testford on quiet roads`);
  await page.getByRole('button', { name: 'Shorter', exact: true }).click({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible({ timeout: 15_000 });
  await still(page);
  expect((await check()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Saved (1)' }).click();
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
  await ask(page, `${own(45, info)} km from Testford`);
  await expect(working(page)).toBeInViewport();
  // And so must the comparison.
  await expect(page.getByRole('row', { name: /Loop B/ })).toBeInViewport({ timeout: 15_000 });
});

test('leads back from a wrong address, and may only load its own files and the map', async ({ page }) => {
  const blocked: string[] = [];
  page.on('console', (m) => {
    if (/content security policy/i.test(m.text())) blocked.push(m.text());
  });
  const answer = await page.goto('/no-such-page');
  expect(answer?.status()).toBe(404);
  expect(answer?.headers()['content-security-policy']).toContain("default-src 'self'");
  await page.getByRole('link', { name: 'Plan a ride' }).click();
  await expect(loops(page)).toHaveCount(3);
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
  expect(blocked).toEqual([]);
});
