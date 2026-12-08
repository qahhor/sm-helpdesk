import { expect, test } from '@playwright/test';
import { signInAsCustom, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { blockThirdPartyCookies, openHost, useMockContextKeys, widgetFrame, widgetPersona } from './helpers/widget';

// Настройка "чат включён для организации" (решение 0304). Новая организация работает без чата: в шапке кабинета нет
// значка, на главной нет кнопки, страница /chat объясняет это и ведёт к форме обращения, в виджете нет вкладки "Чат".
// Customer Care включает чат в карточке организации, и клиент видит вход в чат.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'карточка организации и панель виджета проверяются на ноутбуке');
});
test.beforeEach(blockThirdPartyCookies);

test('чат выключен новой организации; care включает его в карточке, клиент видит значок, кнопку и страницу чата', async ({ page, browser }) => {
  const sub = uniqueSub();
  const companyId = `chat${sub}`;
  const company = `Чат выключен ${sub}`;
  const clientContext = await browser.newContext();
  const client = await clientContext.newPage();
  await signInAsCustom(client, { sub, name: `Клиент ${sub}`, company_id: companyId, company_name: company });
  await client.setViewportSize({ width: 1280, height: 800 });

  await client.goto('/ru');
  await expect(client.getByRole('button', { name: 'Сообщить о проблеме' })).toBeVisible();
  await expect(client.getByRole('banner').getByRole('link', { name: 'Чат с поддержкой' })).toHaveCount(0);
  await expect(client.getByRole('main').getByRole('link', { name: 'Чат с поддержкой' })).toHaveCount(0);

  await client.goto('/ru/chat');
  await expect(client.getByTestId('chat-disabled')).toContainText('пока не включён');
  await expect(client.getByLabel('Сообщение')).toHaveCount(0);
  await client.getByTestId('chat-disabled').getByRole('link', { name: 'Создать обращение' }).click();
  await expect(client).toHaveURL(/\/ru\/tickets\/new/);

  // Виджет этой организации: вкладки "Чат" нет, остальные на месте.
  const key = await useMockContextKeys();
  await openHost(page, { key, persona: { ...widgetPersona(), company_id: companyId, company_name: company } });
  await page.evaluate(() => (window as unknown as { SmartupHub: { open(): void } }).SmartupHub.open());
  const frame = await widgetFrame(page, '/ru/embed/');
  await expect(frame.getByRole('button', { name: 'Сообщить', exact: true })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Чат', exact: true })).toHaveCount(0);

  // Customer Care включает чат в карточке организации.
  await signInStaff(page, staffAccount('care'));
  const [org] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where external_company_id = $1`, [companyId]);
  // Переключатель на вкладке "Настройки" рядом с согласием на AI, состояние в сведениях справа (решение 0306).
  await page.goto(`/ru/agent/organizations/${org!.org_id}?tab=settings`);
  await expect(page.getByTestId('org-chat')).toHaveText('выключен');
  await page.getByTestId('org-chat-card').getByRole('button', { name: 'Включить чат' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('Чат с поддержкой включён.');
  await expect(page.getByTestId('org-chat')).toHaveText('включён');
  expect(await dbRows(`select diff from hdc_audit_log where action = 'org.chat_changed' and object_id = $1`, [org!.org_id])).toEqual([
    { diff: { isEnabled: { from: false, to: true } } },
  ]);

  await client.goto('/ru');
  await expect(client.getByRole('banner').getByRole('link', { name: 'Чат с поддержкой' })).toHaveAttribute('href', '/ru/chat');
  await expect(client.getByRole('main').getByRole('link', { name: 'Чат с поддержкой' })).toHaveAttribute('href', '/ru/chat');
  await client.goto('/ru/chat');
  await expect(client.getByLabel('Сообщение')).toBeVisible();
  await clientContext.close();
});
