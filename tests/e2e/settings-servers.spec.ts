import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { dropSession, signInStaff, staffAccount } from './helpers/staff';

// Раздел "Настройки" рабочего места и реестр серверов Smartup (FR-ADM-01, раздел 8.11 ТЗ).
// Сервер проверки: третий ложный сервер входа на порту 3193 (scripts/mock-oidc.mjs), в реестр он не записан.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');
const sections = (page: Page) => page.getByRole('navigation', { name: 'Разделы настроек' });

test('администратор добавляет сервер Smartup, секрет на страницу не возвращается', async ({ page }) => {
  await dbRows(`delete from hdu_server_checks where server_id in (select server_id from hdu_servers where code = 'e2e-server')`);
  await dbRows(`delete from hdu_servers where code = 'e2e-server'`);
  await signInStaff(page, staffAccount('admin'));
  // Настройки шестерёнкой справа в панели (решение 0299).
  await page.getByRole('banner').getByRole('link', { name: 'Настройки' }).click();
  await sections(page).getByRole('link', { name: 'Серверы Smartup' }).click();
  await page.getByRole('link', { name: 'Добавить сервер' }).click();
  await page.getByLabel('Код', { exact: true }).fill('e2e-server');
  await expect(main(page).locator('[data-callback]')).toContainText('/api/auth/sso/callback/e2e-server');
  await page.getByLabel('Название').fill('Проверочный');
  await page.getByLabel('Адрес Smartup').fill('http://localhost:3193');
  await page.getByLabel('Адрес сервера входа').fill('http://localhost:3193');
  await page.getByLabel('Идентификатор клиента').fill('hub');
  await page.getByLabel('Секрет клиента').fill('e2e-secret-value');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  // После добавления открывается карточка: на ней адрес возврата и проверка связи.
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер добавлен');
  await sections(page).getByRole('link', { name: 'Серверы Smartup' }).click();
  await expect(page.getByRole('row', { name: /e2e-server/ })).toContainText('Не проверялся');

  // Сохранённая ошибка видна в списке и карточке до новой проверки.
  await dbRows(`insert into hdu_server_checks (server_id, is_ok, issues)
    select server_id, false, array['timeout'] from hdu_servers where code = 'e2e-server'`);
  await page.goto('/ru/agent/settings/servers?view=fail');
  await expect(main(page).locator('[data-server-row=e2e-server]')).toContainText('Сервер не ответил за 5 секунд');
  await page.getByRole('link', { name: 'e2e-server' }).click();
  await expect(main(page).locator('[data-server-issues]')).toContainText('Сервер не ответил за 5 секунд');
  expect(await page.content()).not.toContain('e2e-secret-value');
  await expect(main(page)).toContainText('/api/auth/sso/callback/e2e-server');
  await page.getByRole('button', { name: 'Проверить связь' }).click();
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер отвечает');
  await expect(main(page).locator('[data-server-issues]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Проверить связь' }).click();
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер отвечает');

  // Изменение без нового секрета: секрет остаётся прежним, пометка "задан" на месте.
  await page.getByLabel('Название').fill('Проверочный 2');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер сохранён');
  await expect(main(page)).toContainText('Секрет задан');

  // Новый общий секрет виджета ломает виджет у клиента до замены: только через подтверждение (аудит 06.12.2026, Н1).
  await main(page).locator('[data-tab="widget"]').click();
  const keys = main(page).locator('[name=jwksUrl]');
  await main(page).locator('input[value=jwks]').check();
  await expect(keys).toBeVisible();
  await keys.fill('invalid');
  await main(page).getByLabel('Общий секрет: HS256').check();
  await expect(keys).toBeHidden();
  await page.getByRole('button', { name: 'Сохранить настройки виджета' }).click();
  const first = (await main(page).getByTestId('context-secret').innerText()).trim();
  await page.getByRole('button', { name: 'Создать новый секрет' }).click();
  const dialog = page.getByRole('dialog', { name: 'Создать новый общий секрет?' });
  await expect(dialog).toContainText('виджет на сервере клиента не откроется');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(main(page).getByTestId('context-secret')).toHaveText(first);
  await page.getByRole('button', { name: 'Создать новый секрет' }).click();
  await page.getByRole('dialog', { name: 'Создать новый общий секрет?' }).getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(main(page).getByTestId('context-secret')).not.toHaveText(first);
  // Сообщения формы виджета живут в её состоянии: карточка открывается заново, чтобы итог отключения был единственным.
  await page.goto(page.url());
  await expect(main(page).getByTestId('context-secret')).toHaveCount(0);
  await main(page).locator('[data-tab="push"]').click();
  await expect(main(page).locator('[data-push-status]')).toContainText('Выключено');
  await main(page).getByRole('button', { name: 'Создать секрет', exact: true }).click();
  await expect(main(page).getByTestId('push-secret')).toBeVisible();
  await expect(main(page).locator('[data-push-status]')).toContainText('Выключено');
  const pushUrl = main(page).getByLabel('Адрес событий', { exact: true });
  await pushUrl.fill('http://localhost:3193/push');
  await main(page).getByRole('button', { name: 'Сохранить адрес событий' }).click();
  await expect(main(page).locator('[data-push-status]')).toContainText('Адрес и секрет заданы');
  await expect(main(page).getByTestId('push-secret')).toHaveCount(0);
  await pushUrl.clear();
  await main(page).getByRole('button', { name: 'Сохранить адрес событий' }).click();
  await expect(main(page).locator('[data-push-status]')).toContainText('Выключено');
  await main(page).locator('[data-tab="access"]').click();

  // Отключение закрывает вход клиентам сервера: сначала подтверждение.
  await page.getByRole('button', { name: 'Отключить', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Отключить сервер Проверочный 2?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Да, отключить' }).click();
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер отключён');
  await page.getByRole('button', { name: 'Включить' }).click();
  await expect(main(page).locator('[data-server-feedback]').getByRole('status')).toContainText('Сервер включён');
  await sections(page).getByRole('link', { name: 'Серверы Smartup' }).click();
  await expect(page.getByRole('row', { name: /e2e-server/ })).toContainText('Сервер отвечает');
});

test('care и первая линия раздел настроек не видят и не открывают', async ({ page }) => {
  for (const key of ['care', 'l1'] as const) {
    await dropSession(page);
    await signInStaff(page, staffAccount(key));
    // Шестерёнка у care ведёт только в "Каналы", у первой линии её нет.
    const gear = page.getByRole('banner').getByRole('link', { name: 'Настройки' });
    if (key === 'care') await expect(gear).toHaveAttribute('href', '/ru/agent/settings/channels?tab=groups');
    else await expect(gear).toHaveCount(0);
    for (const path of ['/ru/agent/settings', '/ru/agent/settings/servers', '/ru/agent/settings/servers/mock'])
      expect((await page.goto(path))!.status(), `${key} ${path}`).toBe(404);
  }
});

test('ниже 1024 px разделы настроек в выпадающем списке, страницы без прокрутки вбок и без нарушений доступности', async ({ page }) => {
  // Семь страниц на трёх языках и двух ширинах: 42 проверки доступности. При полном прогоне параллельно с остальными
  // тестами двух минут не хватает (итоговая проверка M4).
  test.setTimeout(240_000);
  await signInStaff(page, staffAccount('admin'));
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto('/ru/agent/settings/servers');
  await page.getByText('Раздел: Серверы Smartup').click();
  await expect(sections(page).getByRole('link', { name: 'Серверы Smartup' })).toBeVisible();
  for (const width of [1280, 800])
    for (const locale of ['ru', 'uz', 'en'])
      for (const path of ['/agent/settings', '/agent/settings/servers', '/agent/settings/servers/new', '/agent/settings/servers/mock', '/agent/settings/staff', '/agent/settings/staff?invite=1', '/agent/settings/audit']) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/${locale}${path}`);
        const label = `${width} ${locale}${path}`;
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), label).toBe(true);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => `${label} ${v.id}`)).toEqual([]);
      }
});

test('UX9: отбор, возврат и проверка ручных адресов на телефоне', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/ru/agent/settings/servers');
  const cells = main(page).locator('[data-server-row=mock] td');
  await expect(cells).toHaveCount(4);
  expect(await cells.evaluateAll(nodes => nodes.every(cell => cell.scrollHeight <= cell.clientHeight + 2))).toBe(true);
  await main(page).locator('[data-view=active]').click();
  await expect(main(page).locator('[data-view=active]')).toHaveAttribute('aria-current', 'page');
  await main(page).locator('#list-q').fill('mock-dedicated');
  await expect(page).toHaveURL(/find=mock-dedicated/);
  await main(page).getByRole('link', { name: 'mock-dedicated', exact: true }).click();
  await main(page).locator('[data-tab=widget]').click();
  await main(page).locator('[data-back-servers]').click();
  await expect(main(page).locator('#list-q')).toHaveValue('mock-dedicated');
  await expect(main(page).locator('[data-view=active]')).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'Добавить сервер' }).click();
  const form = main(page).locator('[data-server-form]');
  for (const [key, value] of Object.entries({ code: 'mock', name: 'Дубль', baseUrl: 'http://localhost:3190', issuer: 'http://localhost:3190', clientId: 'hub', clientSecret: 'test-only-draft' })) {
    await form.locator('[name=' + key + ']').fill(value);
  }
  await form.locator('summary').click();
  await form.locator('[name=token]').fill('http://localhost:3190/token');
  await form.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('четыре');
  await expect(form.locator('[name=token]')).toHaveValue('http://localhost:3190/token');
  await expect(form.locator('[name=clientSecret]')).toHaveValue('');
  await form.locator('[name=token]').clear();
  await form.locator('[name=clientSecret]').fill('test-only-draft');
  await form.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('уже записан');
  await expect(form.locator('[name=clientSecret]')).toHaveValue('');
  await expect(form.locator('[name=name]')).toHaveValue('Дубль');
  expect(await page.content()).not.toContain('test-only-draft');
});
