import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Сверка кода с холстом 14.12 (план U2, шаг U2-13; решение 0389, пункты 24-28): колонка "Сведения" у обращения
// клиента, счётчики блока "Клиент" у сотрудника, подсказка Теза о сроках и подвал с клавишами под очередью.

const seriousAxe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id);
};
const mark = () => `Сверка ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.describe('обращение клиента', () => {
  test.use({ storageState: CLIENT_STATE });

  test('"Сведения" справа на компьютере и под формой ответа на телефоне', async ({ page, browser }, info) => {
    test.skip(info.project.name === 'narrow', 'компьютер и телефон');
    const number = await createClientTicket(browser);
    await page.goto(`/ru/tickets/SUP-${number}`);
    const facts = page.getByTestId('ticket-facts');
    await expect(facts.getByRole('heading', { name: 'Сведения' })).toBeVisible();
    // Номер стоит в шапке страницы, в колонке он не повторяется.
    await expect(facts).not.toContainText(`SUP-${number}`);
    await expect(facts).toContainText('Создано');
    await expect(facts).toContainText('Кто видит');
    // "Следить" автору не нужно (он и так получает уведомления): у своего обращения в колонке только "Сделать личным".
    await expect(facts.getByRole('button', { name: 'Сделать личным' })).toBeVisible();
    // Под перепиской этих кнопок больше нет, "Вопрос больше не актуален" остался там.
    await expect(page.getByRole('button', { name: 'Сделать личным' })).toHaveCount(1);
    const [aside, reply] = await Promise.all([facts.boundingBox(), page.getByLabel('Ответ').boundingBox()]);
    if (info.project.name === 'desktop') {
      // Колонка справа от переписки, на одной высоте со шкалой хода.
      expect(aside?.x ?? 0).toBeGreaterThan((reply?.x ?? 0) + (reply?.width ?? 0));
      expect(Math.round(aside?.width ?? 0)).toBe(320);
    } else {
      expect(aside?.y ?? 0).toBeGreaterThan(reply?.y ?? 0);
    }
    // Страница не шире экрана.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await seriousAxe(page)).toEqual([]);

    // "Сделать личным" из колонки работает как раньше.
    await facts.getByRole('button', { name: 'Сделать личным' }).click();
    await expect(facts.getByRole('button', { name: 'Показать коллегам' })).toBeVisible();
    await expect(facts).toContainText('Только я');
  });
});

test.describe('рабочее место', () => {
  test.use({ storageState: storageStateOf('admin') });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'страница обращения и очередь на компьютере');
  });

  test('блок "Клиент": открытые и за 30 дней', async ({ page, browser }) => {
    const number = await createClientTicket(browser);
    await page.goto(`/ru/agent/tickets/${number}`);
    const pulse = page.getByTestId('ticket-client-pulse');
    await expect(pulse.locator('[data-pulse="open"]')).toContainText('Открытых');
    await expect(pulse.locator('[data-pulse="recent"]')).toContainText('За 30 дней');
    const [{ open }] = await dbRows<{ open: number }>(
      `select count(*)::int as open from hdt_tickets t where t.org_id = (select org_id from hdt_tickets where number = $1)
         and t.status not in ('resolved', 'closed') and t.merged_into_id is null`,
      [number],
    );
    await expect(pulse.locator('[data-pulse="open"] dd')).toHaveText(String(open));
  });

  test('очередь: Тез подсказывает близкий срок, подвал с клавишами J, K, Enter и X', async ({ page, browser }) => {
    const text = mark();
    const number = await createClientTicket(browser, text);
    await dbRows(`update hdt_tickets set first_response_due_on = now() + interval '10 minutes' where number = $1`, [number]);
    await page.goto(`/ru/agent/queues?${new URLSearchParams({ queue: 'all', q: text, sort: 'updated' })}`);
    const tip = page.getByTestId('queue-sla-soon');
    await expect(tip).toContainText('1 обращение нарушит срок в ближайшие 30 минут');
    await expect(tip.getByRole('link', { name: `SUP-${number}` })).toBeVisible();
    await expect(tip.getByRole('link', { name: 'Показать по сроку' })).toHaveAttribute('href', /sort=sla/);
    const footer = page.locator('[data-table-frame] [data-table-footer]');
    await expect(footer).toContainText('Показано 1-1');
    await expect(footer.locator('kbd')).toHaveText(['J', 'K', 'Enter', 'X']);
    // J ведёт строки очереди (обработчик очереди, второго нет): фокус на номере обращения.
    await page.locator('html[data-hotkeys="ready"]').waitFor();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('j');
    await expect(page.locator('[data-queue-table] tbody tr').first().locator('a[data-row-link]')).toBeFocused();
    expect(await seriousAxe(page)).toEqual([]);
  });

  test('идеи: подвал "Показано"', async ({ page }) => {
    await page.goto('/ru/agent/ideas?tab=all');
    const rows = await page.getByTestId('agent-ideas').locator('tbody tr').count();
    test.skip(rows === 0, 'идей в базе нет');
    await expect(page.locator('[data-table-frame] [data-table-footer]')).toContainText(`Показано 1-${rows}`);
  });
});
