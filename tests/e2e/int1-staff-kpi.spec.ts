import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Показатели сотрудников (план INT1, шаг INT1-1, решение 0431): Customer Care видит всех и скачивает CSV, первая линия
// видит только себя и выгрузку не получает, продукту подраздела нет. Проверяется на ноутбуке.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');
const resetLimits = () => dbRows(`delete from hdc_rate_limits where code like 'metrics-export:user:%'`);

test.describe('Customer Care', () => {
  test.use({ storageState: storageStateOf('care') });

  test('видит показатели всех сотрудников, без мест, и скачивает CSV', async ({ page }) => {
    await page.goto('/ru/agent/metrics');
    await main(page).getByRole('navigation', { name: 'Разделы показателей' }).getByRole('link', { name: 'Сотрудники' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/metrics\/staff$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сотрудники');
    await expect(main(page).locator('[data-staff-scope="all"]')).toBeVisible();
    await expect(main(page).getByRole('heading', { name: 'Показатели сотрудников' })).toBeVisible();
    await expect(main(page).locator('[data-staff-kpi]').first()).toBeVisible();
    const search = main(page).getByRole('searchbox',{name:'Поиск по имени'});
    await search.fill('staff-no-match-9051');
    await expect(main(page).locator('[data-staff-kpi]')).toHaveCount(0);
    await search.clear();
    await main(page).getByRole('button',{name:'Сроки',exact:true}).click();
    await expect(main(page).getByRole('columnheader',{name:'Решение в срок'})).toBeVisible();
    await main(page).getByRole('button',{name:'Качество',exact:true}).click();
    await expect(main(page).getByRole('columnheader',{name:'Открыто заново'})).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

    await resetLimits();
    const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Выгрузить CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^smartup-hub-staff-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    const response = await page.request.get('/ru/agent/metrics/export?report=staff&period=30');
    expect(response.status()).toBe(200);
    const lines = (await response.body()).toString('utf8').slice(1).split('\r\n');
    expect(lines[0]).toBe(
      'Сотрудник;Роль;Обращений;Решено;Первых ответов;Первый ответ, медиана рабочих минут;Первый ответ в срок, %;Решение в срок, %;Оценок;Средняя оценка;Открыто заново;Открыто заново, %;Ответов;Заметок',
    );
  });
});

test.describe('первая линия', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('видит только свои показатели, выгрузки нет', async ({ page }) => {
    await page.goto('/ru/agent/metrics/staff');
    await expect(main(page).locator('[data-staff-scope="self"]')).toBeVisible();
    await expect(main(page).getByRole('heading', { name: 'Ваши показатели' })).toBeVisible();
    await expect(main(page).locator('[data-staff-kpi]')).toHaveCount(1);
    await expect(main(page).locator('[data-export]')).toHaveCount(0);
    await resetLimits();
    expect((await page.request.get('/ru/agent/metrics/export?report=staff&period=30')).status()).toBe(403);
  });
});

test.describe('продукт', () => {
  test.use({ storageState: storageStateOf('product') });

  test('подраздела нет: ни в колонке, ни по адресу', async ({ page }) => {
    await page.goto('/ru/agent/metrics');
    await expect(main(page).getByRole('navigation', { name: 'Разделы показателей' }).getByRole('link', { name: 'Сотрудники' })).toHaveCount(0);
    const response = await page.goto('/ru/agent/metrics/staff');
    expect(response?.status()).toBe(404);
  });
});

// Динамика и нагрузка (план INT1, шаг INT1-4, решение 0435): видят все сотрудники, по дням до 31 дня, по неделям дольше.
test.describe('динамика', () => {
  test.use({ storageState: storageStateOf('l1') });

  test('первая линия открывает "Динамику": график, таблица по дням, карта нагрузки; 90 дней по неделям', async ({ page }) => {
    await page.goto('/ru/agent/metrics?period=7');
    await main(page).getByRole('navigation', { name: 'Разделы показателей' }).getByRole('link', { name: 'Динамика' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/metrics\/trend\?period=7$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Динамика');
    await expect(main(page).locator('[data-trend-unit="day"]')).toBeVisible();
    await expect(main(page).getByRole('img', { name: 'Создано и решено по периодам' })).toBeVisible();
    await expect(main(page).locator('[data-trend-table] tbody tr')).toHaveCount(7);
    await expect(main(page).getByRole('heading', { name: 'Нагрузка по дням недели и часам' })).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await page.goto('/ru/agent/metrics/trend?period=90');
    await expect(main(page).locator('[data-trend-unit="week"]')).toBeVisible();
  });
});

// Verifix (план INT1, шаг INT1-6, решение 0436): экран администратора; на стенде ключей нет.
test.describe('Verifix', () => {
  test.use({ storageState: storageStateOf('admin') });

  test('администратор видит "Не подключено", включает и выключает выгрузку KPI', async ({ page }) => {
    await dbRows(`delete from hdc_settings where code = 'hrm.kpi_export_enabled'`);
    await page.goto('/ru/agent/settings');
    await main(page).getByRole('link', { name: 'Verifix' }).first().click();
    await expect(page).toHaveURL(/\/ru\/agent\/settings\/hrm$/);
    await expect(page.getByTestId('hrm-connection')).toContainText('Не подключено');
    await expect(page.getByTestId('hrm-staff').locator('li').first()).toBeVisible();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await page.getByTestId('hrm-export').getByRole('button', { name: 'Включить выгрузку' }).click();
    await expect(main(page).getByRole('status')).toContainText('Выгрузка KPI включена.');
    await page.getByTestId('hrm-export').getByRole('button', { name: 'Выключить выгрузку' }).click();
    await expect(main(page).getByRole('status')).toContainText('Выгрузка KPI выключена.');
    expect(await dbRows(`select value from hdc_settings where code = 'hrm.kpi_export_enabled'`)).toEqual([{ value: false }]);
  });

  test('привязка, график, сверка KPI и подтверждение снятия', async ({ page }) => {
    await page.goto('/ru/agent/settings/hrm?filter=free');
    const row = page.locator('[data-hrm-user]').first();
    const id = await row.getAttribute('data-hrm-user');
    const employee = page.locator('[data-hrm-user="' + id + '"]');
    await row.locator('summary').click();
    await expect(row.locator('input[name=employeeId]')).toBeVisible();
    expect(await row.locator('form').evaluate((form) => form.clientWidth > form.closest('li')!.clientWidth * 0.8)).toBe(true);
    await row.locator('input[name=employeeId]').fill('681043');
    await row.getByRole('button', { name: 'Привязать' }).click();
    await expect(main(page).getByRole('status')).toContainText('Сотрудник привязан');
    await expect(employee).toHaveCount(0);
    await page.locator('[data-filter="linked"]').click();
    await expect(page.locator('[data-filter="linked"]')).toHaveAttribute('aria-current', 'true');
    await expect(employee).toContainText('681043');
    await main(page).getByRole('searchbox').fill('681043');
    await main(page).getByRole('searchbox').press('Enter');
    await expect(page).toHaveURL(/find=681043/);
    await expect(employee).toContainText('681043');
    await dbRows(`insert into hdu_staff_workdays (user_id, day, at_work, planned_minutes)
      select $1, date_trunc('week', now() at time zone 'Asia/Tashkent')::date + i, i <> 1, case when i = 0 then 450 end
      from generate_series(0, 2) i`, [id]);
    await page.locator('[data-tab="week"]').click();
    const days = employee.locator('[data-day]');
    await expect(days).toHaveCount(7);
    await expect(days.first()).toContainText('7:30');
    await expect(days.nth(1)).toContainText('Не на работе');
    await expect(days.nth(2)).toContainText('На работе');
    await expect(days.nth(3)).toContainText('Нет данных');
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page.locator('[data-tab="kpi"]').click();
    await expect(page.locator('[data-tab="kpi"]')).toHaveAttribute('aria-current', 'page');
    await expect(employee).toContainText('681043');
    await employee.locator('summary').click();
    await expect(employee.getByText('Медиана ответа, мин')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await page.locator('[data-tab="people"]').click();
    await expect(page.locator('[data-tab="people"]')).toHaveAttribute('aria-current', 'page');
    await employee.locator('summary').filter({ hasText: 'Снять привязку' }).click();
    await expect(employee.getByRole('button', { name: 'Снять привязку' })).toBeVisible();
    await employee.getByRole('button', { name: 'Снять привязку' }).click();
    await dbRows('delete from hdu_staff_workdays where user_id = $1', [id]);
    await expect(main(page).getByRole('status')).toContainText('Привязка снята');
    await expect(employee).toHaveCount(0);
  });
});
