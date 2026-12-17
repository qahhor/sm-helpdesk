import { type Browser, expect, type Frame, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// HDA2, часть И (клиент). У3: ответ Теза приходит без перехода, о нём сообщает постоянная живая область (role status)
// на странице обращения портала и в виджете. У4: виджет показывает "Тез ищет решение" и сам дожидается ответа. У5:
// уточнение с заголовками по 120 знаков на экране 360 px не шире экрана: заголовок текстом, кнопка "Выбрать". Д9:
// витрина /dev/ui показывает общий вид сообщения Теза на 360 и 1280 px.
//
// Сообщение помощника пишет строка от системного актора, как задача первой линии: модель и настройка ai.enabled не
// нужны, поэтому тест идёт в основном проекте, а не в проекте ai.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширину экрана задаёт сам тест');
});

const UUID = /^[0-9a-f-]{36}$/;

/** Сообщение помощника в обращении от системного актора; tickets: новое состояние помощника и обращения. */
async function systemAiMessage(number: number, payload: Record<string, unknown>, ticket: { status: string; replies: number }): Promise<void> {
  const [row] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  const json = JSON.stringify(payload);
  if (!UUID.test(row!.ticket_id) || !UUID.test(row!.org_id) || json.includes("'") || !/^[a-z_]+$/.test(ticket.status)) throw new Error('неожиданные данные набора');
  await dbRows(
    `begin; select set_config('app.actor_type', 'system', true);
     insert into hdt_ticket_messages (org_id, ticket_id, author_type, body, ai_payload) values ('${row!.org_id}', '${row!.ticket_id}', 'ai', 'Тез', '${json}'::jsonb);
     update hdt_tickets set ai_state = 'active', ai_reply_count = ${Number(ticket.replies)}, status = '${ticket.status}' where ticket_id = '${row!.ticket_id}';
     commit;`,
  );
}

const HANDOFF = { kind: 'handoff', reason: 'customer_request', questionIds: [], dueOn: null, startOn: null, locale: 'ru' };
const fits = (target: Page | Frame) => target.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('У3: портал сообщает об ответе Теза постоянной живой областью; ожидание своей области не имеет', async ({ browser }) => {
  test.setTimeout(90_000);
  const number = await createClientTicket(browser, 'Не печатается накладная, ждём Теза');
  // Помощник ведёт новое обращение без ответа: страница показывает "Тез ищет решение" (решение 23).
  await dbRows(`update hdt_tickets set ai_state = 'active', status = 'new' where number = $1`, [number]);
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto(`/ru/tickets/SUP-${number}`);
  await expect(page.getByTestId('tez-thinking')).toBeVisible();
  const live = page.getByTestId('tez-live');
  await expect(live).toHaveAttribute('role', 'status');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText('');
  await expect(page.getByRole('status').filter({ has: page.getByTestId('tez-thinking') })).toHaveCount(0);

  // Ответ пришёл: страница перечитана по сигналу потока, область та же, в ней короткий текст.
  await systemAiMessage(number, HANDOFF, { status: 'in_progress', replies: 1 });
  await expect(page.getByTestId('tez-message').getByText('Передал обращение сотруднику.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Тез передал обращение сотруднику.' })).toHaveCount(1);
  await expect(page.getByTestId('tez-thinking')).toHaveCount(0);
  await context.close();
});

test.describe('виджет', () => {
  test.beforeEach(blockThirdPartyCookies);

  test('У4 и У3: виджет показывает "Тез ищет решение", сам дожидается ответа и сообщает о нём', async ({ page }) => {
    test.setTimeout(90_000);
    const key = await useMockContextKeys();
    await openHost(page, { key, persona: widgetPersona() });
    await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
    const frame = await widgetFrame(page, '/ru/embed/report');
    await frame.getByLabel('Что вы делали перед ошибкой?').fill('Накладная печатается пустым листом, ждём Теза');
    await frame.getByRole('button', { name: 'Отправить обращение' }).click();
    await expect(frame.getByTestId('widget-created')).toBeVisible();
    const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);
    await dbRows(`update hdt_tickets set ai_state = 'active', status = 'new' where number = $1`, [number]);

    await frame.getByRole('button', { name: 'Открыть мои обращения' }).click();
    await expect(frame.getByTestId('widget-ticket')).toBeVisible();
    await expect(frame.getByTestId('tez-thinking')).toBeVisible();
    await expect(frame.getByText('Тез ищет решение')).toBeVisible();
    await expect(frame.getByTestId('tez-live')).toHaveText('');

    // Ответ появляется без действий клиента: виджет перечитывает обращение, пока Тез думает.
    await systemAiMessage(number, HANDOFF, { status: 'in_progress', replies: 1 });
    await expect(frame.getByTestId('tez-message').getByText('Передал обращение сотруднику.')).toBeVisible({ timeout: 20_000 });
    await expect(frame.getByRole('status').filter({ hasText: 'Тез передал обращение сотруднику.' })).toHaveCount(1);
    await expect(frame.getByTestId('tez-thinking')).toHaveCount(0);
  });
});

// У5: два опубликованных решения с заголовками по 120 знаков.
const LONG_TITLES = [
  'Накладная из заказа не печатается и не сохраняется, если в настройках печати выбран другой формат бумаги, и другой лоток',
  'Заказ не проводится и не сохраняется: на складе не хватает остатков товара, а резерв по заказу клиента уже снят вручную.',
] as const;
type Published = { article_id: string; article_number: number };

async function longSolution(browser: Browser, title: string): Promise<Published> {
  const find = () => dbRows<Published>(`select article_id, article_number from hdk_published where audience = 'clients' and locale = 'ru' and title = $1 limit 1`, [title]).then((rows) => rows[0]);
  const found = await find();
  if (found) return found;
  await dbRows(`insert into hdr_product_modules (code, name) values ('e2e-widget-ai', '{"ru": "Печать (виджет AI)", "uz": "Chop etish (vidjet AI)", "en": "Printing (widget AI)"}') on conflict (code) do nothing`);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Печать (виджет AI)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const editor = page.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Длинный заголовок варианта уточнения для проверки узкого экрана.');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.type('Откройте настройки и проверьте значение');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(page, Number(/solutions\/(\d+)/.exec(page.url())?.[1]));
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await context.close();
  const published = await find();
  if (!published) throw new Error('решение с длинным заголовком не опубликовано');
  return published;
}

async function clarifyPayload(browser: Browser) {
  expect(LONG_TITLES.map((t) => t.length)).toEqual([120, 120]);
  const options = [];
  for (const title of LONG_TITLES) {
    const s = await longSolution(browser, title);
    options.push({ articleId: s.article_id, articleNumber: Number(s.article_number) });
  }
  return { kind: 'clarify', introId: 'likely_solution', options, locale: 'ru' };
}

async function expectOptions(target: Page | Frame) {
  const message = target.getByTestId('tez-message');
  await expect(message).toBeVisible({ timeout: 20_000 });
  for (const title of LONG_TITLES) {
    // Заголовок варианта текстом, кнопка короткая, полное имя у неё в aria-label.
    await expect(message.getByTestId('tez-actions').getByText(title, { exact: true })).toBeVisible();
    const pick = message.getByRole('button', { name: `Выбрать: ${title}`, exact: true });
    await expect(pick).toBeVisible();
    await expect(pick).toHaveText('Выбрать');
  }
  await expect(message.getByRole('button', { name: 'Нужен сотрудник' })).toBeVisible();
  expect(await fits(target)).toBe(true);
}

test('У5: уточнение с заголовками 120 знаков на экране 360 px помещается по ширине в портале', async ({ browser }) => {
  test.setTimeout(150_000);
  const payload = await clarifyPayload(browser);
  const number = await createClientTicket(browser, 'Накладная не печатается, уточнение Теза');
  await systemAiMessage(number, payload, { status: 'waiting_customer', replies: 1 });
  const context = await browser.newContext({ storageState: CLIENT_STATE, viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  await page.goto(`/ru/tickets/SUP-${number}`);
  await expectOptions(page);
  await context.close();
});

test.describe('виджет 360 px', () => {
  test.beforeEach(blockThirdPartyCookies);

  test('У5: уточнение с заголовками 120 знаков на экране 360 px помещается по ширине в виджете', async ({ page, browser }) => {
    test.setTimeout(150_000);
    const payload = await clarifyPayload(browser);
    await page.setViewportSize({ width: 360, height: 740 });
    const key = await useMockContextKeys();
    await openHost(page, { key, persona: widgetPersona() });
    await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
    const frame = await widgetFrame(page, '/ru/embed/report');
    await frame.getByLabel('Что вы делали перед ошибкой?').fill('Накладная не печатается, уточнение в виджете');
    await frame.getByRole('button', { name: 'Отправить обращение' }).click();
    await expect(frame.getByTestId('widget-created')).toBeVisible();
    const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);
    await systemAiMessage(number, payload, { status: 'waiting_customer', replies: 1 });
    await frame.getByRole('button', { name: 'Открыть мои обращения' }).click();
    await expectOptions(frame);
    expect(await fits(page)).toBe(true);
  });
});

test('Д9: витрина показывает общий вид сообщения Теза на 360 и 1280 px, отправка только у нажатой кнопки', async ({ page }) => {
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/ru/dev/ui?section=tez');
    const messages = page.getByTestId('tez-message');
    // Две зоны витрины, в каждой уточнение и ответ.
    await expect(messages).toHaveCount(4);
    await expect(page.getByRole('button', { name: /^Выбрать: / })).toHaveCount(4);
    const answer = page.locator('[data-message-kind="answer"]').first();
    await expect(answer.getByRole('button', { name: 'Не помогло' })).toHaveAttribute('aria-busy', 'true');
    await expect(answer.getByRole('button', { name: 'Помогло', exact: true })).toBeEnabled();
    await expect(answer.getByRole('button', { name: 'Нужен сотрудник' })).toBeEnabled();
    expect(await fits(page), `ширина ${width}`).toBe(true);
  }
});
