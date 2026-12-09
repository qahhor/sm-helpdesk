import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Просьба клиента закрыть обращение и срез нарушений сроков (аудит удобства 06.12.2026, К2 и С11; план UX4, решение
// 0317). Клиент Алишер (ACME Trade) из своей сессии, сотрудник первой линии и администратор из своих.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');
const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
const resetLimits = () =>
  dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%' or code like 'ticket-reply:user:%' or code like 'ticket-action:user:%'`);

/** Обращение, как его создаёт клиент на портале. Возвращает номер. */
async function clientTicket(browser: Browser, description: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(description);
  await chooseImpact(page);
  await resetLimits();
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

test('клиент просит закрыть с причиной, сотрудник видит пометку и закрывает, клиент видит "Закрыто"', async ({ page, browser }) => {
  const stamp = Date.now();
  const number = await clientTicket(browser, `Вопрос снят ${stamp}`);
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const portal = await client.newPage();
  await portal.goto(`/ru/tickets/SUP-${number}`);
  await resetLimits();
  await portal.getByRole('main').getByRole('button', { name: 'Вопрос больше не актуален' }).click();
  const dialog = portal.getByRole('dialog');
  await dialog.getByLabel('Что изменилось (необязательно)').fill(`Разобрались сами ${stamp}`);
  await dialog.getByRole('button', { name: 'Попросить закрыть' }).click();
  await expect(portal.getByRole('main').getByRole('status').filter({ hasText: 'Вы попросили закрыть обращение' })).toBeVisible();
  await expect(portal.getByRole('main').getByRole('button', { name: 'Вопрос больше не актуален' })).toHaveCount(0);
  await expect(portal.getByRole('main')).toContainText(`Разобрались сами ${stamp}`);
  expect(await serious(portal)).toEqual([]);

  // Сотрудник: пометка в очереди и на странице, закрытие одной кнопкой.
  await page.goto(`/ru/agent/queues?queue=all&q=SUP-${number}`);
  await expect(main(page).locator(`[data-number="${number}"] [data-close-requested]`)).toBeVisible();
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  // Страница ожила (клавиши подключены): нажатие идёт через приложение, а не обычной отправкой формы.
  await expect(page.locator('html')).toHaveAttribute('data-hotkeys', 'ready');
  const banner = main(page).locator('[data-close-request]');
  await expect(banner).toContainText('Клиент просит закрыть обращение');
  await banner.getByRole('button', { name: 'Закрыть по просьбе клиента' }).click();
  // Три перехода статуса и уведомление в одной транзакции: под нагрузкой ответ дольше обычного.
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение закрыто по просьбе клиента' })).toBeVisible({ timeout: 15_000 });
  const [row] = await dbRows<{ status: string; resolution_type: string }>(`select status, resolution_type from hdt_tickets where number = $1`, [number]);
  expect(row).toEqual({ status: 'closed', resolution_type: 'withdrawn' });

  // Клиент видит "Закрыто", оценку у него не просят.
  await portal.reload();
  await expect(portal.getByRole('main')).toContainText('Закрыто');
  await expect(portal.getByRole('main').getByText('Оцените решение')).toHaveCount(0);
  await client.close();
});

test.describe('срез нарушений', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('на подразделе "Линии" таблицы сроков по линиям и исполнителям, число нарушений ведёт в очередь', async ({ page }) => {
    await page.goto('/ru/agent/metrics/lines?period=90');
    const lines = main(page).getByRole('region', { name: 'Сроки по линиям' });
    const people = main(page).getByRole('region', { name: 'Сроки по исполнителям' });
    // Набор браузерных тестов копит обращения: таблицы есть, если в периоде есть обращения с исходом по сроку.
    if (await main(page).getByText('За этот период обращений нет').count()) test.skip(true, 'в базе нет обращений за 90 дней');
    await expect(lines.getByRole('columnheader', { name: 'Линия' })).toBeVisible();
    await expect(people.getByRole('columnheader', { name: 'Исполнитель' })).toBeVisible();
    const link = people.locator('a[data-breached-link]').first();
    if (await link.count()) {
      await link.click();
      await expect(page).toHaveURL(/\/ru\/agent\/queues\?queue=breached&assignee=/);
    }
    await page.goto('/ru/agent/metrics/lines?period=90');
    expect(await serious(page)).toEqual([]);
  });
});
