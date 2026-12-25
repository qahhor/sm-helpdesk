import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Эталонные экраны образцов "Панель отбора" и "Форма настроек" (план HDC2, У5): телефон и ноутбук.
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(!['phone', 'desktop'].includes(testInfo.project.name), 'ширины 360 и 1280');
  await signInStaff(page, staffAccount('admin'));
});

const main = (page: Page) => page.getByRole('main');
// Ширина окна из настроек проекта: на телефоне window.innerWidth растёт вместе с широкой страницей.
const noSideScroll = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('панель отбора: запрос и вид живут в адресе, вид не теряет запрос, сброс возвращает весь список', async ({ page }, testInfo) => {
  const mark = `HDC2-${testInfo.project.name}`;
  const names = [`${mark} первый`, `${mark} второй`];
  const remove = () => dbRows('delete from hdw_webhook_endpoints where name = any($1)', [names]);
  await remove();
  await dbRows(
    `insert into hdw_webhook_endpoints (name, url, events, is_enabled)
     select n, 'https://example.com/' || i, '{}', i = 1 from unnest($1::text[]) with ordinality as x(n, i)`,
    [names],
  );
  try {
    await page.goto('/ru/agent/settings/webhooks');
    const search = main(page).getByRole('search').getByRole('searchbox');
    await search.fill(mark);
    await expect(page).toHaveURL(/find=HDC2/);
    await expect(main(page).locator('[data-webhook]')).toHaveCount(2);
    await expect(search).toBeFocused();
    await main(page).locator('[data-view="disabled"]').click();
    await expect(page).toHaveURL(/view=disabled/);
    await expect(page).toHaveURL(/find=HDC2/);
    await expect(main(page).locator('[data-webhook]')).toHaveCount(1);
    await expect(main(page).locator('[data-view="disabled"]')).toHaveAttribute('aria-current', 'page');
    await page.reload();
    await expect(search).toHaveValue(mark);
    await noSideScroll(page);
    expect(await seriousAxe(page)).toEqual([]);
    await main(page).getByRole('search').getByRole('link', { name: 'Сбросить' }).click();
    await expect(page).toHaveURL(/\/webhooks$/);
    await expect(search).toHaveValue('');
  } finally {
    await remove();
  }
});

test('форма настроек: отказ пишется у поля, фокус на нём, введённое остаётся', async ({ page }) => {
  await page.goto('/ru/agent/settings/channels?tab=recording');
  const form = main(page).locator('[data-recording-settings]');
  const transcription = form.getByLabel('Машинная расшифровка по кнопке');
  test.skip(await transcription.isChecked(), 'расшифровка на этом стенде уже включена');
  await transcription.check();
  await form.getByLabel('Срок хранения, дней').fill('45');
  await expect(form.getByText('Есть несохранённые изменения')).toBeVisible();
  await form.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const reason = form.getByLabel('Основание');
  await expect(reason).toHaveAttribute('aria-invalid', 'true');
  await expect(reason).toBeFocused();
  await expect(reason).toHaveAccessibleDescription(/Укажите основание/);
  await expect(transcription).toBeChecked();
  await expect(form.getByLabel('Срок хранения, дней')).toHaveValue('45');
  await noSideScroll(page);
  expect(await seriousAxe(page)).toEqual([]);
});
