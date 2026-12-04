import { expect as baseExpect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { blockThirdPartyCookies, contextTokenUrl, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

const title = 'Как заполнить новый заказ';
const expect = baseExpect.configure({ timeout: 30_000 });
const instruction = 'Выберите клиента и склад, добавьте товар и укажите количество.';
let key: string;
test.beforeEach(blockThirdPartyCookies);
test.beforeAll(async () => {
  key = await useMockContextKeys();
});

test('SK5: инструкция на экране заказа и обращение с тем же контекстом', async ({ page }, info) => {
  test.skip(!['desktop', 'phone'].includes(info.project.name));
  await openHost(page, { key, persona: widgetPersona() });
  const open = page.getByRole('button', { name: 'Справка по экрану' });
  if (info.project.name === 'phone') await open.tap();
  else await open.click();
  const frame = await widgetFrame(page, '/ru/embed/help');
  await expect(frame.getByRole('button', { name: 'Справка', exact: true })).toHaveAttribute('aria-current', 'page');
  const section = frame.getByRole('region', { name: 'Для этого экрана' });
  await section.getByRole('button', { name: title }).click();
  await expect(frame.getByRole('heading', { name: title })).toBeFocused();
  await expect(frame.getByText(instruction, { exact: true })).toBeVisible();
  expect(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await frame.getByRole('button', { name: 'Не помогло: сообщить о проблеме' }).click();
  await frame.getByLabel('Что вы делали перед ошибкой?').fill('Не удалось сохранить новый заказ после выбора склада');
  await frame.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(frame.getByTestId('widget-created')).toContainText(/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(await frame.getByTestId('widget-created').innerText())?.[1]);
  const [ticket] = await dbRows<{ context: Record<string, string>; source: string }>('select context, source from hdt_tickets where number = $1', [number]);
  expect(ticket).toMatchObject({ context: { moduleCode: 'trade', screen: 'trade.order' }, source: 'widget_web' });
  await test.info().attach('SK5', { body: `SUP-${number}, trade/trade.order`, contentType: 'text/plain' });
  await frame.getByRole('button', { name: 'Закрыть панель' }).click();
  await expect(open).toBeFocused();
});

test('клавиатура: вход через помощь, чтение, возврат к списку и закрытие', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await openHost(page, { key, persona: widgetPersona() });
  const menu = page.getByRole('button', { name: 'Помощь', exact: true });
  await menu.press('Enter');
  await page.keyboard.press('Enter');
  const frame = await widgetFrame(page, '/ru/embed/help');
  const card = frame.getByRole('button', { name: title });
  await card.press('Enter');
  await expect(frame.getByRole('heading', { name: title })).toBeFocused();
  await frame.getByRole('button', { name: 'К списку статей' }).press('Enter');
  await expect(card).toBeFocused();
  await card.press('Escape');
  await expect(menu).toBeFocused();
  for (const [label, path] of [['Сообщить о проблеме', 'report'], ['Мои обращения', 'tickets']] as const) {
    await menu.click();
    await page.getByRole('menuitem', { name: label }).click();
    const current = await widgetFrame(page, `/ru/embed/${path}`);
    await expect(current.locator('[data-widget-status="ready"]')).toBeVisible();
    await current.getByRole('button', { name: 'Закрыть панель' }).click();
    await expect(menu).toBeFocused();
  }
});

test('WebView открывает справку с контекстом и сохраняет его при обращении', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'phone');
  const response = await request.post(contextTokenUrl(widgetPersona(), 'android'));
  const { token } = (await response.json()) as { token: string };
  await page.goto(`/ru/m/report?mode=help&module=trade&form=trade.order#ctx=${token}`);
  await page.getByRole('button', { name: title }).click();
  await expect(page.getByText(instruction, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Не помогло: сообщить о проблеме' }).click();
  await page.getByLabel('Что вы делали перед ошибкой?').fill('Не сохранился заказ в приложении');
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page.getByTestId('widget-created')).toContainText(/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(await page.getByTestId('widget-created').innerText())?.[1]);
  const [ticket] = await dbRows('select context, source from hdt_tickets where number = $1', [number]);
  expect(ticket).toMatchObject({ context: { moduleCode: 'trade', screen: 'trade.order' }, source: 'widget_mobile' });
  expect(new URL(page.url()).hash).toBe('');
});

test('без токена панель не запрашивает справку, режим B открывает вход в портал', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.goto('/ru/embed/help');
  await expect(page.getByText('Эту страницу можно открыть только из Smartup.')).toBeVisible();
  await expect(page.getByRole('button', { name: title })).toHaveCount(0);
  await openHost(page, { key, persona: widgetPersona(), mode: 'b' });
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Справка по экрану' }).click();
  await expect(await popup).toHaveURL(/\/ru\/login\?next=/);
  expect(urls.filter((url) => url.includes('/api/embed/help'))).toEqual([]);
});
