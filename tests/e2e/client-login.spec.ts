import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInAs, signInAsCustom, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';

// Вход клиента через Smartup (FR-ID-01..04, сценарий 1 раздела 15.3 ТЗ в части входа).
const formAlert = (page: Page) => page.getByRole('main').getByRole('alert');

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'narrow', 'вход клиента проверяется на телефоне и ноутбуке');
  // Пределы частоты входа и поиска сервера считаются по адресу посетителя: у каждого теста свой.
  await withOwnAddress(page);
});

test('клиент входит через Smartup, организация создаётся сама', async ({ page }) => {
  await page.goto('/ru/login');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Вход в Smartup Hub');
  // Список серверов не раскрывается: на странице нет ни их кодов, ни названий.
  await expect(page.getByText(/mock|Ложный/i)).toHaveCount(0);
  await signInAs(page, 'alisher');
  await expect(page).toHaveURL(/\/ru$/);
  const rows = await dbRows(
    `select o.name, m.role, m.source from hdu_organizations o join hdu_memberships m using (org_id)
     join auth.account a on a."userId" = m.user_id where a."providerId" = 'mock' and a."accountId" = '1001'`,
  );
  expect(rows).toEqual([{ name: 'ACME Trade', role: 'client_user', source: 'smartup' }]);
});

test('новый клиент новой компании: организация и членство появляются при первом входе', async ({ page }, testInfo) => {
  const sub = `e2e-${testInfo.project.name}-${Date.now()}`;
  await signInAsCustom(page, { sub, name: 'Новый клиент', company_id: `c-${sub}`, company_name: `Компания ${sub}` });
  await expect(page).toHaveURL(/\/ru$/);
  expect(await dbRows(`select name from hdu_organizations where external_company_id = $1`, [`c-${sub}`])).toEqual([{ name: `Компания ${sub}` }]);
});

test('выбор способа входа открывает одну форму, возврат сохраняет цель и повторный вход', async ({ page }) => {
  await page.goto('/ru/login?next=%2Fru%2Fsettings&reauth=1');
  const main = page.getByRole('main');
  const smartup = main.getByRole('link', { name: /Войти через Smartup/ });
  const back = main.getByRole('link', { name: 'Другие способы входа' });
  const email = main.getByLabel('Email', { exact: true });
  const address = main.getByLabel('Адрес вашего Smartup');
  await main.getByRole('button', { name: /Войти по ссылке/ }).click();
  await expect(email).toBeVisible();
  await expect(smartup).toHaveCount(0);
  await expect(address).toHaveCount(0);
  await back.click();
  await expect(smartup).toHaveAttribute('href', '/ru/login/smartup?next=%2Fru%2Fsettings&reauth=1');

  await main.getByRole('link', { name: 'У нас свой сервер Smartup' }).click();
  await expect(address).toBeVisible();
  await expect(smartup).toHaveCount(0);
  await expect(email).toHaveCount(0);
  await address.fill('unknown.smartup.example');
  await main.getByRole('button', { name: 'Продолжить' }).click();
  await expect(formAlert(page)).toContainText('Не нашли такой сервер');
  await expect(address).toHaveAttribute('aria-invalid', 'true');
  await expect(address).toHaveValue('unknown.smartup.example');
  await expect(address).toHaveAccessibleDescription(/Не нашли такой сервер/);
  await expect(page.locator('[data-focus-notice]')).toBeFocused();
  expect(page.url()).not.toContain('unknown.smartup.example');
  await back.click();
  await expect(smartup).toHaveAttribute('href', '/ru/login/smartup?next=%2Fru%2Fsettings&reauth=1');
});

test('клиент выделенного сервера один раз вводит адрес, выбор запоминается', async ({ page }) => {
  await page.goto('/ru/login');
  await page.getByRole('link', { name: 'У нас свой сервер Smartup' }).click();
  await page.getByLabel('Адрес вашего Smartup').fill('localhost:3191');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByRole('link', { name: /Войти через Smartup/ })).toContainText('localhost:3191');
  await page.reload();
  await expect(page.getByRole('link', { name: /Войти через Smartup/ })).toContainText('localhost:3191');
  await page.getByRole('link', { name: /Войти через Smartup/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('mock-dedicated');
  await page.goBack();
  await page.getByRole('button', { name: 'Сменить сервер' }).click();
  await expect(page.getByLabel('Адрес вашего Smartup')).toBeVisible();
});

test('неизвестный адрес сервера даёт нейтральное сообщение', async ({ page }) => {
  await page.goto('/ru/login?mode=server');
  await page.getByLabel('Адрес вашего Smartup').fill('unknown.smartup.example');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(formAlert(page)).toContainText('Не нашли такой сервер');
});

test.describe('без скриптов', () => {
  test.use({ javaScriptEnabled: false });

  test('можно исправить адрес и вернуться к входу через Smartup', async ({ page }) => {
    await page.goto('/ru/login?mode=server&next=%2Fru%2Fsettings&reauth=1');
    const field = page.getByLabel('Адрес вашего Smartup');
    await field.fill('unknown.smartup.example');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await expect(formAlert(page)).toContainText('Не нашли такой сервер');
    await expect(field).toHaveValue('unknown.smartup.example');
    await field.fill('localhost:3191');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    const signIn = page.getByRole('link', { name: /Войти через Smartup/ });
    await expect(signIn).toContainText('localhost:3191');
    await expect(signIn).toHaveAttribute('href', '/ru/login/smartup?next=%2Fru%2Fsettings&reauth=1');
  });
});

test('ошибка возврата с сервера показывает понятное сообщение, а не страницу библиотеки', async ({ page }) => {
  await page.goto('/ru/login?error=state_mismatch');
  await expect(formAlert(page)).toContainText('Не получилось войти через Smartup');
});

test('на узком экране подписи и подсказка Telegram помещаются внутри области нажатия', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const locale of ['ru', 'uz', 'en']) {
    await page.goto(`/${locale}/login`);
    const main = page.getByRole('main');
    await expect(main.locator('a[href^="https://t.me/"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const overflow = await main.locator('a, button').evaluateAll((items) =>
      items.filter((item) => item.scrollHeight > item.clientHeight + 1 || item.scrollWidth > item.clientWidth + 1).map((item) => item.textContent),
    );
    expect(overflow, locale).toEqual([]);
  }
});

test('страница входа на трёх языках без горизонтальной прокрутки, без серьёзных нарушений доступности и CSP', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) violations.push(message.text());
  });
  for (const path of ['/ru/login', '/uz/login', '/en/login', '/ru/login?mode=server', '/uz/login?mode=server&server=not_found', '/en/login?mode=link', '/ru/login?mode=link&sent=1']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
    const serious = (await new AxeBuilder({ page }).analyze()).violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? ''));
    expect(serious.map((v) => v.id), path).toEqual([]);
  }
  expect(violations).toEqual([]);
});

test('ошибка начала входа возвращает на страницу входа портала, а не на внутренний адрес сервера', async ({ page, context, baseURL }) => {
  // Кука с неверным кодом сервера: вход не начинается, на сервер по умолчанию не переключается.
  await context.addCookies([{ name: 'hub_server', value: 'BAD!', url: baseURL }]);
  await page.goto('/ru/login/smartup?next=%2Fru');
  await expect(page).toHaveURL(`${baseURL}/ru/login?error=no_server`);
});

test('без ключа проверки "не робот" формы входа работают и виджет не подключается', async ({ page }) => {
  for (const path of ['/ru/login', '/ru/login?mode=link', '/ru/login?mode=server', '/ru/staff/login']) {
    await page.goto(path);
    await expect(page.locator('script[src*="challenges.cloudflare.com"]'), path).toHaveCount(0);
    await expect(page.locator('.cf-turnstile'), path).toHaveCount(0);
  }
});

// Волна 7, T5 (FR-I18N-06; решение 0160): язык профиля после входа на устройстве, где язык не выбирали.
test('после входа на новом устройстве страницы открываются на языке профиля', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'правило одно на всех ширинах');
  const sub = `locale-${Date.now().toString(36)}`;
  const claims = { sub, name: 'Клиент с языком', company_id: `c-${sub}`, company_name: `Компания ${sub}` };
  await signInAsCustom(page, claims);
  await expect(page).toHaveURL(/\/ru$/);
  // Выбор языка в портале запоминается в профиле.
  await page.getByRole('button', { name: 'Русский' }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en(\/|$)/);
  await expect.poll(async () => (await dbRows<{ locale: string }>(`select u.locale from auth."user" u join auth.account a on a."userId" = u.id where a."accountId" = $1`, [sub]))[0]?.locale).toBe('en');

  // Новое устройство: кук нет, вход со страницы на русском. Портал открывает кабинет на языке профиля.
  const device = await browser.newContext();
  const fresh = await device.newPage();
  await signInAsCustom(fresh, claims, { deviceLocale: false });
  await expect(fresh).toHaveURL(/\/en$/);
  await expect(fresh.locator('html')).toHaveAttribute('lang', 'en');
  await device.close();

  // Устройство, где выбран русский, остаётся на русском: выбор на устройстве важнее профиля.
  const chosen = await browser.newContext();
  const pinned = await chosen.newPage();
  await signInAsCustom(pinned, claims);
  await expect(pinned).toHaveURL(/\/ru$/);
  await chosen.close();
});
