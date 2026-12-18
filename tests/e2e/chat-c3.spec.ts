import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { blockThirdPartyCookies, enableChatForCompany, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Веха C3, сценарий SC3 (ТЗ 19.12; план C3, задача 15): чат из виджета Smartup. Клиент пишет во вкладку "Чат",
// чат появляется у сотрудника в разделе "Чаты", сотрудник видит контекст экрана и отвечает, клиент получает ответ и
// "Поддержка Smartup печатает" без обновления страницы. Организация теста своя и с выключенной AI-обработкой: модель не
// вызывается, чат сразу у сотрудников (C-I10). Автоматическое назначение зависит от рабочего времени календаря:
// в рабочее время чат в "Мои", вне его в "Ждут ответа"; само распределение и молчание 10 минут проверяют
// интеграционные тесты live-assign.test.ts.

test.beforeEach(blockThirdPartyCookies);

test('SC3: чат из виджета, сотрудник видит его в разделе "Чаты" с контекстом экрана, ответ и "печатает" без обновления страницы', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'панель виджета одна на всех ширинах');
  const key = await useMockContextKeys();
  const company = `Чат E2E ${Date.now()}`;
  const persona = { ...widgetPersona(), company_id: String(7_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
  // Чат по умолчанию выключен (решение 0304): своей организации теста его включают до открытия виджета.
  await enableChatForCompany(persona.company_id, company);

  // Сотрудник первой линии выходит на линию в разделе "Чаты".
  const staffContext = await browser.newContext({ storageState: storageStateOf('l1') });
  const staff = await staffContext.newPage();
  await staff.goto('/ru/agent/chats');
  // Страница ожила: кнопки 'Сохранить' нет, выбор уходит сам.
  await expect(staff.getByRole('button', { name: 'Сохранить' })).toHaveCount(0);
  await staff.getByLabel('Моё состояние').selectOption('online');
  // Выбор сохраняется сразу (HDT2, И19).
  await expect(staff.locator('[data-availability-state]')).toHaveText('Сохранено');
  await expect(staff.getByLabel('Моё состояние')).toHaveValue('online');

  // Клиент открывает виджет на экране "Новый заказ": организация создаётся при обмене токена.
  await openHost(page, { key, persona, hints: { form: 'order_new', appVersion: '5.12.0' } });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const first = await widgetFrame(page, '/ru/embed/');
  await first.getByRole('button', { name: 'Чат', exact: true }).click();
  const frame = await widgetFrame(page, '/ru/embed/chat');
  await expect(frame.getByTestId('widget-chat-start')).toBeVisible();
  await expect.poll(async () => (await dbRows(`select 1 from hdu_organizations where name = $1`, [company])).length).toBe(1);
  await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);

  await frame.getByLabel('Сообщение').fill('Не могу добавить товар в заказ');
  await frame.getByRole('button', { name: 'Отправить' }).click();
  await expect(frame.getByTestId('widget-ticket')).toBeVisible();
  const number = Number(/SUP-(\d+)/.exec((await frame.getByTestId('widget-ticket').textContent()) ?? '')?.[1]);
  expect(number).toBeGreaterThan(0);
  const [ticket] = await dbRows<{ mode: string; source: string; screen: string | null }>(`select mode, source, context ->> 'screen' as screen from hdt_tickets where number = $1`, [number]);
  expect(ticket).toEqual({ mode: 'live', source: 'chat', screen: 'order_new' });

  // Чат виден сотруднику в разделе "Чаты" ("Мои" в рабочее время или "Ждут ответа" вне его).
  await staff.goto('/ru/agent/chats');
  await expect(staff.getByRole('link', { name: new RegExp(`SUP-${number}`) })).toBeVisible();
  // UX9. На телефоне номер, тема, состояние и ожидание читаются без прокрутки таблицы вбок.
  const original = staff.viewportSize();
  await staff.setViewportSize({ width: 360, height: 780 });
  const list = staff.locator('[data-chat-inbox]');
  await expect(list.locator(`[data-chat="${number}"]`)).toContainText('Не могу добавить товар в заказ');
  expect(await list.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  if (process.env.UX9_DIR) await staff.screenshot({ path: `${process.env.UX9_DIR}/chats-phone.png` });
  if (original) await staff.setViewportSize(original);
  await staff.getByRole('link', { name: new RegExp(`SUP-${number}`) }).click();
  await expect(staff).toHaveURL(new RegExp(`/ru/agent/tickets/SUP-${number}`));
  await expect(list.locator(`[data-chat="${number}"]`)).toHaveAttribute('aria-current', 'page');
  await expect(staff.getByText('Не могу добавить товар в заказ').first()).toBeVisible();

  // Сотрудник печатает ответ: клиент видит "Поддержка Smartup печатает", затем сам ответ без обновления страницы.
  const reply = staff.getByLabel('Текст ответа');
  await reply.fill('Проверьте, что товар есть в прайс-листе клиента');
  await expect(frame.getByText('Поддержка Smartup печатает')).toBeVisible({ timeout: 15_000 });
  await staff.getByRole('button', { name: 'Отправить', exact: true }).click();
  await expect(frame.getByText('Проверьте, что товар есть в прайс-листе клиента')).toBeVisible({ timeout: 10_000 });
  await expect(frame.locator('[data-author="support"]').first()).toContainText('Поддержка Smartup');
  await expect(list.locator(`[data-chat="${number}"]`)).toContainText('Проверьте, что товар есть в прайс-листе клиента');
  await staffContext.close();
});
