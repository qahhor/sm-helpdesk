import { type Browser, expect, type Page, type Request, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { applyStatusNow } from './helpers/ticket-page';

// Быстрые действия на странице обращения (план IMP2, решения 3 и 4). Служебные запросы страницы и оболочки рабочего
// места (присутствие, отметка просмотра, активность, непрочитанные, карточка звонка) идут обычными запросами к
// /api/agent/*, а не действиями сервера: Next выполняет действия одного клиента по одному, и служебное действие
// задерживало "Взять себе". Отказ действия ("обращение уже взял другой") показывается вместо итога.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');
const isAction = (request: Request) => request.method() === 'POST' && Boolean(request.headers()['next-action']);

async function userIdOf(key: 'l1' | 'care'): Promise<string> {
  const [row] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount(key).email]);
  if (!row) throw new Error(`нет сотрудника ${key}`);
  return row.id;
}

async function openTicket(browser: Browser, page: Page, title: string): Promise<number> {
  const number = await createClientTicket(browser, title);
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page).getByRole('button', { name: 'Взять себе' })).toBeVisible();
  return number;
}

test('открытие обращения: служебные запросы обычными запросами, ни одного действия сервера до нажатия', async ({ page, browser }) => {
  const actions: string[] = [];
  page.on('request', (request) => {
    if (isAction(request)) actions.push(request.url());
  });
  const presence = page.waitForResponse((r) => r.url().includes('/api/agent/presence') && r.request().method() === 'POST');
  const seen = page.waitForResponse((r) => r.url().includes('/api/agent/seen'));
  const activity = page.waitForResponse((r) => r.url().includes('/api/agent/activity'));
  const number = await openTicket(browser, page, 'IMP2: служебные запросы');
  expect((await presence).status()).toBe(200);
  expect((await seen).status()).toBe(204);
  expect(await (await activity).json()).toEqual({ alive: true });
  // Отметка просмотра записана в базе (UX-A-15).
  const l1 = await userIdOf('l1');
  await expect
    .poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdt_ticket_reads r join hdt_tickets t using (ticket_id) where t.number = $1 and r.user_id = $2`, [number, l1]))[0]?.n)
    .toBe(1);
  expect(actions).toEqual([]);
  // "Взять себе" уходит первым и единственным действием сервера.
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  // Итог виден по ответу действия, затем страница перечитывается: шапка с исполнителем, итог страницы вместо раннего.
  await expect(main(page).locator('[data-assignee]')).toContainText(staffAccount('l1').name);
  await expect(main(page).locator('[data-early-notice]')).toHaveCount(0);
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toHaveCount(1);
  await expect(main(page).getByRole('button', { name: 'Взять себе' })).toHaveCount(0);
  expect(actions).toHaveLength(1);
});

test('смена статуса: итог по ответу действия, затем страница с новым статусом и фокусом на итоге', async ({ page, browser }) => {
  const number = await openTicket(browser, page, 'IMP2: смена статуса');
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).locator('[data-assignee]')).toContainText(staffAccount('l1').name);
  const menu = main(page).locator('[data-menu="status"]');
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Ждём клиента', exact: true }).click();
  // Смена статуса уходит через 8 с с "Отменить" (решение 0384): "Применить сейчас" отправляет сразу.
  await expect(main(page).locator('[data-pending-action]')).toContainText('Статус изменится на «Ждём клиента» через 8 с.');
  await applyStatusNow(page);
  await expect(main(page).getByRole('status').filter({ hasText: 'Статус изменён' })).toBeVisible();
  await expect.poll(async () => (await dbRows<{ status: string }>(`select status from hdt_tickets where number = $1`, [number]))[0]?.status).toBe('waiting_customer');
  await expect(main(page).locator('[data-early-notice]')).toHaveCount(0);
  await expect(page.locator('[data-focus-notice]')).toBeFocused();
});

test('смена статуса: "Отменить" в течение 8 с, действие не уходит на сервер и статус прежний', async ({ page, browser }) => {
  const number = await openTicket(browser, page, 'U2: отмена смены статуса');
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).locator('[data-assignee]')).toContainText(staffAccount('l1').name);
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toBeVisible();
  const actions: string[] = [];
  page.on('request', (request) => {
    if (isAction(request)) actions.push(request.url());
  });
  const menu = main(page).locator('[data-menu="status"]');
  await menu.locator('summary').click();
  await menu.getByRole('button', { name: 'Ждём клиента', exact: true }).click();
  const pending = main(page).locator('[data-pending-action]');
  await expect(pending).toContainText('Клиент получит уведомление после этого.');
  await expect(pending.getByRole('button', { name: 'Отменить' })).toBeFocused();
  await pending.getByRole('button', { name: 'Отменить' }).click();
  await expect(main(page).locator('[data-pending-undone]')).toContainText('Смена статуса отменена.');
  // Срок прошёл: запроса не было, статус прежний.
  await page.waitForTimeout(9_000);
  expect(actions).toHaveLength(0);
  expect((await dbRows<{ status: string }>(`select status from hdt_tickets where number = $1`, [number]))[0]?.status).toBe('in_progress');
});

test('итог "Обращение у вас" переживает живое обновление сразу после действия и уходит при возврате (RD1 А5)', async ({ page, browser }) => {
  const number = await openTicket(browser, page, 'RD1: итог и живое обновление');
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await expect(main(page).locator('[data-early-notice]')).toHaveCount(0);
  const taken = main(page).getByRole('status').filter({ hasText: 'Обращение у вас' });
  await expect(taken).toHaveCount(1);
  // Обращение меняется вскоре после итога (клиент написал, фоновая задача): страница перечитывается по сигналу потока.
  const refreshed = page.waitForResponse((r) => r.url().includes(`/agent/tickets/SUP-${number}`) && Boolean(r.request().headers()['rsc']));
  await dbRows(`select pg_notify('hub_tickets', 't:' || ticket_id::text || ':a') from hdt_tickets where number = $1`, [number]);
  await (await refreshed).finished();
  await page.waitForTimeout(500);
  await expect(taken).toHaveCount(1);
  // Ушёл и вернулся: итог второй раз не показывается.
  await page.goto('/ru/agent/queues');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page).locator('[data-assignee]')).toContainText(staffAccount('l1').name);
  await expect(taken).toHaveCount(0);
});

test('обращение уже взял другой: вместо итога сообщение об ошибке с именем коллеги', async ({ page, browser }) => {
  const number = await openTicket(browser, page, 'IMP2: уже взял другой');
  const care = await userIdOf('care');
  // Коллега берёт обращение, пока действие идёт: запрос "Взять себе" придерживается до записи в базе.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/agent/tickets/SUP-${number}**`, async (route) => {
    if (isAction(route.request())) await held;
    await route.continue();
  });
  await main(page).getByRole('button', { name: 'Взять себе' }).click();
  await dbRows(`update hdt_tickets set assignee_id = $2, status = 'in_progress' where number = $1`, [number, care]);
  release();
  await expect(main(page).getByRole('alert')).toContainText(`Обращение уже взял ${staffAccount('care').name}`);
  await expect(main(page).getByRole('status').filter({ hasText: 'Обращение у вас' })).toHaveCount(0);
  await page.unroute(`**/agent/tickets/SUP-${number}**`);
});

test('присутствие: коллега на том же обращении виден по имени', async ({ page, browser }) => {
  const number = await openTicket(browser, page, 'IMP2: присутствие');
  const context = await browser.newContext({ storageState: storageStateOf('care') });
  const colleague = await context.newPage();
  await colleague.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(colleague.locator('[data-presence]')).toBeAttached();
  // Своя отметка коллеги приходит по сигналу потока "присутствие" или запасным опросом.
  await expect(page.locator('[data-presence]')).toContainText(`${staffAccount('care').name} открыл обращение`, { timeout: 15_000 });
  await context.close();
});

test('колокольчик: число непрочитанных обновляется обычным запросом при переходе между страницами', async ({ page }) => {
  const l1 = await userIdOf('l1');
  await page.goto('/ru/agent/queues');
  const bell = page.locator('[data-unread]').first();
  await expect(bell).toBeVisible();
  await dbRows(`insert into hdn_notifications (user_id, kind, payload) values ($1, 'ticket_reply', '{}')`, [l1]);
  const [{ n }] = await dbRows<{ n: number }>(`select count(*)::int as n from hdn_notifications where user_id = $1 and read_on is null`, [l1]);
  const unread = page.waitForResponse((r) => r.url().includes('/api/agent/unread'));
  // Переход без перезагрузки: раскладка не перерисовывается, число приходит запросом к /api/agent/unread.
  await bell.click();
  await expect(page).toHaveURL(/\/ru\/agent\/notifications$/);
  expect((await unread).status()).toBe(200);
  await expect(bell).toHaveAttribute('data-unread', String(n));
});
