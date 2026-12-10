import { expect, test } from '@playwright/test';
import { CLIENT_STATE, signInAsCustom, signOutClient, uniqueSub } from './helpers/client';
import { dbRows } from './helpers/db';

// Политика обработки данных (раздел 14.6 ТЗ, решение 0017) утверждена владельцем вместе с юристом 10.12.2026
// (решение 0323): content/legal/ с manifest.json редакции 2026-12-10, политика включена.

const VERSION = '2026-12-10';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'страницы входа проверяются на телефоне и ноутбуке');
});

test('страница политики открыта без входа на трёх языках, ссылка на неё на страницах входа', async ({ page }) => {
  const titles = { ru: 'Политика обработки персональных данных Smartup Hub', uz: "Smartup Hub şaxsiy ma'lumotlarni qayta işlaş siyosati", en: 'Smartup Hub personal data processing policy' };
  for (const locale of ['ru', 'uz', 'en'] as const) {
    expect((await page.goto(`/${locale}/legal/privacy`))!.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(titles[locale]);
  }
  // Поставщики каналов в перечне субобработчиков (решение 0323).
  await page.goto('/ru/legal/privacy');
  for (const name of ['Meta:', 'OnlinePBX:', 'KotibAI:']) await expect(page.getByText(name, { exact: false }).first()).toBeVisible();
  await page.goto('/ru/login');
  await expect(page.getByRole('link', { name: 'Политика обработки данных' })).toHaveAttribute('href', '/ru/legal/privacy');
  await page.goto('/ru/staff/login');
  await expect(page.getByRole('link', { name: 'Политика обработки данных' })).toBeVisible();
});

test('страница политики не ставит куки сессии и отвечает без входа', async ({ page }) => {
  const response = await page.request.get('/ru/legal/privacy', { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()['set-cookie'] ?? '').not.toMatch(/session_token/);
});

test('клиент, который входил до новой редакции, один раз видит короткий шаг о ней', async ({ page }) => {
  const claims = { sub: uniqueSub(), name: 'Санжар', company_id: '501', company_name: 'ACME Trade' };
  // Первый вход: шаг первого входа со строкой о политике; "Пропустить" отмечает действующую редакцию.
  await signInAsCustom(page, claims, { stopAtWelcome: true });
  await expect(page).toHaveURL(/\/ru\/welcome/);
  await expect(page.getByRole('link', { name: 'Политика обработки данных' })).toBeVisible();
  await page.getByRole('button', { name: 'Пропустить' }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  const [user] = await dbRows<{ id: string; policyVersion: string | null }>(`select id, "policyVersion" from auth."user" where name = $1 order by "createdAt" desc limit 1`, [claims.name]);
  expect(user?.policyVersion).toBe(VERSION);
  await signOutClient(page, claims.name);

  // Отметка прежней редакции: при следующем входе короткий шаг с кнопкой "Понятно", после неё кабинет.
  await dbRows(`update auth."user" set "policyVersion" = '2026-01-01' where id = $1`, [user!.id]);
  await signInAsCustom(page, claims, { stopAtWelcome: true });
  await expect(page.getByRole('heading', { name: 'Обновлена политика обработки данных' })).toBeVisible();
  await page.getByRole('button', { name: 'Понятно' }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  expect((await dbRows<{ policyVersion: string }>(`select "policyVersion" from auth."user" where id = $1`, [user!.id]))[0]?.policyVersion).toBe(VERSION);
});

test.describe('вошедший клиент', () => {
  test.use({ storageState: CLIENT_STATE });

  test('на открытой странице кука сессии не обновляется, в кабинете обновляется (итоговая проверка M1)', async ({ page }) => {
    const publicPage = await page.request.get('/ru/legal/privacy', { maxRedirects: 0 });
    expect(publicPage.headers()['set-cookie'] ?? '').not.toMatch(/session_token/);
    const portal = await page.request.get('/ru/settings', { maxRedirects: 0 });
    expect(portal.headers()['set-cookie'] ?? '').toMatch(/session_token/);
  });
});
