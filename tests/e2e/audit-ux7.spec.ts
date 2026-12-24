import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// UX7-а (план docs/archive/plans/UX7.md, решения 3, 4, 5): журнал аудита называет обращение номером (А4), листается назад (А7),
// из раздела настроек одно нажатие ведёт к его истории (Н6).

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

test.use({ storageState: storageStateOf('admin') });

const main = (page: Page) => page.getByRole('main');
const seriousAxe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('действие с обращением видно в журнале как "Обращение SUP-<номер>", ссылка ведёт ко всем записям обращения', async ({ page, browser }) => {
  const number = await createClientTicket(browser);
  // Просмотр обращения сотрудником пишет запись журнала (чтение).
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect
    .poll(async () => (await dbRows(`select 1 from hdc_audit_log a join hdt_tickets t on a.object_id = t.ticket_id::text where t.number = $1`, [number])).length)
    .toBeGreaterThan(0);

  await page.goto(`/ru/agent/settings/audit?object=SUP-${number}&reads=show`);
  const ref = main(page).getByRole('link', { name: `Обращение SUP-${number}` }).first();
  await expect(ref).toBeVisible();
  await ref.click();
  await expect(page).toHaveURL(/object=[0-9a-f-]{36}/);
  await expect(main(page).getByRole('link', { name: `Обращение SUP-${number}` }).first()).toBeVisible();
  expect(await seriousAxe(page)).toEqual([]);
});

test('"Дальше", затем "Назад" возвращает первую страницу; на первой странице "Назад" нет', async ({ page }) => {
  // Свои 60 записей с уникальным автором-меткой: отбор по автору отсекает записи параллельных тестов. Время записей
  // разное, чтобы порядок не зависел от равенства времени. Подготовка данных под суперпользователем.
  const mark = randomUUID();
  await dbRows(
    `insert into hdc_audit_log (actor_type, actor_id, action, object_type, object_id, created_on)
     select 'staff', $1, 'server.updated', 'server', 'e2e-ux7-page-' || g, now() - g * interval '1 second' from generate_series(1, 60) g`,
    [mark],
  );
  await page.goto(`/ru/agent/settings/audit?actor=${mark}`);
  const paging = main(page).getByRole('navigation', { name: 'Журнал аудита' });
  const objects = () => main(page).getByRole('link', { name: /^e2e-ux7-page-\d+$/ }).allInnerTexts();
  await expect(main(page).getByRole('link', { name: /^e2e-ux7-page-\d+$/ })).toHaveCount(50);
  await expect(paging.getByRole('link', { name: 'Назад' })).toHaveCount(0);
  const first = await objects();
  expect(first[0]).toBe('e2e-ux7-page-1');

  await paging.getByRole('link', { name: 'Следующие 50 записей' }).click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(main(page).getByRole('link', { name: /^e2e-ux7-page-\d+$/ })).toHaveCount(10);
  const second = await objects();
  expect(second.filter((id) => first.includes(id))).toEqual([]);
  await expect(paging.getByRole('link', { name: 'Назад' })).toBeVisible();
  await expect(paging.getByRole('link', { name: 'К новым записям' })).toBeVisible();

  await paging.getByRole('link', { name: 'Назад' }).click();
  await expect(page).toHaveURL(/before=/);
  await expect(main(page).getByRole('link', { name: /^e2e-ux7-page-\d+$/ })).toHaveCount(50);
  expect(await objects()).toEqual(first);
  await expect(paging.getByRole('link', { name: 'Назад' })).toHaveCount(0);
  await expect(paging.getByRole('link', { name: 'Следующие 50 записей' })).toBeVisible();
  expect(await seriousAxe(page)).toEqual([]);
});

test('"История изменений" в сроках открывает журнал с отбором по настройкам', async ({ page }) => {
  await page.goto('/ru/agent/settings/sla');
  await main(page).getByRole('link', { name: 'История изменений' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/audit\?group=settings/);
  await expect(page.getByLabel('Раздел', { exact: true })).toHaveValue('settings');
  // В журнале ссылки на историю нет: это сам журнал.
  await expect(main(page).getByRole('link', { name: 'История изменений' })).toHaveCount(0);
  expect(await seriousAxe(page)).toEqual([]);
});

test('сотрудник поддержки не видит ссылку "История изменений" в каналах', async ({ browser }) => {
  const context = await browser.newContext({ storageState: storageStateOf('care') });
  const page = await context.newPage();
  await page.goto('/ru/agent/settings/channels');
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'История изменений' })).toHaveCount(0);
  await context.close();
});

test('вид автора, карточка события и история всех авторов на узком экране', async ({ page }) => {
  const id = randomUUID();
  await dbRows(`insert into hdc_audit_log (actor_type, actor_id, action, object_type, object_id, diff)
    values ('staff', $1, 'server.updated', 'server', $2, '{"name":{"from":"West","to":"East"}}'),
           ('system', null, 'server.added', 'server', $2, null)`, [randomUUID(), id]);
  await page.goto('/ru/agent/settings/audit?object=' + id);
  await page.locator('#audit-author').selectOption('staff');
  await main(page).getByRole('button', { name: 'Показать', exact: true }).click();
  const rows = main(page).locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(main(page).getByRole('link', { name: 'Выгрузить в CSV' })).toHaveAttribute('href', /source=staff/);
  await page.setViewportSize({ width: 360, height: 800 });
  await rows.locator('summary').click();
  await expect(rows.getByText('server.updated', { exact: true })).toBeVisible();
  await expect(rows.getByText('Было', { exact: true })).toBeVisible();
  await expect(rows.getByText('Стало', { exact: true })).toBeVisible();
  await expect(rows).toContainText('West');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  expect(await seriousAxe(page)).toEqual([]);
  await rows.getByRole('link', { name: id, exact: true }).click();
  await expect(rows).toHaveCount(2);
  expect(new URL(page.url()).searchParams.has('source')).toBe(false);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#audit-from').fill('2026-12-10');
  await page.locator('#audit-to').fill('2026-12-01');
  await main(page).getByRole('button', { name: 'Показать', exact: true }).click();
  await expect(page.locator('#audit-period-error')).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(main(page).getByRole('link', { name: 'Выгрузить в CSV' })).toHaveCount(0);
});
