import { expect, test } from '@playwright/test';
import { city, routePlan } from '../../src/ui/chat/wait-game/route';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, enableChatForCompany, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// План GAME1 (решение 0460): мини-игра, пока клиент ждёт ответа в живом чате. Клиент пишет во вкладку "Чат" виджета
// Smartup; через порог настройки в переписке приглашение, код игры до нажатия "Поиграть" не загружен, ход
// переносит товар, ответ сотрудника виден на паузе с кнопками "Ответить" и "Продолжить игру". Тест включает игру
// для всего портала, поэтому идёт отдельным проектом после остальных (playwright.config.ts) и выключает её в конце.
// Приглашение обещает скорый ответ, поэтому выходит, только когда сотрудник в чате или на линии (решение 0462): тест
// ставит сотрудника L1 на линию и даёт ему чат, иначе в нерабочее время карточки нет.

async function l1Id(): Promise<string> {
  const [row] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l1').email]);
  if (!row) throw new Error('нет сотрудника l1');
  return row.id;
}

// Два сценария делят настройку портала. В разных процессах завершение витрины
// выключало игру в соседнем чате раньше порога приглашения.
test.describe.configure({ mode: 'default' });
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
  test.setTimeout(120_000);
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
  // Длинная переписка: после отправки поля ответа и приглашения должны быть рядом без ручной прокрутки.
  await frame.getByLabel('Сообщение').fill('Заказы не выгружаются в 1С.\n' + 'Повторная выгрузка тоже не помогла.\n'.repeat(24));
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

  // Читаем последнее сообщение. После этого не прокручиваем чат для поиска карточки.
  await expect(frame.locator('#widget-reply')).toBeVisible();
  await frame.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await frame.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  // Через 10 секунд без ответа: одна карточка-приглашение; кода игры на странице ещё нет.
  const offer = frame.locator('[data-wait-game-offer]');
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await expect(offer).toContainText('Сотрудник скоро ответит');
  const field = frame.locator('#widget-reply');
  const checkPosition = async () => {
    await expect(offer).toBeInViewport({ ratio: 1 });
    await expect(field).toBeInViewport({ ratio: 1 });
    const card = await offer.boundingBox();
    const input = await field.boundingBox();
    if (!card || !input) throw new Error('Не видно приглашения или поля ответа');
    const gap = input.y - (card.y + card.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(24);
  };
  // Панель не закрывает конец переписки, если клиент до появления карточки был внизу.
  const atEnd = () => frame.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY <= 1);
  await checkPosition();
  await expect.poll(atEnd).toBe(true);
  await page.setViewportSize({ width: 360, height: 640 });
  await checkPosition();
  await page.setViewportSize({ width: 1280, height: 800 });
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
  await checkPosition();
  const last = await frame.getByText('Уточнение', { exact: true }).boundingBox();
  const invitation = await offer.boundingBox();
  if (!last || !invitation) throw new Error('Не видно последнего сообщения или приглашения');
  expect(last.y + last.height).toBeLessThanOrEqual(invitation.y);
  const before = chunks.length;
  await offer.getByRole('button', { name: 'Поиграть' }).click();
  const game = frame.locator('[data-wait-game="playing"]');
  const gallery = game.locator('[data-games-menu]');
  const pick = (id: string) => game.locator(`[data-wait-game-pick="${id}"]`).click();
  await expect(game.locator('[data-wait-game-pick]')).toHaveCount(7);
  await expect(field).toBeInViewport({ ratio: 1 });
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
  const reply = 'Проверяем обмен с 1С.\nУточните, пожалуйста, номер заказа.';
  await staff.getByLabel('Текст ответа').fill(reply);
  await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
  const pause = frame.locator('[data-wait-game="paused"]');
  await expect(pause.getByRole('alertdialog')).toBeVisible({ timeout: 15_000 });
  await expect(pause.getByRole('alertdialog')).toContainText('Пришёл ответ');
  const dialog = pause.getByRole('alertdialog');
  const answer = dialog.getByRole('button', { name: 'Ответить', exact: true });
  const resume = dialog.getByRole('button', { name: 'Продолжить игру' });
  await expect(dialog).toContainText(reply);
  const count = dialog.locator('[data-game-new]');
  await expect(count).toHaveAttribute('data-game-new', '1');
  await expect(answer).toBeFocused();
  // Доска остаётся смонтированной. Воспроизводим старый обход паузы клавиатурой.
  await expect(pause.locator('[inert] [data-shelf]')).toHaveCount(6);
  await expect(pause.locator('[inert] [data-games-menu]')).toHaveCount(1);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    await expect(pause.locator('[inert] :focus')).toHaveCount(0);
  }
  await expect(pause.locator('[data-wait-game-moves]')).toHaveText('Ходов: 1');
  await page.setViewportSize({ width: 360, height: 640 });
  await field.fill('Заказ 42');
  await answer.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Заказ 42');
  await frame.locator('[data-chat-composer] button[type="submit"]').click();
  await expect(dialog.getByText('Заказ 42', { exact: true })).toBeVisible();
  await expect(count).toHaveAttribute('data-game-new', '1');
  await expect(dialog).toContainText(reply);
  await resume.click();
  await expect(frame.locator('[data-wait-game="playing"] [data-wait-game-moves]')).toHaveAttribute('data-wait-game-moves', '1');
  // Длинное сообщение прокручивается в карточке. На узком экране обе кнопки остаются под рукой.
  const detail = 'Заказ найден. ' + 'Уточняем время доставки. '.repeat(45) + 'Мы напишем вам сюда.';
  await staff.reload();
  await staff.getByLabel('Текст ответа').fill(detail);
  await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(dialog).toContainText(detail, { timeout: 15_000 });
  await expect(count).toHaveAttribute('data-game-new', '1');
  await expect(dialog).not.toContainText(reply);
  await expect(answer).toBeInViewport({ ratio: 1 });
  await expect(resume).toBeInViewport({ ratio: 1 });
  const preview = dialog.locator('#wait-game-reply-text');
  expect(await preview.evaluate((node) => node.scrollHeight > node.clientHeight && node.scrollWidth <= node.clientWidth)).toBe(true);
  // Смотрим середину длинного ответа. Следующие две реплики не перебивают чтение и набор текста.
  await preview.evaluate((el) => { el.scrollTop = 90; });
  await answer.click();
  await field.fill('Мой черновик');
  for (const [index, text] of ['Осталось проверить дом.', 'Улица прежняя?'].entries()) {
    await staff.reload();
    await staff.getByLabel('Текст ответа').fill(text);
    await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
    await expect(count).toHaveAttribute('data-game-new', String(index + 2), { timeout: 15_000 });
    await expect(dialog).toContainText(text);
    await expect(field).toHaveValue('Мой черновик');
    await expect(field).toBeFocused();
    expect(await preview.evaluate((el) => el.scrollTop)).toBeCloseTo(90, 0);
  }
  await expect(preview.locator('[data-game-author="support"]')).toHaveCount(3);
  await page.setViewportSize({ width: 320, height: 600 });
  const title = dialog.locator('#wait-game-reply');
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(resume).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 360, height: 640 });
  await count.click();
  await expect(dialog.getByText('Улица прежняя?')).toBeInViewport();
  await expect(dialog).toContainText(detail);
  await resume.click();
  await expect(game.locator('[data-wait-game-moves]')).toHaveAttribute('data-wait-game-moves', '1');
  // При повторном открытии длинной переписки видна последняя реплика.
  await game.getByRole('button', { name: 'Чат с поддержкой' }).click();
  await expect(dialog.getByText('Улица прежняя?')).toBeInViewport();
  await expect(count).toHaveAttribute('data-game-new', '0');
  await resume.click();
  // После открытия галереи и просмотра переписки продолжается последняя партия.
  // Сверяем в том числе незавершённый выбор, который не записывается в сохранение доски.
  for (const id of ['sort', 'chess', 'delivery', 'memory', 'shop', 'maze', 'numbers']) {
    if (id !== 'sort') {
      await gallery.click();
      await pick(id);
    }
    const screen = game.locator(`[data-game-screen="${id}"]`);
    await expect(screen.locator('[data-wait-game-line]')).toBeVisible();
    if (id === 'sort') await shelves.nth(4).click();
    const snapshot = () => screen.evaluate((node) => ({
      text: node.textContent,
      buttons: Array.from(node.querySelectorAll('button'), (button) =>
        [button.getAttribute('aria-label'), button.getAttribute('aria-pressed'), button.disabled]),
    }));
    const beforePause = await snapshot();
    await gallery.click();
    await expect(game.locator('[data-wait-game-pick]')).toHaveCount(7);
    await game.getByRole('button', { name: 'Чат с поддержкой' }).click();
    await expect(count).toHaveAttribute('data-game-new', '0');
    await resume.click();
    await expect(screen).toBeVisible();
    expect(await snapshot()).toEqual(beforePause);
  }
  await frame.getByRole('button', { name: 'Свернуть' }).click();
  await expect(frame.locator('[data-wait-game]')).toHaveCount(0);
  await expect(frame.getByText('Проверяем обмен с 1С.')).toBeVisible();
  await staffContext.close();
});
