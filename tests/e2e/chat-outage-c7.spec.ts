import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows, resetKbAnswerLimit, resetVisitorSessionLimit } from './helpers/db';
import { blockThirdPartyCookies, enableChatForCompany, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Веха C7, поток Д (план C7, пункт 1; решение 0277): сообщение чата во время сбоя портала не теряется и не
// дублируется. Портал "лежит": POST /api/chat/messages отвечает 503 (так отвечает прокси перед упавшим порталом), затем
// сервер записывает сообщение, но ответ теряется. Клиент видит "Не отправлено", текст остаётся в поле; связь
// вернулась (событие online) - сообщение уходит само с тем же ключом клиента, у оператора оно ровно один раз.
// Потерянный ответ имитирует перехват: фаза "down" ставится до того, как запрос дошёл до сервера, иначе тест, увидев
// запись в базе и включив фазу "up", получал бы её обратно от ещё не завершённого перехвата, и все повторы падали бы.

test.beforeEach(blockThirdPartyCookies);

test('C7: чат в виджете во время сбоя портала - "Не отправлено", после восстановления сообщение у оператора один раз', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'панель виджета одна на всех ширинах');
  test.setTimeout(120_000);
  const key = await useMockContextKeys();
  const company = `Сбой E2E ${Date.now()}`;
  const persona = { ...widgetPersona(), company_id: String(8_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
  // Чат по умолчанию выключен (решение 0304): своей организации теста его включают до открытия виджета.
  await enableChatForCompany(persona.company_id, company);
  const text = `Сообщение во время сбоя ${Date.now()}`;

  await openHost(page, { key, persona, hints: { form: 'order_new', appVersion: '5.12.0' } });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const first = await widgetFrame(page, '/ru/embed/');
  await first.getByRole('button', { name: 'Чат', exact: true }).click();
  const frame = await widgetFrame(page, '/ru/embed/chat');
  await expect(frame.getByTestId('widget-chat-start')).toBeVisible();
  await expect.poll(async () => (await dbRows(`select 1 from hdu_organizations where name = $1`, [company])).length).toBe(1);
  await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);

  // Портал недоступен: первые попытки получают 503, следующая доходит до сервера, но ответ теряется.
  let phase: 'down' | 'lost' | 'up' = 'down';
  let posts = 0;
  await page.route('**/api/chat/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts += 1;
    if (phase === 'down') return route.fulfill({ status: 503, body: '' });
    if (phase === 'lost') {
      phase = 'down';
      await route.fetch();
      return route.fulfill({ status: 502, body: '' });
    }
    return route.continue();
  });

  await frame.getByLabel('Сообщение').fill(text);
  await frame.getByRole('button', { name: 'Отправить' }).click();
  await expect(frame.locator('[data-unsent]')).toBeVisible();
  await expect(frame.getByText('Не отправлено', { exact: false })).toBeVisible();
  await expect(frame.getByLabel('Сообщение')).toHaveValue(text);

  // Сервер записал сообщение, ответ потерян.
  phase = 'lost';
  await frame.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await dbRows(`select 1 from hdt_tickets where description = $1`, [text])).length, { timeout: 15_000 }).toBe(1);
  // Потерянный ответ дошёл до виджета: сообщение снова ждёт повтора.
  await expect(frame.locator('[data-unsent="waiting"]')).toBeVisible();

  // Связь вернулась: повтор с тем же ключом, сервер узнаёт записанное, экран переходит к переписке.
  phase = 'up';
  await frame.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(frame.getByTestId('widget-ticket')).toBeVisible({ timeout: 40_000 });
  expect(posts).toBeGreaterThanOrEqual(3);
  const tickets = await dbRows<{ number: number }>(`select number from hdt_tickets where description = $1`, [text]);
  expect(tickets).toHaveLength(1);
  expect(await dbRows(`select 1 from hdt_ticket_messages where body = $1`, [text])).toEqual([]);
  // На устройстве не осталось неотправленного.
  expect(await frame.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith('hub:unsent:')))).toEqual([]);
});

// Проверка C7 (И10): тот же сбой в чате портала и в чате на сайте. Обычная отправка без сбоя пометки "Не отправлено"
// не показывает (И1); после сбоя текст в поле, при возврате связи сообщение уходит само и записано один раз.

test('C7: чат в портале во время сбоя - "Не отправлено" только после неудачи, после восстановления одно обращение', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'поле чата одно на всех ширинах');
  test.setTimeout(120_000);
  // Свой клиент в своей организации: открытый чат клиента ведёт со страницы "Чат" в его обращение, и чат,
  // оставленный общему клиенту, менял бы ответ страницы "Чат" в других тестах (csp-all-pages.spec.ts ждёт 200).
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:%' or code like 'chat-%'`);
  const context = await browser.newContext();
  const page = await context.newPage();
  const company = String(9_000_000 + Math.floor(Math.random() * 1_000_000));
  await enableChatForCompany(company, `Сбой чата ${company}`);
  await signInAsCustom(page, { sub: uniqueSub(), name: `Клиент сбоя чата ${Date.now()}`, company_id: company, company_name: `Сбой чата ${company}` });
  const text = `Чат портала во время сбоя ${Date.now()}`;

  let phase: 'down' | 'up' = 'down';
  await page.route('**/api/chat/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (phase === 'down') return route.fulfill({ status: 503, body: '' });
    return route.continue();
  });

  await page.goto('/ru/chat');
  await page.getByLabel('Сообщение').fill(text);
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect(page.locator('[data-unsent]')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Не отправлено' })).toBeVisible();
  await expect(page.getByLabel('Сообщение')).toHaveValue(text);
  // "Повторить" не выключается атрибутом disabled: фокус на кнопке не теряется (И7).
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeEnabled();
  expect(await dbRows(`select 1 from hdt_tickets where description = $1`, [text])).toEqual([]);

  phase = 'up';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/, { timeout: 40_000 });
  expect(await dbRows(`select 1 from hdt_tickets where description = $1`, [text])).toHaveLength(1);
  expect(await page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith('hub:unsent:')))).toEqual([]);

  // Ответ в живом чате без сбоя: пометки нет ни во время отправки, ни после (И1).
  const reply = `Уточнение без сбоя ${Date.now()}`;
  await page.getByLabel('Ответ').fill(reply);
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect.poll(async () => (await dbRows(`select 1 from hdt_ticket_messages where body = $1`, [reply])).length, { timeout: 15_000 }).toBe(1);
  await expect(page.locator('[data-unsent]')).toHaveCount(0);
  await context.close();
});

test('C7: чат на сайте во время сбоя - "Не отправлено", после восстановления сообщение у сотрудника один раз', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'страница чата одна на всех ширинах');
  test.setTimeout(120_000);
  await dbRows(
    `insert into hdh_accounts (kind, name, webhook_key_hash, is_primary) values ('webchat_site', 'Сайт Smartup', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), true)
     on conflict do nothing`,
  );
  await dbRows(`update hdh_accounts set status = 'active' where kind = 'webchat_site' and is_primary`);
  // Пределы начала чата и вопросов по адресу общие для всех браузерных тестов (один адрес): сценарий, не предел.
  await dbRows(`delete from hdc_rate_limits where code like 'kb-answer:ip:%' or code like 'visitor-session:ip:%'`);
  const stamp = Date.now();
  await page.goto('/ru/embed/site-chat');
  await page.getByLabel('Как к вам обращаться').fill(`Посетитель ${stamp}`);
  await page.getByLabel('Телефон').fill('+998 90 765 43 21');
  await resetVisitorSessionLimit();
  await resetKbAnswerLimit();
  await page.getByRole('button', { name: 'Начать чат' }).click();
  // Сразу к сотруднику: сообщение после передачи пишется в обращение посетителя.
  await page.getByTestId('site-chat-need-staff').click();
  await expect(page.getByTestId('site-chat-number')).toBeVisible();
  const number = Number(/SUP-(\d+)/.exec((await page.getByTestId('site-chat-number').textContent()) ?? '')?.[1]);
  const text = `Сообщение посетителя во время сбоя ${stamp}`;
  const written = async () =>
    (await dbRows(`select 1 from hdt_ticket_messages m join hdt_tickets t on t.ticket_id = m.ticket_id where t.number = $1 and m.body = $2`, [number, text])).length;

  let phase: 'down' | 'lost' | 'up' = 'down';
  await page.route('**/api/chat/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (phase === 'down') return route.fulfill({ status: 503, body: '' });
    if (phase === 'lost') {
      phase = 'down';
      await route.fetch();
      return route.fulfill({ status: 504, body: '' });
    }
    return route.continue();
  });
  await page.getByLabel('Ваш вопрос').fill(text);
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect(page.locator('[data-unsent]')).toBeVisible();
  await expect(page.getByLabel('Ваш вопрос')).toHaveValue(text);

  // Сервер записал, ответ потерян; затем связь вернулась: повтор с тем же ключом не пишет второе сообщение.
  phase = 'lost';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(written, { timeout: 15_000 }).toBe(1);
  await expect(page.locator('[data-unsent="waiting"]')).toBeVisible();
  phase = 'up';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('[data-unsent]')).toHaveCount(0, { timeout: 40_000 });
  expect(await written()).toBe(1);
  expect(await page.evaluate(() => Object.keys(window.sessionStorage).filter((k) => k.startsWith('hub:unsent:')))).toEqual([]);
});
