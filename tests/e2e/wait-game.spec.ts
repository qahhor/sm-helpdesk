import { expect, test } from '@playwright/test';
import { city, routePlan } from '../../src/ui/chat/wait-game/route';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, enableChatForCompany, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// План GAME1 (решение 0460): мини-игра, пока клиент ждёт ответа в живом чате. Клиент пишет во вкладку "Чат" виджета
// Smartup; через порог настройки в переписке приглашение, код игры до нажатия "Поиграть" не загружен, ход
// переносит товар, ответ сотрудника ставит игру на паузу с кнопками "К ответу" и "Доиграть". Тест включает игру
// для всего портала, поэтому идёт отдельным проектом после остальных (playwright.config.ts) и выключает её в конце.
// Приглашение обещает скорый ответ, поэтому выходит, только когда сотрудник в чате или на линии (решение 0462): тест
// ставит сотрудника L1 на линию и даёт ему чат, иначе в нерабочее время карточки нет.

async function l1Id(): Promise<string> {
  const [row] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l1').email]);
  if (!row) throw new Error('нет сотрудника l1');
  return row.id;
}

test.beforeEach(blockThirdPartyCookies);
test.afterAll(async () => {
  await dbRows(`delete from hdc_settings where code = 'chat.wait_game'`);
  await dbRows(`update hdt_agent_availability set status = 'offline' where user_id = $1`, [await l1Id()]);
});

test('На локальной витрине все семь игр открываются без обращения в поддержку', async ({ page }) => {
  await page.goto('/ru/games');
  await expect(page.locator('[data-wait-game-pick]')).toHaveCount(7);
  for (const id of ['sort', 'chess', 'delivery', 'memory', 'shop', 'maze', 'numbers']) {
    await page.locator(`[data-wait-game-pick="${id}"]`).click();
    await expect(page.locator(`[data-game-screen="${id}"] [data-wait-game-line]`)).toBeVisible();
    await page.locator('[data-games-menu]').click();
  }
  await page.getByRole('button', { name: 'Свернуть' }).click();
  await page.getByRole('button', { name: 'Поиграть' }).click();
  await expect(page.locator('[data-wait-game-pick]')).toHaveCount(7);
});

test('GAME1: приглашение через порог, игра грузится по кнопке, ход, пауза по ответу сотрудника', async ({ page, browser }) => {
  test.setTimeout(90_000);
  await dbRows(
    `insert into hdc_settings (code, value) values ('chat.wait_game', '{"enabled": true, "seconds": 10}'::jsonb)
     on conflict (code) do update set value = excluded.value`,
  );
  const key = await useMockContextKeys();
  const company = `Игра E2E ${Date.now()}`;
  const persona = { ...widgetPersona(), company_id: String(8_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
  await enableChatForCompany(persona.company_id, company);
  const chunks: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') chunks.push(request.url());
  });

  await openHost(page, { key, persona });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const first = await widgetFrame(page, '/ru/embed/');
  await first.getByRole('button', { name: 'Чат', exact: true }).click();
  const frame = await widgetFrame(page, '/ru/embed/chat');
  await expect.poll(async () => (await dbRows(`select 1 from hdu_organizations where name = $1`, [company])).length).toBe(1);
  // Без AI-обработки: чат сразу у сотрудников, Тез ответ не готовит.
  await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);
  await frame.getByLabel('Сообщение').fill('Заказы не выгружаются в 1С');
  await frame.getByRole('button', { name: 'Отправить' }).click();
  await expect(frame.getByTestId('widget-ticket')).toBeVisible();
  const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-ticket').textContent()) ?? '')?.[1]);
  const l1 = await l1Id();
  await dbRows(
    `insert into hdt_agent_availability (user_id, status, seen_on) values ($1, 'online', now())
     on conflict (user_id) do update set status = 'online', seen_on = now()`,
    [l1],
  );
  await dbRows(`update hdt_tickets set assignee_id = $2 where number = $1`, [number, l1]);
  // Назначение записью в базе не шлёт сигнал полосе чата: открываем чат заново, как после возврата во вкладку.
  await frame.goto(frame.url());

  // Через 10 секунд без ответа: одна карточка-приглашение; кода игры на странице ещё нет.
  const offer = frame.locator('[data-wait-game-offer]');
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await expect(offer).toContainText('Сотрудник скоро ответит');
  // Если сотрудник ушёл до начала игры, прежнее приглашение больше не обещает скорого ответа.
  let online = false;
  await page.route('**/api/chat/messages?state=1', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.ticket && !online) Object.assign(data.ticket, { staffOnline: false, assigned: false, waitGameAfter: null });
    await route.fulfill({ response, json: data });
  });
  await frame.locator('#widget-reply').fill('Уточнение');
  await frame.locator('[data-chat-composer] button[type="submit"]').click();
  await expect(offer).toHaveCount(0, { timeout: 15_000 });
  online = true;
  await frame.goto(frame.url());
  await expect(offer).toBeVisible({ timeout: 20_000 });
  const before = chunks.length;
  await offer.getByRole('button', { name: 'Поиграть' }).click();
  const game = frame.locator('[data-wait-game="playing"]');
  const gallery = game.locator('[data-games-menu]');
  const pick = (id: string) => game.locator(`[data-wait-game-pick="${id}"]`).click();
  await expect(game.locator('[data-wait-game-pick]')).toHaveCount(7);
  await pick('sort');
  await expect(game.getByRole('group', { name: 'Стеллаж' })).toBeVisible();
  expect(chunks.length).toBeGreaterThan(before);

  // Ход: выбрать полку с товаром и переложить на пустую.
  const shelves = game.locator('[data-shelf]');
  await expect(shelves).toHaveCount(6);
  await shelves.nth(0).click();
  await expect(shelves.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await shelves.nth(4).click();
  await expect(game.locator('[data-wait-game-moves]')).toHaveAttribute('data-wait-game-moves', '1');
  await expect(shelves.nth(4)).not.toHaveAttribute('aria-label', /пусто/);
  await game.getByRole('button', { name: 'Заказ дня' }).click();
  await expect(shelves).toHaveCount(7);
  await game.getByRole('button', { name: 'Подсказка' }).click();
  await expect(game.locator('[data-wait-game-line]')).toHaveText(/Переложите с полки/);
  await page.keyboard.press('Enter');
  await expect(game.locator('[data-wait-game-moves]')).toHaveText('Ходов: 1');
  await game.getByRole('button', { name: 'Уровни' }).click();
  await expect(shelves).toHaveCount(6);

  // Победа, переход между играми, покупка и возврат к открытой карточке.
  await gallery.click();
  await pick('delivery');
  const stops = city[0]!;
  for (const cell of routePlan(stops, [])) await game.locator(`[data-stop="${stops.indexOf(cell)}"]`).click();
  const wallet = game.locator('[data-wallet]');
  await expect(wallet).toHaveAttribute('data-wallet', '10');
  await gallery.click();
  await pick('memory');
  const cards = game.locator('[data-card]');
  await expect(cards).toHaveCount(12);
  await cards.first().click();
  await wallet.click();
  const flowers = game.locator('[data-decor="0"]');
  await flowers.click();
  await expect(flowers).toHaveAttribute('aria-pressed', 'true');
  await expect(wallet).toHaveAttribute('data-wallet', '5');
  await gallery.click();
  await pick('memory');
  await expect(cards.first()).toHaveAttribute('aria-pressed', 'true');
  await gallery.click();
  await pick('maze');
  await game.locator('[data-step="1"]').click();
  await page.keyboard.press('ArrowUp');
  await expect(wallet).toHaveAttribute('data-wallet', '10');
  await gallery.click();
  await pick('numbers');
  const products = game.locator('[data-price]');
  await expect(products).toHaveCount(6);
  await products.first().click();
  await expect(products.first()).toHaveAttribute('aria-pressed', 'true');
  await gallery.click();
  await pick('delivery');
  await expect(game.getByText(/Кратчайший путь найден/)).toBeVisible();
  await expect(wallet).toHaveAttribute('data-wallet', '10');
  await gallery.click();

  // Шахматы (решение 0461). Первая задача - мат в 1 ход (Лb5-b8).
  const beforeChess = chunks.length;
  await game.getByRole('button', { name: 'Шахматы' }).click();
  const board = game.getByRole('group', { name: 'Шахматная доска, белые внизу' });
  await expect(board).toBeVisible();
  expect(chunks.length).toBeGreaterThan(beforeChess);
  await expect(game.locator('[data-wait-game-puzzle]')).toHaveText('Задача 1 из 30');
  await board.getByRole('button', { name: 'b5, белая ладья' }).click();
  await board.locator('[data-square="b2"]').click();
  await expect(game.locator('[data-wait-game-line]')).toHaveText('Этот ход не ставит мат. Попробуйте другой.');
  await board.getByRole('button', { name: 'b5, белая ладья' }).click();
  await board.locator('[data-square="b8"]').click();
  await expect(game.locator('[data-wait-game-line]')).toHaveText('Мат! Задача решена.');
  await expect(game.getByText('Решено: 1')).toBeVisible();
  await game.getByRole('button', { name: 'Все задачи' }).click();
  await game.getByRole('button', { name: 'Задача 2 из 30', exact: true }).click();
  await game.getByRole('button', { name: 'Подсказка' }).click();
  await game.getByRole('button', { name: 'Показать ход' }).click();
  await page.keyboard.press('Enter');
  await expect(game.getByText('Решено: 2')).toBeVisible();
  await game.getByRole('button', { name: 'Партия', exact: true }).click();
  await board.locator('[data-square="e2"]').click();
  await board.locator('[data-square="e4"]').click();
  await game.getByRole('button', { name: 'Задачи', exact: true }).click();
  await game.getByRole('button', { name: 'Партия', exact: true }).click();
  await expect(game.getByText('Ход 2', { exact: true })).toBeVisible();
  await board.locator('[data-square="d2"]').click();
  await expect(board.locator('[data-square="d2"]')).toHaveAttribute('aria-pressed', 'true');
  await game.getByRole('button', { name: 'Задачи', exact: true }).click();
  await frame.goto(frame.url());
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await offer.getByRole('button', { name: 'Поиграть' }).click();
  await expect(game.locator('[data-wait-game-line]')).toHaveText('Мат! Задача решена.');
  await expect(game.locator('[data-wait-game-puzzle]')).toHaveText('Задача 2 из 30');
  // Назад к "Сборке заказа": партия на месте.
  await gallery.click();
  await game.getByRole('button', { name: 'Сборка заказа' }).click();
  await expect(game.getByRole('button', { name: 'Отменить ход' })).toBeEnabled();
  await expect(game.locator('[data-wait-game-moves]')).toHaveAttribute('data-wait-game-moves', '1');

  // Ответ сотрудника: пауза с текстом и кнопками, партия сохранена.
  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto(`/ru/agent/tickets/SUP-${number}`);
  await staff.getByLabel('Текст ответа').fill('Проверяем обмен с 1С');
  await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
  const pause = frame.locator('[data-wait-game="paused"]');
  await expect(pause.getByRole('alertdialog')).toBeVisible({ timeout: 15_000 });
  await expect(pause.getByRole('alertdialog')).toContainText('Пришёл ответ');
  await expect(pause.getByRole('button', { name: 'К ответу' })).toBeFocused();
  // Доска остаётся смонтированной. Воспроизводим старый обход паузы клавиатурой.
  await expect(pause.locator('[inert] [data-shelf]')).toHaveCount(6);
  await expect(pause.locator('[inert] [data-games-menu]')).toHaveCount(1);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    await expect(pause.locator('[inert] :focus')).toHaveCount(0);
  }
  await expect(pause.locator('[data-wait-game-moves]')).toHaveText('Ходов: 1');
  await pause.getByRole('button', { name: 'Доиграть' }).click();
  await expect(frame.locator('[data-wait-game="playing"] [data-wait-game-moves]')).toHaveAttribute('data-wait-game-moves', '1');
  await frame.getByRole('button', { name: 'Свернуть' }).click();
  await expect(frame.locator('[data-wait-game]')).toHaveCount(0);
  await expect(frame.getByText('Проверяем обмен с 1С')).toBeVisible();
  await staffContext.close();
});
