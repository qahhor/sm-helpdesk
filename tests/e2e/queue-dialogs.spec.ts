import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { storageStateOf } from './helpers/staff';
import { CLIENT_STATE } from './helpers/client';
import { chooseImpact } from './helpers/tickets';
import { waitTicketJobs } from './helpers/ticket-page';

test.use({ storageState: storageStateOf('l1') });

test('диалоги сохраняют очередь, срок и черновик, на телефоне можно вернуться в тот же список', async ({ page, browser, context, baseURL }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    // Проект desktop намеренно запрещает service worker в playwright.config.ts.
    if (message.type() === 'warning' && message.text() === 'Service Worker registration blocked by Playwright') return;
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  const stamp = `Склад ${String(Date.now()).slice(-5)}`;
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const create = async (title: string, description: string) => {
    const portal = await client.newPage();
    await portal.goto('/ru/tickets/new');
    await expect(portal.locator('form[data-ready]').first()).toBeAttached();
    await portal.getByLabel('Что случилось?').fill(`${stamp}. ${description}`);
    await portal.locator('#field-title').fill(`${stamp}. ${title}`);
    await chooseImpact(portal);
    await portal.getByRole('button', { name: 'Отправить обращение' }).click();
    await expect(portal).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
    const number = Number(/SUP-(\d+)/.exec(portal.url())?.[1]);
    await portal.close();
    return number;
  };
  const first = await create('Не проходит отгрузка', 'После подтверждения отгрузки накладная остаётся в черновиках. Как её провести?');
  const second = await create('Расхождение остатков', 'В отчёте за смену остаток отличается от фактического. Подскажите, что проверить.');
  await client.close();
  // Оба новых дела могут ещё обновить список при окончании разбора и сбить фокус до Enter.
  await Promise.all([waitTicketJobs(first), waitTicketJobs(second)]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&q=${encodeURIComponent(stamp)}`);
  const main = page.getByRole('main');
  const table = main.locator('[data-queue-table]');
  const row = table.locator(`tr[data-number="${first}"]`);
  await expect(row).toBeVisible();
  await expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
  const top = await row.evaluate((el) => el.getBoundingClientRect().top);
  await row.locator('[data-row-meta]').click();
  await expect(main.locator('[data-preview-pane]')).toBeVisible();
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/preview.png` });
  expect(Math.abs((await row.evaluate((el) => el.getBoundingClientRect().top)) - top)).toBeLessThan(3);
  expect(await row.locator('[data-sla]').evaluate((el) => el.getBoundingClientRect().right <= el.closest('[role="region"]')!.getBoundingClientRect().right)).toBe(true);
  await main.getByRole('link', { name: 'Диалоги', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/queues') && url.searchParams.get('view') === 'dialogs' && !url.searchParams.has('open'));
  const list = main.locator('[data-dialog-list]');
  const item = (n: number) => list.locator(`[data-dialog-number="${n}"]`);
  await expect(list.getByRole('link')).toHaveCount(2);
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/list.png` });
  await expect(table).toHaveCount(0);
  await item(first).press('Enter');
  await expect(page).toHaveURL((url) => url.pathname.endsWith('/tickets/SUP-' + first) && url.searchParams.get('view') === 'dialogs');
  await expect(item(first)).toHaveAttribute('aria-current', 'page');
  await expect(item(first).locator('[data-sla]')).toBeVisible();
  await expect(page).toHaveTitle(new RegExp('SUP-' + first));
  await list.getByRole('link').first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('link').last()).toBeFocused();
  await expect(item(first)).toHaveAttribute('aria-current', 'page');
  const answer = main.locator('form[data-ready] #composer-body');
  await answer.fill('Проверяю отгрузку на складе.');
  await expect(main.locator('[data-draft="saved"]')).toBeVisible();
  await item(second).click();
  await expect(item(second)).toHaveAttribute('aria-current', 'page');
  await expect(answer).toHaveValue('');
  // Сразу после ввода, до секундного таймера автосохранения.
  await answer.fill('Проверяю остатки.');
  await item(first).click();
  await expect(answer).toHaveValue('Проверяю отгрузку на складе.');
  await item(second).click();
  await expect(answer).toHaveValue('Проверяю остатки.');
  await item(first).click();
  await expect(answer).toHaveValue('Проверяю отгрузку на складе.');
  await expect(page).toHaveURL((url) => url.searchParams.get('q') === stamp && url.searchParams.get('queue') === 'all');
  await main.getByRole('button', { name: 'Открытые и черновики' }).click();
  const work = page.getByRole('dialog', { name: 'Открытые и черновики' });
  await expect(work.locator('[data-open-ticket="' + second + '"]')).toBeVisible();
  await work.getByRole('button', { name: 'Мои черновики' }).click();
  await expect(work.getByText('SUP-' + first, { exact: true })).toBeVisible();
  await expect(work.getByText('SUP-' + second, { exact: true })).toBeVisible();
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/zc2-work.png` });
  await page.keyboard.press('Escape');
  await expect(answer).toHaveValue('Проверяю отгрузку на складе.');
  const violations = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  for (const width of [1440, 1280, 1100, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(main.locator('h1')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width < 1024) await expect(list).toBeHidden();
    else await expect(list).toBeVisible();
    if (process.env.HUB_UX_SHOTS) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/dialogs-${width}.png` });
    }
  }
  await main.getByRole('link', { name: 'К списку диалогов', exact: true }).click();
  await expect(item(first)).toBeVisible();
  await main.getByRole('link', { name: 'Таблица', exact: true }).click();
  await expect(main.locator(`[data-queue-cards] [data-card="${first}"]`)).toBeVisible();
  await expect(page).toHaveURL((url) => !url.searchParams.has('view') && url.searchParams.get('q') === stamp);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(row).toBeVisible();
  await context.addCookies([{ name: 'hub_theme', value: 'dark', url: baseURL }]);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
  await row.locator('[data-row-meta]').click();
  await main.getByRole('link', { name: 'Открыть в диалогах' }).click();
  await expect(item(first)).toHaveAttribute('aria-current', 'page');
  await expect(answer).toHaveValue('Проверяю отгрузку на складе.');
  if (process.env.HUB_UX_SHOTS) await page.screenshot({ path: `${process.env.HUB_UX_SHOTS}/dialogs-dark.png` });
  violations.push(...(await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'));
  await expect(page.locator('nextjs-portal')).toHaveCount(0);
  expect.soft(errors).toEqual([]);
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
});
