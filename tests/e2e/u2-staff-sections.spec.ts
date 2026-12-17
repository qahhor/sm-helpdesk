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
  for (const group of ['Команда', 'Обращения', 'Каналы', 'AI и знания']) await expect(overview.getByRole('heading', { level: 2, name: group })).toBeVisible();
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
