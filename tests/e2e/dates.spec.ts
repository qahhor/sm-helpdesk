import { type Browser, expect, type Page, test } from '@playwright/test';
import { formatCalendar, formatDateRange, formatDateTime } from '../../src/i18n/format';
import { callOk, e2eMcpClient, seedAgentForE2e } from './helpers/agent';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Единый формат дат (план W10-ux, задачи 2-4 и 6; решение 0194; ТЗ 8.13, FR-I18N-08, FR-SLA-08). Тесты ставят даты
// в базе и ищут на странице точную строку помощника src/i18n/format.ts: русский и узбекский 10.11.2026, 16:30.

// 10.11.2026, 16:30 по Ташкенту.
const FIXED = '2026-11-10T11:30:00Z';
const FIXED_TEXT = '10.11.2026, 16:30';
/** Даты, которые выводил next-intl до волны: "10 нояб. 2026 г.", "Nov 10, 2026", "10-noy". */
const OLD_FORMAT = /г\.|нояб|noy|Nov \d|AM|PM/;
const EN_DASH = String.fromCharCode(0x2013);
const EM_DASH = String.fromCharCode(0x2014);

/**
 * Точное время обращения и его сообщений: триггер отметок выключен на время оператора (session_replication_role),
 * иначе он перепишет modified_on. Несколько операторов в одном запросе идут без параметров: номер проверен.
 */
async function ticketAt(browser: Browser): Promise<number> {
  const number = await createClientTicket(browser, 'Проверка вида дат');
  if (!Number.isInteger(number)) throw new Error('нет номера обращения');
  await dbRows(
    `begin; set local session_replication_role = replica;
     update hdt_tickets set created_on = '${FIXED}', modified_on = '${FIXED}' where number = ${number};
     update hdt_ticket_messages set created_on = '${FIXED}' where ticket_id = (select ticket_id from hdt_tickets where number = ${number});
     commit;`,
  );
  return number;
}

const noDashes = async (page: Page) => {
  const text = (await page.locator('main').textContent()) ?? '';
  expect(text).not.toContain(EN_DASH);
  expect(text).not.toContain(EM_DASH);
};

test.describe('client', () => {
  test.use({ storageState: CLIENT_STATE });
  test.skip(({ isMobile }) => !isMobile, 'кабинет клиента проверяется на телефоне');

  test('client sees ticket dates as dd.mm.yyyy, hh:mm on the ticket page and list', async ({ page, browser }) => {
    const number = await ticketAt(browser);
    await page.goto(`/ru/tickets/SUP-${number}`);
    await expect(page.locator('main')).toContainText(FIXED_TEXT);
    await expect(page.locator('main')).not.toContainText(OLD_FORMAT);
    await noDashes(page);
    // Список: обновлено больше суток назад, поэтому дата со временем, а не "N дней назад".
    await page.goto(`/ru/tickets?q=SUP-${number}`);
    await expect(page.locator('main')).toContainText(FIXED_TEXT);
    await expect(page.locator('main')).not.toContainText(/назад|дн(я|ей)/);
  });

  test('deadline says today or tomorrow in the support calendar zone', async ({ page, browser }) => {
    const number = await createClientTicket(browser, 'Проверка срока ответа');
    const [calendar] = await dbRows<{ time_zone: string }>(`select timezone as time_zone from hdr_business_calendars where code = 'default'`);
    const zone = calendar?.time_zone ?? 'Asia/Tashkent';
    // Срок через три часа: по поясу календаря это "сегодня" или "завтра" (около полуночи).
    const due = new Date(Math.ceil((Date.now() + 3 * 3_600_000) / 60_000) * 60_000);
    await dbRows(`update hdt_tickets set first_response_due_on = $2 where number = $1`, [number, due.toISOString()]);
    await page.goto(`/ru/tickets/SUP-${number}`);
    const expected = formatCalendar(due, 'ru', new Date(), zone);
    expect(expected).toMatch(/^(сегодня|завтра), \d{2}:\d{2}$/);
    await expect(page.locator('[data-next-reply="first_response"]')).toHaveText(`Ответим до: ${expected}`);
  });

  test('uz client sees the same digits', async ({ page, browser }) => {
    const number = await ticketAt(browser);
    await page.goto(`/uz/tickets/SUP-${number}`);
    await expect(page.locator('main')).toContainText(FIXED_TEXT);
    await expect(page.locator('main')).not.toContainText(OLD_FORMAT);
    await page.goto(`/en/tickets/SUP-${number}`);
    await expect(page.locator('main')).toContainText('10 Nov 2026, 16:30');
  });
});

test.describe('widget', () => {
  test.beforeEach(blockThirdPartyCookies);

  test('widget message shows the same date as the portal', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'экран виджета один на всех ширинах');
    const key = await useMockContextKeys();
    await openHost(page, { key, persona: widgetPersona() });
    await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
    const frame = await widgetFrame(page, '/ru/embed/report');
    await frame.getByLabel('Что вы делали перед ошибкой?').fill('Проверка вида дат в виджете');
    await frame.getByRole('button', { name: 'Отправить обращение' }).click();
    await expect(frame.getByTestId('widget-created')).toBeVisible();
    const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);

    // Подтверждение без помощника с известным сроком и временем: его пишет система (FR-AI-15). Триггер отметок
    // выключен на время вставки, иначе created_on станет текущим моментом.
    const due = '2026-11-11T04:00:00Z';
    const payload = JSON.stringify({ kind: 'ack', reason: 'ai_disabled', dueOn: due, startOn: null, locale: 'ru' });
    const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
    if (!/^[0-9a-f-]{36}$/.test(ticket!.ticket_id) || !/^[0-9a-f-]{36}$/.test(ticket!.org_id)) throw new Error('неожиданные данные набора');
    await dbRows(
      `begin; select set_config('app.actor_type', 'system', true); set local session_replication_role = replica;
       insert into hdt_ticket_messages (org_id, ticket_id, author_type, body, ai_payload, created_on)
         values ('${ticket!.org_id}', '${ticket!.ticket_id}', 'ai', 'Тез', '${payload}'::jsonb, '${FIXED}');
       commit;`,
    );
    const [calendar] = await dbRows<{ time_zone: string }>(`select timezone as time_zone from hdr_business_calendars where code = 'default'`);
    const zone = calendar?.time_zone ?? 'Asia/Tashkent';

    await frame.getByRole('button', { name: 'Открыть мои обращения' }).click();
    const ack = frame.locator('[data-message-kind="ack"]');
    await expect(ack).toBeVisible();
    // Та же строка, что на портале: время сообщения по Ташкенту, срок в поясе календаря поддержки.
    await expect(ack).toContainText(FIXED_TEXT);
    await expect(ack).toContainText(formatDateTime(new Date(due), 'ru', zone));
    await expect(ack).not.toContainText(OLD_FORMAT);
  });
});

test.describe('agent', () => {
  test.use({ storageState: storageStateOf('l1') });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
  });

  test('queue preview shows the last message as calendar', async ({ page, browser }) => {
    const stamp = `Проверка даты в очереди ${Date.now()}`;
    const number = await createClientTicket(browser, stamp);
    // Последняя запись переписки: заметка сотрудникам, время ставит база.
    const [last] = await dbRows<{ created_on: Date }>(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source)
       select org_id, ticket_id, null, 'system', 'Заметка для проверки даты', true, 'email' from hdt_tickets where number = $1 returning created_on`,
      [number],
    );
    const expected = formatCalendar(last!.created_on, 'ru', new Date());
    expect(expected).toMatch(/^(сегодня|вчера), \d{2}:\d{2}$/);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}&open=${number}`);
    await expect(page.getByRole('complementary', { name: 'Обращение рядом со списком' })).toContainText(expected);
  });

  test('solution editor marks the save time with seconds', async ({ page }) => {
    await page.goto('/ru/agent/solutions/new');
    await page.getByLabel('Заголовок').fill(`Проверка отметки сохранения ${Date.now()}`);
    await page.getByRole('button', { name: 'Создать' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
    await page.locator('.doc-editor').locator(':scope > p').first().click();
    await page.keyboard.type('Остаток не списывается');
    await expect(page.getByTestId('save-status')).toHaveText(/^Сохранено в \d{2}:\d{2}:\d{2}$/, { timeout: 15_000 });
  });

  test('digest period is a hyphen range', async ({ page }) => {
    test.setTimeout(120_000);
    const agent = await seedAgentForE2e(['create_report']);
    const from = '2026-11-10T04:00:00Z';
    const to = '2026-11-17T13:00:00Z';
    const out = await callOk(e2eMcpClient(agent.value), 'create_report', { kind: 'morning', title: `Период ${Date.now()}`, body: 'Новых обращений: 3.', period_from: from, period_to: to });
    const id = (out.report as { id: string }).id;
    await page.goto(`/ru/agent/digests/${id}`);
    const card = page.getByTestId('agent-digest');
    const range = formatDateRange(new Date(from), new Date(to), 'ru', { time: true });
    expect(range).toBe('10.11.2026, 09:00 - 17.11.2026, 18:00');
    await expect(card).toContainText(`Период: ${range}`);
    await noDashes(page);
  });
});
