import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { sendTelegramUpdate, sentTo, uniqueTelegramId } from './helpers/telegram';
import { chooseImpact } from './helpers/tickets';

// CR-12 разбора Crisp (решение 0526): "Продолжить в Telegram" на странице обращения. Свой клиент теста: привязка
// Telegram общего клиента мешала бы проверкам уведомлений.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'кабинет клиента проверяется на телефоне и ноутбуке');
});

async function ownTicket(page: Page): Promise<number> {
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(`Не проводится накладная ${Date.now()}`);
  await chooseImpact(page);
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%'`);
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  return Number(/SUP-(\d+)/.exec(page.url())?.[1]);
}

test('кнопка ведёт в бот с кодом и номером, бот привязывает и продолжает обращение', async ({ page }) => {
  await signInAsCustom(page, { sub: uniqueSub(), name: 'Продолжение', company_id: '501', company_name: 'ACME Trade' });
  const number = await ownTicket(page);
  const section = page.locator('[data-continue]');
  await expect(section.getByRole('heading', { name: 'Удобнее в мессенджере?' })).toBeVisible();
  const href = await section.getByRole('link', { name: 'Продолжить в Telegram' }).getAttribute('href');
  expect(href).toBe(`/ru/tickets/SUP-${number}/continue?via=telegram`);
  const { violations } = await new AxeBuilder({ page }).include('[data-continue]').analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);

  const response = await page.request.get(href ?? '', { maxRedirects: 0 });
  expect(response.status()).toBe(303);
  const target = new URL(response.headers().location ?? '');
  expect(target.origin).toBe('https://t.me');
  const start = target.searchParams.get('start') ?? '';
  expect(start).toMatch(new RegExp(`^[A-Za-z0-9_-]{43}t${number}$`));

  const telegramId = uniqueTelegramId();
  await sendTelegramUpdate({ from: telegramId, text: `/start ${start}` });
  await expect
    .poll(async () => (await sentTo(telegramId)).some((m) => m.text.includes(`SUP-${number}`) && m.text.includes('продолжается здесь')), { timeout: 20_000 })
    .toBe(true);
  // Привязан: следующая ссылка уже без кода.
  const again = await page.request.get(href ?? '', { maxRedirects: 0 });
  expect(new URL(again.headers().location ?? '').searchParams.get('start')).toBe(`t${number}`);
});
