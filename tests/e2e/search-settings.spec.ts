import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInStaff, staffAccount } from './helpers/staff';

// Раздел "Поиск" настроек (план W6, задача 9; ответ владельца 0070, пункт 4): администратор ведёт синонимы, словарь
// узбекского и закрепление решений; неверная строка называется номером. Блок "Что клиенты ищут и не находят" на
// странице показателей видит администратор (решение 17). Браузерные тесты идут при SEARCH_PROVIDER=postgres: наборы
// хранятся и уходят в Typesense задачей, когда он включён.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Настройки меняет только свежий вход администратора (не старше 15 минут): тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');

test('администратор сохраняет синонимы, словарь и закрепление; неверная строка называется', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings');
  // Главная настроек: поиск по разделам вместо второго оглавления (решение 0305).
  await main(page).getByLabel('Поиск по разделам настроек').fill('синонимы');
  await main(page).getByRole('button', { name: 'Найти' }).click();
  await main(page).getByTestId('settings-found').getByRole('link', { name: 'Поиск', exact: true }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/search/);

  await expect(main(page).locator('[data-search-provider]')).toContainText('PostgreSQL');
  await expect(main(page).locator('[data-index-status]')).toContainText('Только хранение');
  await main(page).getByRole('button', { name: 'Обновить статус' }).click();
  await expect(main(page).locator('[data-search-sync]')).toBeDisabled();
  const draft = 'склад, ombor, warehouse\nнакладная => yuk xati, invoice';
  const editor = main(page).getByLabel('Наборы синонимов');
  await editor.fill(draft);
  const form = main(page).locator('form').filter({ has: page.locator('#search-synonyms') });
  await form.locator('summary[data-open-search]').click();
  const find = form.getByRole('searchbox', { name: 'Найти строку' });
  await find.fill('yfrkflyfz');
  await expect(form.getByRole('button', { name: 'Следующее совпадение' })).toBeEnabled();
  await find.press('Enter');
  await expect(editor).toBeFocused();
  expect(await editor.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd)))
    .toBe('накладная => yuk xati, invoice');
  await expect(editor).toHaveValue(draft);
  const pins = main(page).getByLabel('Правила закрепления');
  await pins.fill('возврат | 1042 | 2');
  await form.getByRole('button', { name: 'Проверить', exact: true }).click();
  await expect(form).toContainText('Ошибок в формате нет');
  await main(page).getByRole('button', { name: 'Сохранить синонимы' }).click();
  await expect(main(page).getByText('Синонимы сохранены.')).toBeVisible();
  await expect(main(page).getByLabel('Наборы синонимов')).toHaveValue('склад, ombor, warehouse\nнакладная => yuk xati, invoice');

  await expect(pins).toHaveValue('возврат | 1042 | 2');
  await main(page).getByLabel('Пары слово = основа').fill("to'lovlar = to'lov");
  await main(page).getByRole('button', { name: 'Сохранить словарь' }).click();
  await expect(main(page).getByText('Словарь сохранён.')).toBeVisible();

  await main(page).getByLabel('Правила закрепления').fill('накладная | 1042 | 99');
  await main(page).getByRole('button', { name: 'Сохранить правила' }).click();
  await expect(main(page).getByText('Раздел "Закрепление решений", строка 1')).toBeVisible();

  await expect(pins).toHaveValue('накладная | 1042 | 99');
  await expect(pins).toHaveAttribute('aria-invalid', 'true');
  await expect(pins).toBeFocused();
  await pins.fill('накладная | 1042 | 1');
  await main(page).getByRole('button', { name: 'Сохранить правила' }).click();
  await expect(main(page).getByText('Правила закрепления сохранены.')).toBeVisible();
  await pins.fill('');
  await expect(main(page).getByRole('button', { name: 'Сохранить правила' })).toBeDisabled();
  await main(page).locator('#curation').getByRole('button', { name: 'Отменить изменения' }).click();
  await expect(pins).toHaveValue('накладная | 1042 | 1');

  expect((await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});

test('страница показателей: блок запросов подсказки без результата у администратора', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  // Подраздел "База знаний" показателей (U1-5, решение 0305).
  await page.goto('/ru/agent/metrics/knowledge');
  const block = main(page).locator('[data-block="suggest-misses"]');
  await expect(block.getByRole('heading', { name: 'Что клиенты ищут и не находят' })).toBeVisible();
});
