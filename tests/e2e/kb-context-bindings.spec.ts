import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { kbArticle, kbSection } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('an author saves screen and module placements, corrects duplicates and removes placements', async ({ page }) => {
  await dbRows(
    `insert into hdr_product_modules (code, name, screens)
     values ('binding_test_orders', '{"ru":"Заказы для проверки"}', '[{"code":"new","name":{"ru":"Новый заказ"}}]')
     on conflict (code) do nothing`,
  );
  const section = await kbSection('clients', { ru: 'Заказы' });
  const article = await kbArticle({ title: `Справка по экрану ${Date.now()}`, space: 'clients', section });
  await page.goto(`/ru/agent/solutions/${article.number}`);

  const form = page.getByRole('form', { name: 'Справка в Smartup' });
  const add = form.getByRole('button', { name: 'Добавить привязку' });
  const save = form.getByRole('button', { name: 'Сохранить привязки' });
  await add.click();
  const first = form.locator('fieldset').first();
  await first.getByLabel('Модуль', { exact: true }).selectOption('binding_test_orders');
  await first.getByLabel('Экран', { exact: true }).selectOption('new');
  await first.getByLabel('Позиция').fill('7');
  await add.click();
  const second = form.locator('fieldset').nth(1);
  await second.getByLabel('Модуль', { exact: true }).selectOption('binding_test_orders');
  await second.getByLabel('Экран', { exact: true }).selectOption('new');
  await save.click();
  await expect(form.getByRole('alert')).toContainText('повторяется');
  await second.getByLabel('Экран', { exact: true }).selectOption('');
  await second.getByLabel('Позиция').fill('3');
  await save.click();
  await expect(form.getByRole('status')).toHaveText('Привязки сохранены.');
  await page.reload();
  await expect(form.locator('fieldset')).toHaveCount(2);
  const screenRow = form.locator('fieldset').filter({ has: page.locator('option[value="new"]:checked') });
  const moduleRow = form.locator('fieldset').filter({ has: page.locator('option[value=""]:checked') });
  await expect(screenRow.getByLabel('Позиция')).toHaveValue('7');
  await expect(moduleRow.getByLabel('Позиция')).toHaveValue('3');
  await screenRow.getByRole('button', { name: 'Удалить привязку' }).click();
  await moduleRow.getByRole('button', { name: 'Удалить привязку' }).click();
  await save.click();
  await expect(form.getByRole('status')).toHaveText('Привязки сохранены.');
  await page.reload();
  await expect(form.locator('fieldset')).toHaveCount(0);
  await expect(add).toBeVisible();
});
