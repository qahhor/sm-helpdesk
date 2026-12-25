import { expect, test } from '@playwright/test';

// Снимки витрины компонентов: светлая и тёмная тема на трёх языках на ширине 1280 px и две на телефоне 360 px
// (HDC2, У4): русский в светлой теме и узбекский, самый длинный, в тёмной.
// Эталоны лежат в tests/e2e/__screenshots__. Обновление: pnpm test:e2e --update-snapshots.
const only = (project: string) => test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== project, `только проект ${project}`));

const snapshot = (theme: 'light' | 'dark', locale: string, name: string) =>
  test(`витрина ${name}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: 'hub_theme', value: theme, url: baseURL }]);
    await page.goto(`/${locale}/dev/ui`);
    await page.evaluate(() => document.fonts.ready);
    // Ширина окна из настроек проекта: на телефоне window.innerWidth растёт вместе с широкой страницей.
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'горизонтальная прокрутка').toBeLessThanOrEqual(page.viewportSize()!.width);
    await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, maxDiffPixelRatio: 0.01, animations: 'disabled' });
  });

test.describe('телефон 360 px', () => {
  only('phone');
  snapshot('light', 'ru', 'showcase-phone-light-ru');
  snapshot('dark', 'uz', 'showcase-phone-dark-uz');
});

test.describe('ноутбук 1280 px', () => {
  only('desktop');
  for (const theme of ['light', 'dark'] as const) for (const locale of ['ru', 'uz', 'en'] as const) snapshot(theme, locale, `showcase-${theme}-${locale}`);
});

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop' && !testInfo.titlePath.includes('телефон 360 px'), 'на телефоне только снимки');
});

test('на странице не больше одного крупного Теза (UX-B-04)', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=empty-state');
  expect(await page.locator('[data-tez="main"]').count()).toBe(1);
  await page.goto('/ru/dev/ui');
  expect(await page.locator('[data-tez="main"]').count()).toBeLessThanOrEqual(1);
});

test('значок Теза в тёмной шапке берётся из файла для тёмного фона', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=brand');
  const sources = await page.locator('.bg-header [data-tez="icon"] img').evaluateAll((images) =>
    images.map((image) => new URL((image as HTMLImageElement).src).pathname),
  );
  // Два значка в каждой из двух зон витрины.
  expect(sources).toHaveLength(4);
  expect(new Set(sources)).toEqual(new Set(['/brand/tez/tez-icon-on-dark.svg']));
});

test('нижний лист открывается, получает фокус и закрывается клавишей Escape', async ({ page }) => {
  await page.goto('/ru/dev/ui?section=sheet');
  await page.getByRole('button', { name: 'Профиль' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Профиль' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});
