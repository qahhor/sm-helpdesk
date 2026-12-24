import { expect, type Page, test } from '@playwright/test';
import { signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';
import { openStaffSection } from './helpers/staff-nav';

// Организации в рабочем месте и роль участника (FR-ID-13, FR-ADM-02, ТЗ 14.3).
// Рабочее место проверяется на ноутбуке. Сотрудник l1 входит из сохранённой сессии:
// по его учётной записи тест журнала аудита считает входы.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');

/** Клиент новой компании: организация появляется при его первом входе. */
async function newClientCompany(page: Page) {
  const sub = uniqueSub();
  const company = `Компания ${sub}`;
  const name = `Клиент ${sub}`;
  await withOwnAddress(page);
  await signInAsCustom(page, { sub, name, company_id: `c${sub}`, company_name: company });
  return { company, name };
}

test('care находит организацию и назначает администратора клиента', async ({ page, browser }) => {
  const clientContext = await browser.newContext();
  const client = await clientContext.newPage();
  const { company, name } = await newClientCompany(client);
  expect((await client.goto('/ru/org'))!.status()).toBe(404);

  await signInStaff(page, staffAccount('care'));
  await openStaffSection(page, 'Клиенты', 'Организации');
  await expect(page).toHaveURL(/\/ru\/agent\/organizations$/);
  await page.getByRole('main').getByLabel('Поиск').fill(company);
  await page.getByRole('button', { name: 'Найти' }).click();
  await page.getByRole('link', { name: company }).click();
  // Карточка открывается на вкладке "Обращения", участники на вкладке "Люди" (решение 0306).
  await expect(page.locator('[data-tab="tickets"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('[data-tab="people"]').click();

  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText('Пользователь');
  await row.getByRole('button', { name: 'Сделать администратором' }).click();
  // Назначение администратора только через подтверждение с последствием в окне у кнопки (аудит 06.12.2026, Н1 и Н-14).
  const confirm = page.getByRole('dialog', { name: `Сделать ${name} администратором организации?` });
  // Пока окно открыто, страница под ним скрыта от программ экранного доступа: роль проверяется после.
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Сделать администратором' }).click();
  await expect(main(page).getByRole('status')).toContainText('Роль изменена');
  await expect(row).toContainText('Администратор');

  // Роль действует со следующего запроса клиента.
  expect((await client.goto('/ru/org'))!.status()).toBe(200);
  await clientContext.close();
});

test('смена роли со старым входом просит войти заново и возвращает на карточку', async ({ page, browser }) => {
  const clientContext = await browser.newContext();
  const { company, name } = await newClientCompany(await clientContext.newPage());
  await clientContext.close();

  await signInStaff(page, staffAccount('care'));
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith('hub.session_token'));
  const token = decodeURIComponent(cookie!.value).split('.')[0];
  // Вход сделан 20 минут назад: для действий администратора он уже не свежий.
  await dbRows(`update auth.session set "createdAt" = now() - interval '20 minutes', "freshAuthAt" = now() - interval '20 minutes' where token = $1`, [token]);

  await page.goto(`/ru/agent/organizations?q=${encodeURIComponent(company)}`);
  await page.getByRole('link', { name: company }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(company);
  await page.locator('[data-tab="people"]').click();
  await expect(page).toHaveURL(/\?tab=people&list=/);
  expect(new URLSearchParams(new URL(page.url()).searchParams.get('list')!).get('q')).toBe(company);
  const card = page.url();
  await page.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name: 'Сделать администратором' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Сделать администратором' }).click();
  await expect(main(page).getByRole('alert')).toContainText('нужен свежий вход');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('Пользователь');

  await main(page).getByRole('link', { name: 'Войти заново' }).click();
  await expect(page).toHaveURL(/\/ru\/staff\/login\?reauth=1&next=/);
  const care = staffAccount('care');
  await signInStaff(page, care, { startAt: page.url() });
  await expect(page).toHaveURL(card);
});

test.describe('первая линия', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('видит организации и участников, но не кнопки управления', async ({ page, browser }) => {
    // Пустая база не содержит обращений ACME Trade. Сценарий не зависит от порядка запуска файлов.
    await createClientTicket(browser, 'Не вижу накладную в списке организации');
    // Точное название: тест portal-access каждый прогон заводит организацию "ACME <число>".
    await page.goto('/ru/agent/organizations?q=ACME%20Trade');
    const people = main(page).locator('select[name=people]');
    if (!(await people.isVisible())) await main(page).locator('label[for=org-toggle]').click();
    await people.selectOption('with');
    await main(page).getByRole('button', { name: 'Найти' }).click();
    await expect(page).toHaveURL(/people=with/);
    await expect(main(page).locator('[data-orgs-table]')).toContainText('501');
    await page.getByRole('link', { name: 'ACME Trade' }).click();
    await expect(main(page).getByRole('link', { name: 'Организации', exact: true })).toHaveAttribute('href', /q=ACME\+Trade&people=with/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ACME Trade');
    // Вкладка "Обращения" по умолчанию: обращения организации таблицей, "Обращение за клиента" в шапке.
    await expect(page.getByTestId('org-tickets')).toBeVisible();
    const history = page.getByTestId('org-tickets');
    const find = history.getByRole('searchbox');
    await find.fill('SUP-999999999999');
    await expect(history.getByRole('row')).toHaveCount(0);
    await history.getByRole('button', { name: 'Сбросить фильтры' }).click();
    await expect(history.getByRole('row').last()).toBeVisible();
    // Все обращения организации отбором org очереди "Все" (HDT2, И17), а не поиском по названию.
    await expect(page.getByTestId('org-all-tickets')).toHaveAttribute('href', /\/agent\/queues\?queue=all&org=[0-9a-f-]{36}$/);
    await expect(page.getByRole('link', { name: 'Обращение за клиента' })).toHaveAttribute('href', /\/ru\/agent\/tickets\/new\?org=/);
    await page.locator('[data-tab="people"]').click();
    await expect(page.getByRole('row', { name: /Алишер/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Сделать администратором' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Пригласить' })).toHaveCount(0);
    await page.getByRole('row', { name: /Алишер/ }).getByRole('link', { name: 'История' }).click();
    const feed = page.getByTestId('org-channel-feed');
    const person = feed.locator('select[name=person]');
    await expect(person).not.toHaveValue('');
    await feed.getByRole('link', { name: 'Сбросить', exact: true }).click();
    await expect(person).toHaveValue('');
    await main(page).getByRole('link', { name: 'Организации', exact: true }).click();
    await expect(main(page).locator('select[name=people]')).toHaveValue('with');
  });

  test('пустой поиск, слишком длинный запрос и неизвестная организация', async ({ page }) => {
    await page.goto(`/ru/agent/organizations?q=${uniqueSub()}`);
    await expect(main(page)).toContainText('Организации не найдены');
    await page.goto(`/ru/agent/organizations?q=${'x'.repeat(101)}`);
    await expect(main(page).getByRole('alert')).toContainText('Запрос слишком длинный');
    expect((await page.goto('/ru/agent/organizations/01900000-0000-7000-8000-000000000000'))!.status()).toBe(404);
    expect((await page.goto('/ru/agent/organizations/not-a-uuid'))!.status()).toBe(404);
  });
});

test('клиент рабочее место организаций не открывает', async ({ page }) => {
  await newClientCompany(page);
  expect((await page.goto('/ru/agent/organizations'))!.status()).toBe(404);
});
