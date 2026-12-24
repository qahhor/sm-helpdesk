import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { openArticleTab } from './helpers/kb';
import { kbArticle, kbSection } from './helpers/kb-reader';
import { pickBeyondFirstPage } from './helpers/srch1-picker';
import { storageStateOf } from './helpers/staff';

test.use({ storageState: storageStateOf('l1') });

test('p083. Подбор кодов привязки за первой порцией, сохранение и сброс экрана при смене модуля', async ({ page }) => {
  const prefix = 'b' + randomUUID().slice(0, 8);
  const article = await kbArticle({ title: 'Привязка ' + prefix, space: 'clients', section: await kbSection('clients', { ru: 'Заказы' }) });
  const screens = Array.from({ length: 46 }, (_, index) => ({
    code: 'form' + (index + 10), name: { ru: 'Экран ' + prefix + (index + 10) },
  }));
  const other = { code: 'other', name: { ru: 'Экран ' + prefix + '56' } };
  const modules = await dbRows<{ code: string }>(`insert into hdr_product_modules (code, name, screens, state)
    select $1 || n, jsonb_build_object('ru', 'Модуль ' || $1 || n), case when n=55 then $2::jsonb else $3::jsonb end,
      case when n=56 then 'passive' else 'active' end from generate_series(10,56) n returning code`,
    [prefix, JSON.stringify(screens), JSON.stringify([other])]);
  try {
    await page.goto('/ru/agent/solutions/' + article.number);
    await openArticleTab(page, 'Связи');
    const form = page.getByRole('form', { name: 'Справка в Smartup' });
    await form.getByRole('button', { name: 'Добавить привязку' }).click();
    // Во время подбора диалог скрывает форму из дерева доступности.
    // Сверяем прежний ID нативного поля в той же строке до нажатия Enter.
    const row = page.locator('form[aria-labelledby] fieldset:has(select[id*="-screen-"])').first();
    const moduleField = row.getByLabel('Модуль', { exact: true });
    const screen = row.getByLabel('Экран', { exact: true });
    await expect(screen).toBeDisabled();
    const code = prefix + '55';
    const options = { keep: true, rowState: true };
    await pickBeyondFirstPage(moduleField, code, 'Модуль ' + code, 'Модуль ' + prefix + '56', options);
    await expect(screen).toBeEnabled();
    await pickBeyondFirstPage(screen, 'form55', 'Экран ' + code, other.name.ru, options);
    const save = form.getByRole('button', { name: 'Сохранить привязки' });
    await save.click();
    await expect(form.getByRole('status')).toHaveText('Привязки сохранены.');
    await page.reload();
    await expect(moduleField).toHaveValue(code);
    await expect(screen).toHaveValue('form55');
    await moduleField.selectOption(prefix + '10');
    await expect(screen).toHaveValue('');
    await expect(screen.locator('option[value=form55]')).toHaveCount(0);
    await expect(screen.locator('option[value=other]')).toContainText(other.name.ru);
    await save.click();
    await expect(form.getByRole('status')).toHaveText('Привязки сохранены.');
    await page.reload();
    await expect(moduleField).toHaveValue(prefix + '10');
    await expect(screen).toHaveValue('');
  } finally {
    const codes = modules.map(row => row.code);
    await dbRows('delete from hdk_context_links where module_code = any($1)', [codes]);
    await dbRows('delete from hdr_product_modules where code = any($1)', [codes]);
  }
});

test('an author saves screen and module placements, corrects duplicates and removes placements', async ({ page }) => {
  await dbRows(
    `insert into hdr_product_modules (code, name, screens)
     values ('binding_test_orders', '{"ru":"Заказы для проверки"}', '[{"code":"new","name":{"ru":"Новый заказ"}}]')
     on conflict (code) do nothing`,
  );
  const section = await kbSection('clients', { ru: 'Заказы' });
  const article = await kbArticle({ title: `Справка по экрану ${Date.now()}`, space: 'clients', section });
  await page.goto(`/ru/agent/solutions/${article.number}`);

  await openArticleTab(page, 'Связи');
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
