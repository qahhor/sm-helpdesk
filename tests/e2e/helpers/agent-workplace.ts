import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page } from '@playwright/test';
import { CLIENT_STATE } from './client';
import { dbRows } from './db';
import { chooseImpact } from './tickets';

// Общие помощники тестов рабочего места агента (agent-queues, agent-ticket, agent-handover, agent-keyboard): разнесены
// из agent.spec.ts (разбор модуля hdt, план MR1, пункт Г).

/** Создание обращения клиентом под нагрузкой нескольких потоков. */
const CREATE_TIMEOUT = 20_000;

export const resetLimits = () =>
  dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%' or code like 'ticket-reply:user:%' or code like 'ticket-action:user:%'`);

/** Обращение, как его создаёт клиент на портале. Возвращает номер. */
export async function clientTicket(browser: Browser, description: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(description);
  await chooseImpact(page);
  // Тесты рабочего места идут в нескольких потоках и создают обращения одного клиента (предел 10 в час): отказ по
  // пределу повторяется после сброса, медленное создание под нагрузкой ждётся дольше обычных 5 с (план MR1, пункт Г).
  for (let attempt = 1; ; attempt++) {
    await resetLimits();
    await page.getByRole('button', { name: 'Отправить обращение' }).click();
    const created = page.waitForURL(/\/ru\/tickets\/SUP-\d+/, { timeout: CREATE_TIMEOUT }).then(() => 'created' as const);
    const limited = page.getByText(/Слишком/).first().waitFor({ timeout: CREATE_TIMEOUT }).then(() => 'limited' as const);
    const outcome = await Promise.race([created, limited]).catch(() => 'timeout' as const);
    void created.catch(() => undefined);
    void limited.catch(() => undefined);
    if (outcome === 'created') break;
    if (outcome === 'limited' && attempt < 3) continue;
    throw new Error(`обращение клиента не создано (${outcome}): ${(await page.getByRole('alert').allTextContents()).join(' | ')}`);
  }
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

export const main = (page: Page) => page.getByRole('main');
/** Меню шапки обращения ("Статус", "Ещё", "Решено"; решение 0300): раскрыть и вернуть его панель. */
export const headerMenu = async (page: Page, name: 'status' | 'more' | 'resolve') => {
  const menu = main(page).locator(`[data-menu="${name}"]`);
  await menu.locator('summary').click();
  return menu;
};

export const keysReady = (page: Page) => expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
/** Нет прокрутки вбок: содержимое помещается в окно (UX-C-12 для рабочего места). */
export const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
export const seriousViolations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
