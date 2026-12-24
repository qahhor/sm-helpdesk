import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Экран "Модули продукта" (FR-ADM-04; план HDR2, 0.1): администратор ведёт справочник сам, загрузка сначала показывает
// изменения.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Справочник один на всю базу прогона: тесты файла идут по очереди, а "заменить" только проверяется, без загрузки,
// иначе скрылись бы модули тестов, которые идут рядом. Саму замену держит tests/integration/modules-directory.test.ts.
test.describe.configure({ mode: 'serial' });
// Изменение требует свежего входа администратора: тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const PATH = '/ru/agent/settings/modules';
const main = (page: Page) => page.getByRole('main');
const row = (page: Page, code: string) => main(page).locator(`[data-module-row="${code}"]`);
const notice = (page: Page, text: string) => expect(main(page).getByRole('status').filter({ hasText: text })).toBeVisible();

test('добавить модуль, перевести, скрыть с числом обращений и вернуть', async ({ page }) => {
  const code = 'e2e.' + Date.now().toString(36);
  await signInStaff(page, staffAccount('admin'));
  await page.goto(PATH);
  await main(page).getByRole('link', { name: 'Добавить модуль' }).click();
  const form = main(page).locator('[data-module-form]');
  // Отказ не стирает введённое и называет поле.
  await form.getByLabel('Код').fill('код');
  await form.getByLabel('Название на русском').fill('Склад ' + code);
  await form.getByRole('button', { name: 'Добавить' }).click();
  await expect(form.getByLabel('Код')).toHaveAttribute('aria-invalid', 'true');
  await expect(form.getByLabel('Название на русском')).toHaveValue('Склад ' + code);
  await form.getByLabel('Код').fill(code);
  await form.getByRole('button', { name: 'Добавить' }).click();
  await notice(page, 'Модуль добавлен');
  await expect(row(page, code)).toContainText('нет: uz, en');
  // Занятый код: у поля своя причина, а не подсказка о допустимых знаках.
  await main(page).getByRole('link', { name: 'Добавить модуль' }).click();
  await form.getByLabel('Код').fill(code);
  await form.getByLabel('Название на русском').fill('Повтор');
  await form.getByRole('button', { name: 'Добавить' }).click();
  await expect(form.getByText('Этот код уже занят другим модулем.')).toBeVisible();
  await page.goto(PATH);

  await row(page, code).getByRole('link', { name: 'Склад ' + code, exact: true }).click();
  await form.getByLabel('Название на узбекском').fill('Ombor');
  await form.getByLabel('Название на английском').fill('Stock');
  await form.getByRole('button', { name: 'Сохранить' }).click();
  await notice(page, 'Модуль сохранён');
  await expect(row(page, code)).toContainText('есть');
  expect(await dbRows(`select name from hdr_product_modules where code = $1`, [code])).toEqual([{ name: { ru: 'Склад ' + code, uz: 'Ombor', en: 'Stock' } }]);

  await row(page, code).getByRole('button', { name: 'Скрыть' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('обращений: 0, шаблонов: 0, правил: 0');
  await dialog.getByRole('button', { name: 'Скрыть' }).click();
  await notice(page, 'Модуль скрыт');
  await expect(row(page, code)).toHaveCount(0);
  await main(page).getByRole('link', { name: /^Скрытые/ }).click();
  await row(page, code).getByRole('button', { name: 'Вернуть' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вернуть' }).click();
  await notice(page, 'Модуль возвращён');
});

test('порядок меняется стрелками', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const [a, b] = [`e2e.a.${stamp}`, `e2e.b.${stamp}`];
  await dbRows(`insert into hdr_product_modules (code, name, order_no) values ($1, '{"ru": "Первый"}', 9001), ($2, '{"ru": "Второй"}', 9002)`, [a, b]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto(PATH);
  const codes = async () => (await main(page).locator('[data-module-row]').evaluateAll((rows) => rows.map((item) => item.getAttribute('data-module-row')))).filter((code) => code === a || code === b);
  expect(await codes()).toEqual([a, b]);
  await row(page, b).getByRole('button', { name: 'Поднять «Второй»' }).click();
  await expect.poll(codes).toEqual([b, a]);
  // Место названо программе экранного доступа, фокус остался на стрелке: модуль сдвигают дальше с клавиатуры.
  await expect(main(page).getByRole('status').filter({ hasText: /«Второй»: место \d+ из \d+/ })).toBeAttached();
  await expect(row(page, b).getByRole('button', { name: 'Поднять «Второй»' })).toBeFocused();
  await row(page, b).getByRole('button', { name: 'Опустить «Второй»' }).press('Enter');
  await expect.poll(codes).toEqual([a, b]);
  await expect(row(page, b).getByRole('button', { name: /«Второй»$/ }).and(page.locator(':focus'))).toHaveCount(1);
  // При поиске порядок не меняется: соседей не видно.
  await page.goto(`${PATH}?find=${b}`);
  await expect(row(page, b).getByRole('button', { name: 'Опустить «Второй»' })).toBeDisabled();
  await dbRows(`delete from hdr_product_modules where code in ($1, $2)`, [a, b]);
});

test('скачанный файл проверяется и дополняет справочник, "заменить" называет скрываемые модули', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const [kept, extra] = [`e2e.k.${stamp}`, `e2e.x.${stamp}`];
  await dbRows(`insert into hdr_product_modules (code, name, order_no) values ($1, '{"ru": "Остаётся"}', 9001), ($2, '{"ru": "Лишний"}', 9002)`, [kept, extra]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto(PATH);
  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Скачать файл' }).click()]);
  const records = JSON.parse(await readFile(await download.path(), 'utf8')) as { code: string; name: { ru: string } }[];
  expect(records.map((item) => item.code)).toEqual(expect.arrayContaining([kept, extra]));

  await main(page).getByRole('link', { name: 'Загрузить файл' }).click();
  const pick = (content: unknown) => main(page).getByLabel('Файл JSON').setInputFiles({ name: 'modules.json', mimeType: 'application/json', buffer: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content)) });
  const preview = main(page).locator('[data-import-preview]');
  const check = () => main(page).getByRole('button', { name: 'Проверить файл' }).click();
  await pick(records);
  await check();
  await expect(preview).toContainText('Загружать нечего');
  await pick('[\n  { "code": "x" }\n]');
  await check();
  await expect(main(page).getByRole('alert')).toContainText('Запись 1, строка 2: проверьте поле name.');

  await pick([{ code: kept, name: { ru: 'Новое имя' } }]);
  await main(page).getByLabel('Заменить справочник').check();
  await check();
  await expect(preview.locator('[data-import-group="hidden"]')).toContainText(`Лишний (${extra})`);
  // Другой режим: прежний предпросмотр пропадает, загрузить можно только показанное.
  await main(page).getByLabel('Дополнить справочник').check();
  await expect(preview).toHaveCount(0);
  await check();
  await expect(preview.locator('[data-import-group="updated"]')).toContainText(`Новое имя (${kept}): название`);
  await expect(preview.locator('[data-import-group="hidden"]')).toHaveCount(0);
  await preview.getByRole('button', { name: 'Загрузить' }).click();
  await notice(page, 'Справочник загружен');
  await expect(row(page, kept)).toContainText('Новое имя');
  expect(await dbRows(`select code, state from hdr_product_modules where code in ($1, $2) order by code`, [kept, extra])).toEqual([{ code: kept, state: 'active' }, { code: extra, state: 'active' }]);
  await dbRows(`delete from hdr_product_modules where code in ($1, $2)`, [kept, extra]);
});
