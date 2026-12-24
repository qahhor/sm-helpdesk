import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { holdScripts } from './helpers/hold-scripts';

// Экран "Шаблоны ответов" (FR-AG-06; план HDR1, части А, Б и Е): список таблицей с поиском, новый шаблон и правка на
// своих страницах; ошибка не стирает введённые тексты и стоит у поля; модуль, который скрыла загрузка справочника,
// остаётся выбранным с пометкой.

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
  await page.goto('/ru/agent/settings/templates/new');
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
  await page.goto(`/ru/agent/settings/templates?q=e2e-hidden-${stamp}`);
  const row = main(page).getByRole('row').filter({ hasText: `/e2e-hidden-${stamp}` });
  await expect(row).toContainText('Скрытый модуль (скрыт)');
  await row.getByRole('link', { name: `/e2e-hidden-${stamp}` }).click();
  await expect(main(page).getByLabel('Модуль')).toHaveValue(module?.module_id ?? '');
  await expect(main(page).getByLabel('Модуль').locator('option:checked')).toHaveText('Скрытый модуль (скрыт)');
});

test('список шаблонов: поиск по названию, пустой результат, правка на странице шаблона', async ({ page }) => {
  const stamp = Date.now().toString(36);
  await dbRows(`insert into hdr_reply_templates (shortcut, title, body) values ($1, $2, '{"ru": "Текст", "uz": "Matn"}'), ($3, 'Другой', '{"ru": "Текст"}')`, [
    `e2e-a-${stamp}`,
    `Поиск ${stamp}`,
    `e2e-b-${stamp}`,
  ]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/templates');
  await main(page).getByRole('searchbox', { name: 'Код или название' }).fill(`поиск ${stamp}`);
  await main(page).getByRole('button', { name: 'Найти' }).click();
  const table = main(page).getByRole('table', { name: 'Шаблоны ответов' });
  await expect(table.getByRole('row')).toHaveCount(2);
  const row = table.getByRole('row').filter({ hasText: `/e2e-a-${stamp}` });
  await expect(row).toContainText('ru, uz');
  await expect(row).toContainText('включён');
  await main(page).getByRole('searchbox', { name: 'Код или название' }).fill(`нет-такого-${stamp}`);
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await expect(main(page).getByText('Ничего не нашлось')).toBeVisible();

  await page.goto(`/ru/agent/settings/templates?q=e2e-a-${stamp}`);
  await main(page).getByRole('link', { name: `/e2e-a-${stamp}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Поиск ${stamp}`);
  await main(page).getByLabel('Название').fill(`Исправлено ${stamp}`);
  await main(page).getByRole('button', { name: 'Сохранить шаблон' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Шаблон сохранён' })).toBeVisible();
  await expect(main(page).getByRole('table', { name: 'Шаблоны ответов' })).toContainText(`Исправлено ${stamp}`);
});

test('поиск по содержимому, замена перевода, копия и сохранение фильтров после правки', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const code = 'tpl-' + stamp;
  const title = 'Сверка платежа ' + stamp;
  const body = { ru: 'Подтвердите дату платежа', en: 'Payment date ' + stamp };
  await dbRows('insert into hdr_reply_templates (shortcut,title,body) values ($1,$2,$3)', [code, title, body]);
  await signInStaff(page, staffAccount('admin'));
  const path = '/ru/agent/settings/templates';
  const release = await holdScripts(page);
  await page.goto(path, { waitUntil: 'commit' });
  await main(page).locator('#templates-q').fill(body.en);
  release();
  const row = main(page).getByRole('row').filter({ hasText: '/' + code });
  await expect(page).toHaveURL(/q=Payment/);
  await expect(row.locator('p[lang=en]')).toContainText(body.en);
  await main(page).locator('#templates-translation').selectOption('uz');
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await expect(page).toHaveURL(/translation=uz/);
  await row.getByRole('link', { name: 'Создать копию' }).click();
  await expect(page.locator('[name=shortcut]')).toHaveValue('');
  await expect(page.locator('[name=isEnabled]')).not.toBeChecked();
  await expect(page.locator('[name=bodyRu]')).toHaveValue(body.ru);
  await page.locator('[data-preview-lang=uz]').click();
  await expect(page.locator('[data-template-preview]')).toContainText(body.ru);
  await expect(page.locator('[data-fallback]')).toBeVisible();
  await page.locator('[name=bodyUz]').fill('Tõlov sanasini tasdiqlang');
  await expect(page.locator('[data-template-preview]')).toContainText('Tõlov sanasini tasdiqlang');
  await expect(page.locator('[data-fallback]')).toHaveCount(0);
  await page.locator('[name=shortcut]').fill(code + '-copy');
  await main(page).getByRole('button', { name: 'Добавить шаблон' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Шаблон сохранён' })).toBeVisible();
  await expect(page).toHaveURL(/translation=uz/);
  await page.goto(path + '?q=/' + code + '&state=off');
  const copy = main(page).getByRole('row').filter({ hasText: '/' + code + '-copy' });
  await expect(copy).toContainText('выключен');
  await copy.getByRole('link', { name: '/' + code + '-copy', exact: true }).click();
  await page.locator('[name=title]').fill('Проверка копии');
  await main(page).getByRole('button', { name: 'Сохранить шаблон' }).click();
  await expect(copy).toContainText('Проверка копии');
  await expect(page.locator('#templates-q')).toHaveValue('/' + code);
  await expect(page).toHaveURL(/state=off/);
});
