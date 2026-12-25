import { expect, type Page, test } from '@playwright/test';
import { signInStaff, staffAccount } from './helpers/staff';

// Веха U2, шаг U2-10 (docs/archive/plans/U2.md): разделы сотрудника по холсту (страницы 5-9). Главная "Настроек" (метка Н1):
// разделы карточками по группам с описанием, поиск по разделам и последние изменения остаются.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'раздел проверяется на ноутбуке');
});
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

test('главная настроек: группы разделов карточками с описанием, карточка ведёт в раздел (Н1)', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings');
  const overview = main(page).getByTestId('settings-overview');
  for (const group of ['Команда', 'Обращения', 'Каналы', 'AI и знания', 'Портал']) await expect(overview.getByRole('heading', { level: 2, name: group })).toBeVisible();
  const card = overview.getByRole('link', { name: /^Теги/ });
  await expect(card).toContainText('цвета');
  await expect(main(page).getByTestId('settings-recent').or(main(page).getByText('Записей нет'))).toBeVisible();
  await card.click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/tags/);
});

test('главная рабочего места: имя и роль, действия в шапке, четыре счётчика (РМ1, РМ2)', async ({ page }) => {
  await signInStaff(page, staffAccount('l1'));
  await page.goto('/ru/agent');
  await expect(main(page).getByTestId('home-who')).toContainText('Первая линия');
  await expect(main(page).getByRole('link', { name: 'Обращение за клиента' })).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'Памятки первой линии' }).first()).toBeVisible();
  for (const queue of ['mine', 'new', 'breached', 'waiting']) await expect(main(page).locator(`[data-queue="${queue}"]`)).toBeVisible();
});

test('главная настроек: группа, поиск по термину, выход из пустого результата и сброс', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings?group=unknown');
  const home = main(page);
  const field = home.getByRole('searchbox', { name: 'Поиск по разделам настроек' });
  const group = home.getByLabel('Группа разделов');
  const results = home.getByTestId('settings-found');
  await expect(home.getByTestId('settings-overview').getByRole('link')).toHaveCount(19);
  await group.selectOption('team');
  await expect(results.getByRole('link')).toHaveCount(3);
  await field.fill('SLA');
  await expect(home.getByText('Искать во всех группах')).toBeVisible();
  await home.getByText('Искать во всех группах').click();
  await expect(results.getByRole('link', { name: 'Сроки и рабочее время', exact: true })).toBeVisible();
  await expect(field).toHaveValue('SLA');
  await field.fill('синонимы');
  await expect(results.getByRole('link', { name: 'Поиск', exact: true })).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue('синонимы');
  await home.getByRole('link', { name: 'Сбросить поиск' }).click();
  await expect(field).toHaveValue('');
  await expect(home.getByTestId('settings-overview').getByRole('link')).toHaveCount(19);
});

test('главная настроек: длинный запрос без совпадений не растягивает экран телефона', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.setViewportSize({ width: 320, height: 760 });
  const query = 'Q'.repeat(100);
  await page.goto('/ru/agent/settings?q=' + query);
  await expect(main(page).getByRole('heading', { name: 'Разделы не найдены' })).toBeVisible();
  await expect(main(page).getByRole('searchbox')).toHaveValue(query);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
