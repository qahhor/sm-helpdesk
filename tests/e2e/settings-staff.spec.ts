import { expect, type Page, test } from '@playwright/test';
import { mailLink } from './helpers/mail';
import { dbRows } from './helpers/db';
import { acceptAndEnroll, createStaffInvitation, dropSession, signInStaff, staffAccount } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Сотрудники в разделе "Настройки" (FR-ADM-03). Общих сотрудников тестов (care, l1, admin) не блокируем:
// для блокировки заводится свой сотрудник через команду hub и страницу задания пароля.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');
const uniqueEmail = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@smartup.example`;

// У панели сотрудника своя кнопка "Сохранить" у блока "Не назначать до" (решение 0580): роль сохраняет кнопка её формы.
const saveRole = (page: Page) => page.locator('form').filter({ has: page.getByLabel('Роль') }).getByRole('button', { name: 'Сохранить', exact: true });

test('администратор приглашает сотрудника, тот задаёт пароль по ссылке из письма', async ({ page, browser }) => {
  const email = uniqueEmail('e2e-l1');
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings');
  await page.getByRole('navigation', { name: 'Разделы настроек' }).getByRole('link', { name: 'Сотрудники', exact: true }).click();
  await page.getByRole('link', { name: 'Пригласить сотрудника' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Имя').fill('Проверочный');
  await page.getByLabel('Роль').selectOption('agent_l1');
  await page.getByRole('button', { name: 'Отправить приглашение' }).click();
  await expect(main(page).getByRole('status')).toContainText('Приглашение отправляется на почту');
  await expect(page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) })).toContainText('Ждёт ответа');
  // Ссылка администратору не показывается.
  expect(await page.content()).not.toContain('/staff/setup?token=');

  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await guest.goto(await mailLink(email, 'staff-invitation'));
  await expect(guest.getByLabel('Пароль', { exact: true })).toBeVisible();
  await guestContext.close();
});

test('заблокированный сотрудник на следующем запросе попадает на страницу входа', async ({ page, browser }) => {
  const email = uniqueEmail('e2e-block');
  const victimContext = await browser.newContext();
  const victim = await victimContext.newPage();
  await acceptAndEnroll(victim, { token: createStaffInvitation({ email, name: 'Блокируемый', role: 'agent_l1' }), email, password: 'e2e-block-password-1' });
  // За ним открытое обращение: после блокировки оно ждёт линию без исполнителя (HDT2, Б22).
  const number = await createClientTicket(browser);
  await dbRows(`update hdt_tickets set assignee_id = (select id from auth."user" where email = $2), status = 'in_progress' where number = $1`, [number, email]);

  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff');
  await page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) }).getByRole('button', { name: 'Управлять' }).click();
  await page.getByRole('button', { name: 'Заблокировать' }).click();
  await expect(main(page)).toContainText('Заблокировать сотрудника Блокируемый?');
  await expect(main(page)).toContainText('Открытых обращений у сотрудника: 1.');
  await page.getByRole('button', { name: 'Заблокировать сотрудника' }).click();
  await expect(main(page).getByRole('status')).toContainText('Сотрудник заблокирован');
  expect(await dbRows(`select assignee_id, queue, status from hdt_tickets where number = $1`, [number])).toEqual([{ assignee_id: null, queue: 'l1', status: 'in_progress' }]);
  await expect(page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) })).toContainText('Заблокирован');

  await victim.goto('/ru/agent');
  await expect(victim).toHaveURL(/\/ru\/staff\/login/);
  await victimContext.close();
});

test('смена роли сотрудника только через подтверждение, признак руководителя сохраняется сразу (аудит 06.12.2026, Н1)', async ({ page, browser }) => {
  const email = uniqueEmail('e2e-role');
  const context = await browser.newContext();
  await acceptAndEnroll(await context.newPage(), { token: createStaffInvitation({ email, name: 'Меняемый', role: 'agent_l1' }), email, password: 'e2e-role-password-1' });
  await context.close();
  const row = () => page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) });

  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff');
  await row().getByRole('button', { name: 'Управлять' }).click();
  await page.getByLabel('Роль').selectOption('admin');
  await saveRole(page).click();
  const confirm = main(page).locator('[data-role-confirm]');
  await expect(confirm.getByRole('heading', { name: 'Сменить роль Меняемый с «Первая линия» на «Администратор портала»?' })).toBeVisible();
  await expect(confirm).toContainText('Администратор портала управляет сотрудниками');
  await confirm.getByRole('link', { name: 'Отмена' }).click();
  await expect(row()).toContainText('Первая линия');

  await row().getByRole('button', { name: 'Управлять' }).click();
  await page.getByLabel('Роль').selectOption('agent_l2');
  await saveRole(page).click();
  await main(page).locator('[data-role-confirm]').getByRole('button', { name: 'Сменить роль' }).click();
  await expect(main(page).getByRole('status')).toContainText('Роль изменена');
  await expect(row()).toContainText('Вторая линия');

  // Без смены роли подтверждения нет.
  await row().getByRole('button', { name: 'Управлять' }).click();
  await page.getByLabel('Руководитель своей линии').check();
  await saveRole(page).click();
  await expect(main(page).getByRole('status')).toContainText('Роль изменена');
});

test('у своей строки нет действий, а care раздел не открывает', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff');
  const own = page.getByRole('row', { name: new RegExp(staffAccount('admin').email.replace(/[.]/g, '\\.')) });
  await expect(own).toContainText('это вы');
  await expect(own.getByRole('button')).toHaveCount(0);
  await dropSession(page);
  await signInStaff(page, staffAccount('care'));
  expect((await page.goto('/ru/agent/settings/staff'))!.status()).toBe(404);
});

test('HDW1 Ж: сотрудник ставит "Не назначать мне до" в кабинете, администратор видит отметку и снимает её', async ({ page, browser }) => {
  const email = uniqueEmail('e2e-away');
  const context = await browser.newContext();
  const own = await context.newPage();
  await acceptAndEnroll(own, { token: createStaffInvitation({ email, name: 'Отпускник', role: 'agent_l1' }), email, password: 'e2e-away-password-1' });
  // Через три дня по поясу портала: дата для поля type=date и для текста.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(Date.now() + 3 * 86_400_000));
  const shown = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));

  await own.goto('/ru/agent/account');
  const card = own.locator('[data-staff-away]');
  await expect(card.getByRole('heading', { name: 'Не назначать мне до' })).toBeVisible();
  await card.getByLabel('Последний день').fill(day);
  await card.getByRole('button', { name: 'Сохранить' }).click();
  await expect(own.locator('#away').getByRole('status')).toContainText('Отметка сохранена');
  await expect(own.locator('[data-staff-away-current]')).toContainText(`Сейчас: не назначать до ${shown} включительно.`);
  await context.close();

  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff');
  const row = () => page.getByRole('row', { name: new RegExp(email.replace(/[.]/g, '\\.')) });
  await expect(row().locator('[data-staff-away-label]')).toHaveText(`Не назначать до ${shown}`);
  await row().getByRole('button', { name: 'Управлять' }).click();
  await expect(main(page).locator('[data-staff-away-current]')).toContainText(shown);
  await main(page).locator('[data-staff-away]').getByRole('button', { name: 'Снять отметку' }).click();
  await expect(main(page).getByRole('status')).toContainText('Отметка «Не назначать до» снята.');
  await expect(row().locator('[data-staff-away-label]')).toHaveCount(0);
});

test('реестр сотрудников сохраняет параметры при работе с доступом и отличает приглашения от учётных записей', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/staff?byRole=agent_l1&scope=active');
  const roster = main(page).locator('[data-staff-table]');
  const row = roster.getByRole('row').filter({ hasText: staffAccount('l1').email });
  await expect(row).toBeVisible();
  await expect(roster).not.toContainText(staffAccount('l2').email);
  await row.getByRole('button', { name: 'Управлять' }).click();
  await page.locator('#field-staff-role').selectOption('admin');
  await expect(page.locator('[data-role-preview]')).toContainText('Администратор портала управляет сотрудниками');
  await saveRole(page).click();
  await expect(main(page).locator('[data-role-confirm]')).toContainText(staffAccount('l1').email);
  await main(page).getByRole('link', { name: 'Отмена' }).click();
  await expect(page.locator('#staff-role-filter')).toHaveValue('agent_l1');
  await expect(row).toBeVisible();
  await main(page).locator('[data-scope="pending"]').click();
  await expect(main(page).locator('[data-staff]')).toHaveCount(0);
  await main(page).getByRole('link', { name: 'Сбросить фильтры' }).first().click();
  await expect(roster).toContainText(staffAccount('l2').email);
});
