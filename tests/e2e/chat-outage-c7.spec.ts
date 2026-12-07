import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Веха C7, поток Д (план C7, пункт 1; решение 0277): сообщение чата во время сбоя портала не теряется и не
// дублируется. Портал "лежит": POST /api/chat/messages отвечает 503 (так отвечает прокси перед упавшим порталом), затем
// сервер записывает сообщение, но ответ теряется. Клиент видит "Не отправлено", текст остаётся в поле; связь
// вернулась (событие online) - сообщение уходит само с тем же ключом клиента, у оператора оно ровно один раз.

test.beforeEach(blockThirdPartyCookies);

test('C7: чат в виджете во время сбоя портала - "Не отправлено", после восстановления сообщение у оператора один раз', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'панель виджета одна на всех ширинах');
  const key = await useMockContextKeys();
  const company = `Сбой E2E ${Date.now()}`;
  const persona = { ...widgetPersona(), company_id: String(8_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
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
      await route.fetch();
      phase = 'down';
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
  await expect(frame.locator('[data-unsent]')).toBeVisible();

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
