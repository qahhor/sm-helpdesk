import { type Browser, expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, HUB, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';
import { fillSummary } from './helpers/kb';

// "Мои обращения" в панели виджета (план M6, задача 6; FR-WG-06, решение 13): переход из "Сообщить" без потери
// токена (раскладка с токеном не пересоздаётся), переписка без внутренних заметок, ответ из панели.

test.beforeEach(blockThirdPartyCookies);

const stubToken = (org: string, mobile: boolean) =>
  'a.' + Buffer.from(JSON.stringify({ sub: 'u', org, srv: 's', plt: mobile ? 'android' : 'web' })).toString('base64url') + '.b';
const row = (number: number, title: string) => ({ number, title, status: 'new', modifiedOn: '2026-01-01T00:00:00Z' });

test('SRCH1-final: после отзыва членства поиск по справке убирает карточку, превью и счётчики', async ({ page }) => {
  const persona = widgetPersona();
  await page.route('**/api/embed/tickets', route => route.fulfill({ json: { items: [row(11, 'Прежнее обращение')] } }));
  await page.route('**/api/embed/replies', route => route.fulfill({ json: { count: 1, number: 11, text: 'Ответ' } }));
  await page.route('**/api/embed/whats-new?count=1', route => route.fulfill({ json: { unread: 2 } }));
  await openHost(page, { key: await useMockContextKeys(), persona });
  await page.evaluate(() => {
    window.addEventListener('message', event => {
      if (event.data?.type === 'reply-preview') document.body.dataset.previewCount = String(event.data.count);
      if (event.data?.type === 'unread-releases') document.body.dataset.releaseCount = String(event.data.count);
    });
  });
  await page.getByRole('button', { name: 'Помощь' }).click();
  await page.getByRole('menuitem', { name: 'Справка' }).click();
  const frame = await widgetFrame(page, '/ru/embed/help');
  const card = frame.locator('[data-home-ticket="11"]');
  const search = frame.getByLabel('Поиск по справке');
  const host = page.locator('body');
  await expect(card).toContainText('Прежнее обращение');
  await expect(host).toHaveAttribute('data-preview-count', '1');
  await expect(host).toHaveAttribute('data-release-count', '2');

  // Локальный отказ операции без признака потери доступа не завершает сессию.
  await page.route('**/api/embed/help?*q=local', route => route.fulfill({ status: 403, json: { code: 'forbidden' } }));
  await search.fill('local');
  await expect(frame.getByRole('alert')).toBeVisible();
  await expect(card).toBeVisible();
  await expect(frame.getByRole('button', { name: /\(2\)/ })).toBeVisible();

  const rows = await dbRows(
    `update hdu_memberships m set state = 'passive' from auth.account a
       where a."accountId" = $1 and m.user_id = a."userId" and m.state = 'active' returning 1`,
    [persona.sub],
  );
  expect(rows).toHaveLength(1);
  const reply = page.waitForResponse(response => response.url().includes('/api/embed/help?') && new URL(response.url()).searchParams.get('q') === 'чек');
  await search.fill('чек');
  expect((await reply).status()).toBe(403);
  await expect(frame.locator('[data-widget-status="denied"]')).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(frame.getByRole('button', { name: /\(2\)/ })).toHaveCount(0);
  await expect(host).toHaveAttribute('data-preview-count', '0');
  await expect(host).toHaveAttribute('data-release-count', '0');
});

test('SRCH1-final: отказ сессии при запросе ссылки на загрузку закрывает форму', async ({ page }) => {
  await page.route('**/api/uploads/presign', route => route.fulfill({ status: 403, headers: { 'X-Hub-Embed-Session': 'denied' } }));
  await openHost(page, { key: await useMockContextKeys(), persona: widgetPersona() });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const frame = await widgetFrame(page, '/ru/embed/report');
  const description = frame.getByLabel('Что вы делали перед ошибкой?');
  await description.fill('Отчёт по кассе');
  await frame.locator('input[type="file"]').setInputFiles({ name: 'test.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
  await expect(frame.locator('[data-widget-status="denied"]')).toBeVisible();
  await expect(description).toHaveCount(0);
});

test('SRCH1-final: отказ сессии при открытии потока чата убирает переписку в приложении', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'страница приложения');
  const gate = Promise.withResolvers<void>();
  const embedToken = stubToken('one', true);
  await page.route('**/api/embed/session', route => route.fulfill({ json: { embedToken, expiresIn: 900, chatEnabled: true } }));
  await page.route(/\/api\/embed\/(whats-new|unread)\b/, route => route.fulfill({ json: { unread: 2 } }));
  await page.route('**/api/chat/messages*', route => route.fulfill({ json: { ticket: { number: 11 } } }));
  await page.route('**/api/embed/tickets/11?*', route => route.fulfill({
    json: { ...row(11, 'Прежний чат'), description: 'Обращение из приложения', createdOn: '2026-01-01T00:00:00Z', attachments: [], messages: [], can: {}, turn: 'support' },
  }));
  let streams = 0;
  await page.route('**/api/stream?*', async route => {
    if (route.request().headers().accept !== 'text/event-stream') return route.fulfill({ status: 503 });
    expect(route.request().headers().authorization).toBe('Bearer ' + embedToken);
    streams++;
    await gate.promise;
    await route.fulfill({ status: 403, headers: { 'X-Hub-Embed-Session': 'denied' } });
  });
  const ticket = page.getByTestId('widget-ticket');
  try {
    await page.goto('/ru/m/report?mode=chat#ctx=start');
    await expect(ticket).toContainText('Прежний чат');
    await expect.poll(() => streams).toBe(1);
  } finally {
    gate.resolve();
  }
  await expect(page.locator('[data-widget-status="denied"]')).toBeVisible();
  await expect(ticket).toHaveCount(0);
});

for (const after401 of [false, true]) {
  test('SRCH1-R7: фрейм скрывает данные ' + (after401 ? 'сразу после 401 и повторяет запрос один раз' : 'в срок без ответа на продление'), async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'проверка фрейма');
    await page.clock.install();
    const resume = Promise.withResolvers<void>();
    let exchanges = 0;
    let pages = 0;
    await page.route('**/api/embed/session', async route => {
      exchanges++;
      if (exchanges > 1) await resume.promise;
      await route.fulfill({ json: { embedToken: stubToken('one', false), expiresIn: 90, chatEnabled: false } });
    });
    await page.route('**/api/embed/whats-new?count=1', route => route.fulfill({ json: { unread: exchanges > 1 ? 5 : 2 } }));
    await page.route('**/api/embed/replies', route => route.fulfill({ json: { count: 1, number: 11, text: 'Ответ' } }));
    await page.route(/\/api\/embed\/tickets(?:\?|$)/, route => {
      pages++;
      if (pages === 2) return route.fulfill({ status: 401 });
      return route.fulfill({ json: { items: [row(10 + pages, pages === 1 ? 'Первая строка' : 'После продления')], nextCursor: pages === 1 ? 'old' : null } });
    });
    await openHost(page, { key: await useMockContextKeys(), persona: widgetPersona() });
    await page.evaluate(() => {
      window.addEventListener('message', event => {
        if (event.data?.type === 'reply-preview') document.body.dataset.previewCount = String(event.data.count);
        if (event.data?.type === 'unread-releases') document.body.dataset.releaseCount = String(event.data.count);
      });
    });
    await page.getByRole('button', { name: 'Помощь' }).click();
    await page.getByRole('menuitem', { name: 'Мои обращения' }).click();
    const frame = await widgetFrame(page, '/ru/embed/tickets');
    const list = frame.getByTestId('widget-tickets');
    await expect(list).toContainText('Первая строка');
    await expect(page.locator('body')).toHaveAttribute('data-preview-count', '1');
    await expect(page.locator('body')).toHaveAttribute('data-release-count', '2');
    try {
      if (after401) await list.getByRole('button', { name: 'Показать ещё' }).click();
      else await page.clock.fastForward(32_000);
      await expect.poll(() => exchanges).toBe(2);
      if (!after401) {
        await expect(list).toBeVisible();
        await page.clock.fastForward(60_000);
        await expect(frame.locator('[data-widget-status="expired"]')).toBeVisible();
      }
      await expect(list).toBeHidden();
      await expect(page.locator('body')).toHaveAttribute('data-preview-count', '0');
      await expect(page.locator('body')).toHaveAttribute('data-release-count', '0');
    } finally {
      resume.resolve();
    }
    if (after401) {
      await expect(list).toContainText('После продления');
      await expect(list).toContainText('Первая строка');
      await expect(page.locator('body')).toHaveAttribute('data-release-count', '5');
      await expect(frame.getByRole('button', { name: /\(5\)/ })).toBeVisible();
      expect(pages).toBe(3);
    }
  });
}

test('SRCH1-R7: приложение не показывает промежуточный контекст и скрывает прежний до окончания обмена', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'страница приложения');
  const pending = new Map(['start', 'second', 'third'].map(key => [key, Promise.withResolvers<void>()]));
  const exchanges: string[] = [];
  const accessed: string[] = [];
  await page.route('**/api/embed/session', async route => {
    const key = route.request().postDataJSON().contextToken as string;
    exchanges.push(key);
    await pending.get(key)!.promise;
    await route.fulfill({ json: { embedToken: stubToken(key, true), expiresIn: 900, chatEnabled: false } });
  });
  await page.route(/\/api\/embed\/(tickets|whats-new|unread)\b/, route => {
    const key = [...pending.keys()].find(org => route.request().headers().authorization === 'Bearer ' + stubToken(org, true))!;
    accessed.push(key);
    return route.fulfill({ json: { unread: 1, items: [row(11, 'Список ' + key)], nextCursor: null } });
  });
  const change = async (key: string) => {
    await page.evaluate(next => { location.hash = 'ctx=' + next; }, key);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
  };
  const list = page.getByTestId('widget-tickets');
  try {
    await page.goto('/ru/m/report?mode=ticket#ctx=start');
    await expect.poll(() => exchanges).toEqual(['start']);
    await change('second');
    pending.get('start')!.resolve();
    await expect.poll(() => exchanges).toEqual(['start', 'second']);
    await expect(page.locator('[data-widget-status="waiting"]')).toBeVisible();
    pending.get('second')!.resolve();
    await expect(list).toContainText('Список second');
    expect(accessed).not.toContain('start');
    await change('third');
    await expect.poll(() => exchanges.at(-1)).toBe('third');
    await expect(list).toHaveCount(0);
    pending.get('third')!.resolve();
    await expect(list).toContainText('Список third');
  } finally {
    for (const gate of pending.values()) gate.resolve();
  }
});

test('SRCH1: смена организации сбрасывает список, курсор и позднюю страницу, отзыв доступа скрывает строки', async ({ page }, info) => {
  const mobile = info.project.name === 'phone';
  const first = stubToken('one', mobile);
  const second = stubToken('two', mobile);
  const late = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const requests: (string | null)[] = [];
  await page.route('**/api/embed/session', route => route.fulfill({
    json: { embedToken: route.request().postDataJSON().contextToken === 'switch' ? second : first, expiresIn: 900, chatEnabled: false },
  }));
  await page.route('**/api/embed/whats-new?count=1', route => route.fulfill({
    json: { unread: route.request().headers().authorization === 'Bearer ' + second ? 3 : 7 },
  }));
  await page.route('**/api/embed/replies', route => route.fulfill({ json: { count: 0, number: null, text: null } }));
  await page.route('**/api/embed/unread', route => route.fulfill({ json: { unread: 0 } }));
  await page.route(/\/api\/embed\/tickets(?:\?|$)/, async route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    if (route.request().headers().authorization === 'Bearer ' + second) {
      requests.push(cursor);
      return cursor ? route.fulfill({ status: 403, headers: { 'X-Hub-Embed-Session': 'denied' } }) : route.fulfill({ json: { items: [row(12, 'Новая организация')], nextCursor: 'new' } });
    }
    if (!cursor) return route.fulfill({ json: { items: [row(10, 'Прежняя организация')], nextCursor: 'old' } });
    started.resolve();
    await late.promise;
    return route.fulfill({ json: { items: [row(11, 'Опоздавшая строка')], nextCursor: 'old-next' } });
  });

  if (mobile) await page.goto('/ru/m/report?mode=ticket#ctx=start');
  else {
    await openHost(page, { key: await useMockContextKeys(), persona: widgetPersona() });
    await page.getByRole('button', { name: 'Помощь' }).click();
    await page.getByRole('menuitem', { name: 'Мои обращения' }).click();
  }
  const frame = mobile ? page.mainFrame() : await widgetFrame(page, '/ru/embed/tickets');
  const list = frame.getByTestId('widget-tickets');
  const more = list.getByRole('button', { name: 'Показать ещё' });
  await expect(list).toContainText('Прежняя организация');
  await expect(frame.getByRole('button', { name: /\(7\)/ })).toBeVisible();
  await more.click();
  await started.promise;
  try {
    if (mobile) await page.evaluate(() => { location.hash = 'ctx=switch'; });
    else await (await frame.frameElement()).evaluate((el, hub) =>
      (el as HTMLIFrameElement).contentWindow!.postMessage({ hub: 1, type: 'token', token: 'switch' }, hub), HUB);
    await expect(list).toContainText('Новая организация');
    await expect(frame.getByRole('button', { name: /\(3\)/ })).toBeVisible();
    await expect(frame.getByRole('button', { name: /\(7\)/ })).toHaveCount(0);
  } finally {
    late.resolve();
  }
  await expect(list).not.toContainText(/Прежняя организация|Опоздавшая строка/);
  await more.click();
  await expect(frame.locator('[data-widget-status="denied"]')).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(requests).toEqual([null, 'new']);
});

test('после отправки: мои обращения, страница обращения с ответом поддержки, без внутренней заметки', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'экран один на всех ширинах, телефон проверяет /m/report');
  const key = await useMockContextKeys();
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const frame = await widgetFrame(page, '/ru/embed/report');
  await frame.getByLabel('Что вы делали перед ошибкой?').fill('Не печатается накладная из заказа');
  await frame.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(frame.getByTestId('widget-created')).toBeVisible();
  // Подтверждение со сроком первого ответа из расчёта сроков (UX6, К12; образец 8.13).
  await expect(frame.getByTestId('widget-created')).toContainText(/создано\. (Ответим до: .+\d\d:\d\d\.|Ответим в рабочее время\.)/);
  const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);

  // Ответ поддержки с разметкой и внутренняя заметка в базе: клиенту видна только первая.
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  await dbRows(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal)
     select $1, $2, s.user_id, 'staff', v.body, v.internal from (select user_id from hdu_staff limit 1) s,
       (values ('Проверьте **формат бумаги**:\n\n- A4\n- A5', false), ('Внутренняя заметка виджета', true)) as v(body, internal)`,
    [ticket?.org_id, ticket?.ticket_id],
  );

  await frame.getByRole('button', { name: 'Открыть мои обращения' }).click();
  await expect(frame.getByTestId('widget-ticket')).toBeVisible();
  expect(frame.url()).toMatch(new RegExp(`/ru/embed/tickets/${number}\\?key=${key}&origin=`));
  // Текст с форматированием, как в кабинете (UX6, К9): выделение и список, а не звёздочки.
  const support = frame.locator('[data-author="support"]');
  await expect(support).toContainText('Поддержка Smartup');
  await expect(support.locator('strong')).toHaveText('формат бумаги');
  await expect(support.locator('li')).toHaveText(['A4', 'A5']);
  await expect(support).not.toContainText('**');
  // У сообщения дата и время в подписи над пузырём (U2-7д).
  await expect(support.locator('article > div').first()).toContainText(/\d\d:\d\d/);
  await expect(frame.getByText('Внутренняя заметка виджета')).toHaveCount(0);

  // Черновик ответа не теряется при уходе с экрана (UX6, К9).
  await frame.getByLabel('Ответ').fill('Черновик ответа из виджета');
  await frame.getByRole('button', { name: 'Мои обращения' }).click();
  await expect(frame.getByTestId('widget-tickets')).toContainText(`SUP-${number}`);
  // У строки списка дата изменения (UX6, К8).
  await expect(frame.getByTestId('widget-tickets')).toContainText(/Изменено .*\d\d:\d\d/);
  await frame.getByRole('button', { name: new RegExp(`SUP-${number}`) }).click();
  await expect(frame.getByLabel('Ответ')).toHaveValue('Черновик ответа из виджета');

  await frame.getByLabel('Ответ').fill('Формат A4, всё равно не печатается');
  await frame.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(frame.getByText('Формат A4, всё равно не печатается')).toBeVisible();
  // Ответ ушёл: черновик снят.
  await expect(frame.getByLabel('Ответ')).toHaveValue('');

  // Вкладка "Мои обращения": переход внутри фрейма, токен в памяти сохранился.
  await frame.getByRole('button', { name: 'Мои обращения' }).click();
  await expect(frame.getByTestId('widget-tickets')).toContainText(`SUP-${number}`);
  await expect(frame.getByRole('link', { name: 'Открыть в портале' })).toHaveCount(0);
});

type Published = { article_id: string; article_number: number; title: string };
const AI_SOLUTION_TITLE = 'Накладная печатается пустым листом: формат бумаги';
const publishedForClients = () =>
  dbRows<Published>(`select article_id, article_number, title from hdk_published where audience = 'clients' and locale = 'ru' and title = $1 limit 1`, [AI_SOLUTION_TITLE]).then((rows) => rows[0]);

/** Опубликованное решение для клиентов: на свежей базе его публикует сотрудник второй линии через редактор. */
async function clientSolution(browser: Browser): Promise<Published> {
  const found = await publishedForClients();
  if (found) return found;
  await dbRows(`insert into hdr_product_modules (code, name) values ('e2e-widget-ai', '{"ru": "Печать (виджет AI)", "uz": "Chop etish (vidjet AI)", "en": "Printing (widget AI)"}') on conflict (code) do nothing`);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(AI_SOLUTION_TITLE);
  await page.getByLabel('Модуль').selectOption({ label: 'Печать (виджет AI)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const editor = page.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Накладная выходит пустым листом, если выбран другой формат бумаги.');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.type('Откройте настройки печати и выберите формат бумаги по размеру листа');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(page, Number(/solutions\/(\d+)/.exec(page.url())?.[1]));
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await context.close();
  const published = await publishedForClients();
  if (!published) throw new Error('решение для теста виджета не опубликовано');
  return published;
}

// Волна 7, T1 (FR-AI-08, раздел 8.6 ТЗ): ответ AI-помощника в виджете показан видом Теза, а не как "Поддержка Smartup".
test('ответ AI-помощника в виджете: Тез, "Ответ подготовлен AI", кнопки; "Нужен сотрудник" передаёт обращение', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  test.skip(info.project.name !== 'desktop', 'экран один на всех ширинах, телефон проверяет /m/report');
  const key = await useMockContextKeys();
  await openHost(page, { key, persona: widgetPersona() });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const frame = await widgetFrame(page, '/ru/embed/report');
  await frame.getByLabel('Что вы делали перед ошибкой?').fill('Накладная печатается пустым листом');
  await frame.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(frame.getByTestId('widget-created')).toBeVisible();
  const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-created').textContent()) ?? '')?.[1]);

  // Опубликованное решение для клиентов и ответ помощника им: строку пишет система, как задача первой линии.
  const solution = await clientSolution(browser);
  const [ticket] = await dbRows<{ ticket_id: string; org_id: string }>(`select ticket_id, org_id from hdt_tickets where number = $1`, [number]);
  const payload = JSON.stringify({ kind: 'answer', introId: 'likely_solution', articleId: solution.article_id, articleNumber: Number(solution.article_number), locale: 'ru' });
  if (!/^[0-9a-f-]{36}$/.test(ticket!.ticket_id) || !/^[0-9a-f-]{36}$/.test(ticket!.org_id) || payload.includes("'")) throw new Error('неожиданные данные набора');
  await dbRows(
    `begin; select set_config('app.actor_type', 'system', true);
     insert into hdt_ticket_messages (org_id, ticket_id, author_type, body, ai_payload) values ('${ticket!.org_id}', '${ticket!.ticket_id}', 'ai', 'Тез', '${payload}'::jsonb);
     update hdt_tickets set ai_state = 'active', ai_reply_count = 1, status = 'waiting_customer' where ticket_id = '${ticket!.ticket_id}';
     commit;`,
  );

  await frame.getByRole('button', { name: 'Открыть мои обращения' }).click();
  const message = frame.getByTestId('tez-message');
  await expect(message).toBeVisible();
  await expect(message).toHaveAttribute('data-author', 'ai');
  await expect(message).toContainText('Тез · AI-ассистент');
  await expect(message).toContainText('Ответ подготовлен AI');
  await expect(message).toContainText(solution.title);
  await expect(message.locator('[data-tez] img').first()).toBeAttached();
  // Ответ помощника не подписан поддержкой.
  await expect(frame.locator('[data-author="support"]')).toHaveCount(0);
  const actions = message.getByTestId('tez-actions');
  for (const name of ['Помогло', 'Не помогло', 'Нужен сотрудник']) await expect(actions.getByRole('button', { name, exact: true })).toBeVisible();

  await actions.getByRole('button', { name: 'Нужен сотрудник', exact: true }).click();
  // Передача: сообщение помощника о передаче, кнопок больше нет, обращение у сотрудников.
  // Точное совпадение: невидимая область объявлений говорит "Тез передал обращение сотруднику." (HDA2, У3).
  await expect(frame.getByText('Передал обращение сотруднику.', { exact: true })).toBeVisible();
  await expect(frame.getByTestId('tez-actions')).toHaveCount(0);
  expect((await dbRows<{ ai_state: string; ai_handoff_reason: string }>(`select ai_state, ai_handoff_reason from hdt_tickets where number = $1`, [number]))[0]).toEqual({ ai_state: 'handed_off', ai_handoff_reason: 'customer_request' });
});
