import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Экран "Шаблоны ответов" (FR-AG-06; план HDR1, части А и Б): ошибка не стирает введённые тексты и стоит у поля;
// модуль, который скрыла загрузка справочника, остаётся выбранным с пометкой.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Настройки меняет только свежий вход администратора (не старше 15 минут): тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

test('занятый код: тексты остаются в полях, ошибка у поля кода', async ({ page }) => {
  const code = `e2e-taken-${Date.now().toString(36)}`;
  await dbRows(`insert into hdr_reply_templates (shortcut, title, body) values ($1, 'Занятый', '{"ru": "Текст"}')`, [code]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/templates');
  const form = main(page).locator('form').filter({ has: page.getByRole('button', { name: 'Добавить шаблон' }) });
  await form.getByLabel('Код после "/"').fill(code);
  await form.getByLabel('Название').fill('Длинный шаблон');
  await form.getByLabel('Текст на русском').fill('Русский текст, который жалко потерять.');
  await form.getByLabel('Текст на узбекском').fill('Yo‘qotish achinarli matn.');
  await form.getByRole('button', { name: 'Добавить шаблон' }).click();
  await expect(form.getByRole('alert')).toContainText('Такой код уже есть у другого шаблона.');
  await expect(form.getByLabel('Код после "/"')).toHaveAttribute('aria-invalid', 'true');
  await expect(form.getByLabel('Код после "/"')).toHaveValue(code);
  await expect(form.getByLabel('Название')).toHaveValue('Длинный шаблон');
  await expect(form.getByLabel('Текст на русском')).toHaveValue('Русский текст, который жалко потерять.');
  await expect(form.getByLabel('Текст на узбекском')).toHaveValue('Yo‘qotish achinarli matn.');
});

test('модуль, скрытый загрузкой справочника, остаётся выбранным у шаблона с пометкой', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const [module] = await dbRows<{ module_id: string }>(`insert into hdr_product_modules (code, name, state) values ($1, '{"ru": "Скрытый модуль"}', 'passive') returning module_id`, [`e2e-hidden-${stamp}`]);
  await dbRows(`insert into hdr_reply_templates (shortcut, title, body, module_id) values ($1, 'Шаблон скрытого модуля', '{"ru": "Текст"}', $2)`, [`e2e-hidden-${stamp}`, module?.module_id]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/templates');
  const row = main(page).locator('details').filter({ hasText: `/e2e-hidden-${stamp}` });
  await expect(row.locator('summary')).toContainText('Скрытый модуль (скрыт)');
  await row.locator('summary').click();
  await expect(row.getByLabel('Модуль')).toHaveValue(module?.module_id ?? '');
  await expect(row.getByLabel('Модуль').locator('option:checked')).toHaveText('Скрытый модуль (скрыт)');
});
