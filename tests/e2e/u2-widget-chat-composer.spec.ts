import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { blockThirdPartyCookies, enableChatForCompany, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Находка треда UI/UX 13.12 (решение 0389 п.17): поле ответа во вкладке "Чат" виджета занимало около 340 px
// (поле на четыре строки, рамка файлов с подсказкой о размерах, кнопка во всю ширину), на телефоне над ним
// оставалась полоска переписки. Теперь поле в одну строку между значком файла и "Отправить", подсказка о размерах
// появляется только после выбора файла.

test.beforeEach(blockThirdPartyCookies);

test('чат виджета на телефоне: поле ответа одной строкой, подсказка о файлах после выбора файла', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'раскладка телефона');
  test.setTimeout(120_000);
  const key = await useMockContextKeys();
  const company = `Поле чата E2E ${Date.now()}`;
  const persona = { ...widgetPersona(), company_id: String(8_000_000 + Math.floor(Math.random() * 1_000_000)), company_name: company };
  await enableChatForCompany(persona.company_id, company);
  await openHost(page, { key, persona });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const first = await widgetFrame(page, '/ru/embed/');
  await first.getByRole('button', { name: 'Чат', exact: true }).click();
  const frame = await widgetFrame(page, '/ru/embed/chat');
  await expect.poll(async () => (await dbRows(`select 1 from hdu_organizations where name = $1`, [company])).length).toBe(1);
  await dbRows(`update hdu_organizations set is_ai_enabled = false where name = $1`, [company]);
  await frame.getByLabel('Сообщение').fill('Не печатается накладная');
  await frame.getByRole('button', { name: 'Отправить' }).click();
  await expect(frame.getByTestId('widget-ticket')).toBeVisible();

  const composer = frame.locator('[data-chat-composer]');
  await expect(composer).toBeVisible();
  const attach = composer.getByRole('button', { name: 'Файл или скриншот' });
  await expect(attach).toBeVisible();
  await expect(composer.getByText('До 10 файлов')).toHaveCount(0);
  const box = await composer.boundingBox();
  expect(box?.height ?? 0).toBeLessThanOrEqual(100);
  // Значок файла, поле и "Отправить" в одной строке.
  const [a, field, send] = await Promise.all([attach.boundingBox(), composer.getByRole('textbox').boundingBox(), composer.getByRole('button', { name: 'Отправить' }).boundingBox()]);
  for (const other of [field, send]) expect(Math.abs((other?.y ?? 0) + (other?.height ?? 0) - ((a?.y ?? 0) + (a?.height ?? 0)))).toBeLessThanOrEqual(1);

  // Поле растёт по вводу, но не выше 160 px.
  await composer.getByRole('textbox').fill(Array.from({ length: 20 }, (_, i) => `Строка ${i + 1}`).join('\n'));
  const grown = await composer.getByRole('textbox').boundingBox();
  expect(grown?.height ?? 0).toBeGreaterThan(field?.height ?? 0);
  expect(grown?.height ?? 0).toBeLessThanOrEqual(161);

  await composer.locator('input[type="file"]').setInputFiles({ name: 'screen.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
  await expect(composer.getByText('screen.png')).toBeVisible();
  await expect(composer.getByText(/До 10 файлов/)).toBeVisible();
});
