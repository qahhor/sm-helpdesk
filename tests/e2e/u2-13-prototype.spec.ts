import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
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

    // "Сделать личным" из колонки: сначала вопрос с последствием (HDT2, И14), затем итог с фокусом без отметки в адресе (И18).
    await facts.getByRole('button', { name: 'Сделать личным' }).click();
    const ask = page.getByRole('dialog', { name: 'Сделать обращение личным?' });
    await expect(ask).toContainText('Коллеги из организации перестанут его видеть');
    await ask.getByRole('button', { name: 'Сделать личным' }).click();
    await expect(page.locator('[data-focus-notice]')).toContainText('Обращение видно только вам.');
    await expect(page.locator('[data-focus-notice]')).toBeFocused();
    await expect(page).not.toHaveURL(/done=/);
    await expect(facts.getByRole('button', { name: 'Показать коллегам' })).toBeVisible();
    await expect(facts).toContainText('Видите вы и администратор');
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
    await dbRows(`update hdt_tickets set bound_on = now() - interval '3 days', first_response_due_on = now() + interval '10 minutes' where number = $1`, [number]);
    await page.goto(`/ru/agent/queues?${new URLSearchParams({ queue: 'all', q: text, sort: 'updated' })}`);
    const tip = page.getByTestId('queue-sla-soon');
    await expect(tip).toContainText('У 1 обращения скоро истечёт срок');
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

  // Полоса разбора Теза над перепиской (холст, метка М4; решение 0389 п.31).
  test('обращение: полоса разбора Теза над перепиской, "Принять" меняет тип', async ({ page, browser }) => {
    const number = await createClientTicket(browser, mark());
    await dbRows(
      `with r as (insert into hda_runs (org_id, ticket_id, purpose, outcome) select org_id, ticket_id, 'triage', 'ok' from hdt_tickets where number = $1 returning run_id, org_id, ticket_id)
       insert into hda_triage_suggestions (org_id, ticket_id, run_id, field, value) select org_id, ticket_id, run_id, 'type', 'service_request' from r`,
      [number],
    );
    await page.goto(`/ru/agent/tickets/SUP-${number}`);
    const strip = page.getByTestId('triage-strip');
    await expect(strip).toContainText('Тез предлагает разбор:');
    await expect(strip).toContainText('тип Запрос на обслуживание');
    // Полоса стоит над перепиской, подробности остаются в блоке AI справа.
    const [top, timeline] = await Promise.all([strip.boundingBox(), page.locator('[data-timeline]').boundingBox()]);
    expect(top?.y ?? 0).toBeLessThan(timeline?.y ?? 0);
    await expect(page.getByTestId('ai-block').locator('[data-triage-field="type"]')).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 740 });
    const toggle = strip.getByRole('button', { name: 'Предложения разбора' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(strip.locator('[data-triage-strip-text]')).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'Текст ответа' })).toBeInViewport();
    await toggle.click();
    await expect(strip.locator('[data-triage-strip-text]')).toBeVisible();
    await toggle.click();
    await page.setViewportSize(viewport);
    await expect(toggle).toBeHidden();
    await strip.getByRole('button', { name: 'Принять', exact: true }).click();
    await expect(page.getByText('Предложение разбора принято.')).toBeVisible();
    await expect.poll(async () => (await dbRows<{ type: string }>(`select type from hdt_tickets where number = $1`, [number]))[0]?.type).toBe('service_request');
    await expect(page.getByTestId('triage-strip').getByText('тип Запрос на обслуживание')).toHaveCount(0);
  });

  // "Отправить и решить" и "На вторую линию" у поля ответа (решение 0389 п.32).
  test('поле ответа: "Отправить и решить" с итогом, "На вторую линию" открывает окно передачи', async ({ page, browser }) => {
    const number = await createClientTicket(browser, mark());
    await page.goto(`/ru/agent/tickets/SUP-${number}`);
    // Из "Нового" в "Решено" сразу перейти нельзя: сначала обращение берут себе (как у кнопки "Решено" в шапке).
    await page.locator('form[data-mode][data-ready]').waitFor();
    await page.getByLabel('Варианты отправки').click();
    await expect(page.locator('[data-send-options]')).toHaveAttribute('open', '');
    await expect(page.getByRole('button', { name: 'Отправить и решить', exact: true })).toHaveCount(0);
    await page.getByLabel('Варианты отправки').press('Escape');
    await page.getByRole('button', { name: 'Взять себе' }).click();
    await expect(page.getByText('Обращение у вас')).toBeVisible();
    // Быстрый отклик предшествует обновлению версии обращения и замене редактора.
    await expect(page.locator('form[data-mode][data-ready] [data-composer-resolve]')).toBeAttached();
    await page.getByRole('button', { name: 'На вторую линию', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Передать на вторую линию' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const send = page.getByRole('button', { name: 'Отправить и решить', exact: true });
    await page.getByLabel('Варианты отправки').click();
    await expect(send).toBeDisabled();
    await page.getByLabel('Текст ответа').fill('Период открыт, накладная проводится.');
    await expect(send).toBeEnabled();
    await send.click();
    const dialog = page.locator('[data-resolve-reply]');
    await expect(dialog.getByRole('heading', { name: 'Отправить ответ и решить обращение' })).toBeVisible();
    expect(await seriousAxe(page)).toEqual([]);
    await dialog.getByLabel('Итог').selectOption('solved');
    await dialog.getByRole('button', { name: 'Отправить и решить' }).click();
    await expect(page.getByText('Ответ отправлен, обращение решено')).toBeVisible();
    const [row] = await dbRows<{ status: string; resolution_type: string; replies: number }>(
      `select t.status, t.resolution_type, (select count(*)::int from hdt_ticket_messages m where m.ticket_id = t.ticket_id and m.body = 'Период открыт, накладная проводится.' and not m.is_internal) as replies
         from hdt_tickets t where t.number = $1`,
      [number],
    );
    expect(row).toEqual({ status: 'resolved', resolution_type: 'solved', replies: 1 });
  });

  test('идеи: подвал "Показано"', async ({ page }) => {
    await page.goto('/ru/agent/ideas?tab=all');
    const rows = await page.getByTestId('agent-ideas').locator('tbody tr').count();
    test.skip(rows === 0, 'идей в базе нет');
    await expect(page.locator('[data-table-frame] [data-table-footer]')).toContainText(`Показано 1-${rows}`);
  });
});

// "Часто ищут" (решение 0389 п. 29) и поле поиска в шапке рабочего места (п. 30).
test.describe('"Часто ищут" и поиск в шапке', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'настройки и шапка на компьютере, страница справки одна для всех размеров');
  });

  test('администратор задаёт фразы, посетитель видит их под поиском и уходит по ним в поиск', async ({ page, browser }) => {
    test.setTimeout(90_000);
    // Очистка в finally своего теста: afterAll шёл и в других воркерах (fullyParallel) и стирал фразы между
    // сохранением и показом посетителю (план AU2, И3-5).
    try {
      await signInStaff(page, staffAccount('admin'), { startAt: '/ru/staff/login?next=%2Fru%2Fagent%2Fsettings%2Fknowledge' });
      await page.goto('/ru/agent/settings/knowledge');
      const form = page.getByTestId('popular-queries-form');
      await form.getByLabel('Русский').fill('закрыть смену\nнакладная');
      await form.getByLabel('Английский').fill('');
      await form.getByRole('button', { name: 'Сохранить фразы' }).click();
      await expect(page.getByText('Фразы "Часто ищут" сохранены.')).toBeVisible();
      await expect(form.getByLabel('Русский')).toHaveValue('закрыть смену\nнакладная');

      const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const guest = await visitor.newPage();
      await guest.goto('/ru/kb');
      const often = guest.getByTestId('kb-often');
      await expect(often).toContainText('Часто ищут:');
      await expect(often.getByRole('link')).toHaveText(['закрыть смену', 'накладная']);
      const box = await often.getByRole('link').first().boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(await seriousAxe(guest)).toEqual([]);
      await often.getByRole('link', { name: 'накладная' }).click();
      await expect(guest).toHaveURL(/\/ru\/kb\/search\?q=%D0%BD%D0%B0%D0%BA%D0%BB/);
      // На английской главной фраз нет: строки нет.
      await guest.goto('/en/kb');
      await expect(guest.getByTestId('kb-often')).toHaveCount(0);
      await visitor.close();
    } finally {
      await dbRows(`delete from hdc_settings where code = 'kb.popular_queries'`);
    }
  });

  test('поиск в шапке: на 1440 поле с подписью и Ctrl K, на 1024 значок, открывает палитру', async ({ browser }) => {
    const context = await browser.newContext({ storageState: storageStateOf('admin') });
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ru/agent');
    const field = page.locator('header [data-palette-field]');
    await expect(field).toContainText('Поиск и команды');
    await expect(field.locator('kbd')).toHaveText('Ctrl K');
    expect((await field.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(224);
    await field.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1100, height: 800 });
    await expect(field.locator('kbd')).toBeHidden();
    expect(Math.round((await field.boundingBox())?.width ?? 0)).toBeLessThan(60);
    await context.close();
  });
});
