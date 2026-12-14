import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Экран "Теги" (FR-AUTO-13; план HDR1, часть Е): удаление тега подтверждается окном, как у макросов, с числом
// обращений, с которых тег снимется.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Удаление тега требует свежего входа администратора: тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

test('удаление тега: окно подтверждения, отмена ничего не меняет, подтверждение удаляет', async ({ page }) => {
  const name = `e2e-тег-${Date.now().toString(36)}`;
  await dbRows(`insert into hdr_tags (name, color) values ($1, 'blue')`, [name]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/tags');
  const card = main(page).locator(`[data-tag-row="${name}"]`);
  await card.getByRole('button', { name: 'Удалить тег' }).click();
  const dialog = page.getByRole('dialog', { name: `Удалить тег «${name}»?` });
  await expect(dialog).toContainText('Тег не стоит ни на одном обращении.');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Удалить тег' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Тег удалён' })).toBeVisible();
  await expect(main(page).locator(`[data-tag-row="${name}"]`)).toHaveCount(0);
  expect(await dbRows(`select 1 from hdr_tags where name = $1`, [name])).toEqual([]);
});
