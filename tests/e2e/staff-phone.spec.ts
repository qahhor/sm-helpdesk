import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { chooseImpact } from './helpers/tickets';

// Рабочее место на телефоне (план CMP1-2, решение 0351; ТЗ UX-S-11): ниже 1024 px очередь карточками, а не таблицей
// шире экрана; у карточки видны приоритет, номер, тема, статус, срок и организация; цель нажатия не меньше 44 px.
// От 1024 px таблица, как раньше.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'ширина телефона');
});

async function clientTicket(browser: Browser, title: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(title);
  await chooseImpact(page);
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%'`);
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

const scrollWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test('очередь ниже 1024 px карточками, от 1024 px таблицей', async ({ browser }) => {
  const stamp = Date.now();
  const title = `Не проводится накладная на телефоне ${stamp}`;
  const number = await clientTicket(browser, title);
  const queue = `/ru/agent/queues?queue=new&q=${stamp}`;

  const phone = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await phone.newPage();
  await page.goto(queue);
  const cards = page.locator('[data-queue-cards]');
  await expect(cards).toBeVisible();
  await expect(page.locator('[data-queue-table]')).toBeHidden();
  const card = cards.locator(`[data-card="${number}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator('[data-card-priority]')).toBeVisible();
  const reference = card.getByRole('link', { name: `SUP-${number}`, exact: true });
  await expect(reference).toBeVisible();
  await expect(reference).toHaveAttribute('href', new RegExp(`/ru/agent/tickets/SUP-${number}(?:[?]|$)`));
  const preview = card.getByRole('link', { name: `Предпросмотр SUP-${number}`, exact: true });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(card.locator('[data-card-status]')).toBeVisible();
  await expect(card.locator('[data-card-sla]')).toBeVisible();
  await expect(card.locator('[data-card-org]')).toBeVisible();
  // Тема ведёт в обращение, цель нажатия не меньше 44 px.
  const open = card.getByRole('link', { name: title });
  const box = await open.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await scrollWidth(page)).toBeLessThanOrEqual(360);
  // Кнопки отбора на телефоне тоже не меньше 44 px.
  const show = await page.getByRole('button', { name: 'Показать' }).boundingBox();
  expect(show?.height ?? 0).toBeGreaterThanOrEqual(44);
  await open.click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}`));
  await phone.close();

  // 1023 px: ещё карточки; 1024 px: таблица.
  for (const [width, table] of [
    [1023, false],
    [1024, true],
  ] as const) {
    const context = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width, height: 800 } });
    const view = await context.newPage();
    await view.goto(queue);
    await expect(view.locator(table ? '[data-queue-table]' : '[data-queue-cards]')).toBeVisible();
    await expect(view.locator(table ? '[data-queue-cards]' : '[data-queue-table]')).toBeHidden();
    expect(await scrollWidth(view)).toBeLessThanOrEqual(width);
    await context.close();
  }
});

test('обращение на 360 px: поле ответа у нижнего края без прокрутки, файлы и канал под кнопкой', async ({ browser }) => {
  const number = await clientTicket(browser, `Отчёт по дебиторке на телефоне ${Date.now()}`);
  // У нового обращения есть описание, но ещё нет сообщений, которые можно размножить.
  // Берём автора из обращения и проверяем длину ленты до прокрутки.
  await dbRows(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source)
     select t.org_id, t.ticket_id, t.author_id, 'client', t.title || ' ' || g, t.source
     from hdt_tickets t cross join generate_series(1, 12) g where t.number = $1`,
    [number],
  );
  const context = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const field = page.getByRole('textbox', { name: 'Текст ответа' });
  await expect(page.locator('[data-timeline] [data-side="client"]')).toHaveCount(13);
  await expect(field).toBeInViewport();
  await expect(page.locator('[data-composer-dock]')).toHaveCSS('position', 'sticky');
  await expect(page.locator('[data-composer-dock]').getByRole('button', { name: 'Отправить', exact: true })).toBeInViewport({ ratio: 1 });
  // Действия шапки: одно касание, цель не меньше 44 px.
  const take = await page.getByRole('button', { name: 'Взять себе' }).boundingBox();
  expect(take?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Файлы, канал и "ждём клиента" свёрнуты под кнопкой.
  const extras = page.locator('[data-composer-extras]');
  await expect(extras).toBeHidden();
  await page.getByRole('button', { name: 'Файлы и канал' }).click();
  await expect(extras).toBeVisible();
  await expect(page.getByRole('button', { name: 'Файлы и канал' })).toHaveAttribute('aria-expanded', 'true');
  // Отступ прокрутки на высоту поля стоит только у элементов над полем (решение 0575, пункт 17): касание самого поля
  // страницу не сдвигает.
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const scrolled = await page.evaluate(() => window.scrollY);
  await expect(field).toBeInViewport({ ratio: 1 });
  await field.tap();
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  // После прокрутки к началу переписки поле ответа остаётся на экране.
  await page.mouse.wheel(0, -5000);
  await expect(field).toBeInViewport();
  expect(await scrollWidth(page)).toBeLessThanOrEqual(360);
  await context.close();
});

test('приложение: манифест на языке страницы, сервис-воркер только в рабочем месте, в кеше нет данных', async ({ browser }) => {
  const number = await clientTicket(browser, `Выгрузка в 1С на телефоне ${Date.now()}`);
  // Остальные наборы идут без сервис-воркера (playwright.config.ts): здесь он включён.
  const context = await browser.newContext({ storageState: storageStateOf('l1'), viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  const page = await context.newPage();
  await page.goto('/ru/agent/queues?queue=mine');
  // Манифест: ссылка в странице, область и старт внутри /ru/agent/.
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('/ru/agent/app.webmanifest');
  const manifest = (await (await page.request.get(href ?? '')).json()) as { scope: string; start_url: string; icons: { src: string }[] };
  expect(manifest.scope).toBe('/ru/agent');
  expect(manifest.start_url).toBe('/ru/agent/queues?queue=mine');
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status()).toBe(200);
  // Сервис-воркер с областью рабочего места.
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe('/ru/agent');
  // Работа под управлением сервис-воркера: очередь, обращение, уведомления.
  for (const path of ['/ru/agent', `/ru/agent/tickets/SUP-${number}`, '/ru/agent/notifications', '/ru/agent/queues?queue=mine'])
    await page.goto(path);
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const key of await caches.keys()) for (const request of await (await caches.open(key)).keys()) urls.push(new URL(request.url).pathname);
    return urls;
  });
  expect(cached.length).toBeGreaterThan(0);
  for (const path of cached) expect(path, path).toMatch(/^\/(?:_next\/static|brand)\//);
  await context.close();

  // У клиента сервис-воркера нет.
  const client = await browser.newContext({ storageState: CLIENT_STATE, viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  const clientPage = await client.newPage();
  await clientPage.goto('/ru/tickets');
  await expect(clientPage.locator('link[rel="manifest"]')).toHaveCount(0);
  expect(await clientPage.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  await client.close();
});

test('P1 с телефона: ссылка из сообщения дежурным, вход, взять себе, ответ', async ({ browser }) => {
  // Обращение P1: так его увидит дежурный в служебном Telegram (FR-SLA-07); ссылка ведёт на /ru/agent/tickets/SUP-N.
  const number = await clientTicket(browser, `Не открывается мобильное приложение у агентов ${Date.now()}`);
  await dbRows(`update hdt_tickets set priority = 'p1' where number = ${number}`);
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const started = Date.now();
  // Сессии нет (истёк срок бездействия): вход и возврат в то же обращение.
  await signInStaff(page, staffAccount('l1'), { startAt: `/ru/agent/tickets/SUP-${number}` });
  await expect(page).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}`));
  // Касание 1: взять себе.
  await page.getByRole('button', { name: 'Взять себе' }).tap();
  // Итог виден по ответу действия, затем страница перечитывается (решение 0321): ждём перечитанную шапку.
  await expect(page.locator('[data-assignee]')).toContainText(staffAccount('l1').name);
  await expect(page.locator('[data-early-notice]')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Обращение у вас' })).toHaveCount(1);
  // Касание 2: поле ответа уже на экране.
  const field = page.getByRole('textbox', { name: 'Текст ответа' });
  await expect(field).toBeInViewport();
  await field.tap();
  const reply = 'Здравствуйте! Проверяем, ответим в течение 15 минут.';
  await field.fill(reply);
  await expect(field).toHaveValue(reply);
  // Касания 3 и 4: отправить и подтвердить.
  await page.locator('[data-composer-dock]').getByRole('button', { name: 'Отправить', exact: true }).tap();
  await page.locator('[data-reply-confirm]').getByRole('button', { name: 'Отправить' }).tap();
  await expect(page.getByText('Ответ отправлен')).toBeVisible();
  const rows = await dbRows<{ count: string }>(`select count(*)::text as count from hdt_ticket_messages m join hdt_tickets t on t.ticket_id = m.ticket_id where t.number = ${number} and m.author_type = 'staff' and not m.is_internal`);
  expect(Number(rows[0]?.count)).toBe(1);
  test.info().annotations.push({ type: 'p1-phone-ms', description: String(Date.now() - started) });
  await context.close();
});
