import { expect, type Page, test } from '@playwright/test';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// Веха U2, шаг U2-4а (docs/archive/plans/U2.md; решение 0384): правила UX листа UX холста.

const main = (page: Page) => page.getByRole('main');

test.describe('обязательное поле', () => {
  test.use({ storageState: storageStateOf('care') });

  test('звёздочка после подписи цветом ошибки, у необязательного поля её нет', async ({ page }) => {
    await page.goto('/ru/agent/account');
    const label = main(page).locator('label', { hasText: 'Текущий пароль' });
    expect(await label.evaluate((node) => getComputedStyle(node, '::after').content)).toContain('*');
    const color = await label.evaluate((node) => getComputedStyle(node, '::after').color);
    expect(color).not.toBe(await label.evaluate((node) => getComputedStyle(node).color));
  });
});

test.describe('полоса сохранения', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  // Настройки AI общие для всей базы: тест не сохраняет и идёт в одном проекте.
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'общие настройки, один проект');
  });

  test('после правки "Есть несохранённые изменения" и "Отменить", которое возвращает значение; подсказка Alt+S', async ({ page }) => {
    await signInStaff(page, staffAccount('admin'));
    await page.goto('/ru/agent/settings/ai');
    const bar = main(page).locator('[data-save-bar]').first();
    await expect(bar.locator('[data-key-hint]')).toContainText('Alt+S');
    await expect(bar.getByRole('status')).toHaveText('');
    await expect(bar.getByRole('button', { name: 'Отменить' })).toHaveCount(0);
    const field = main(page).getByLabel('Вызовов в сутки на пользователя');
    const before = await field.inputValue();
    await field.fill('777');
    await expect(bar.getByRole('status')).toHaveText('Есть несохранённые изменения. Они попадут в журнал аудита.');
    await bar.getByRole('button', { name: 'Отменить' }).click();
    await expect(field).toHaveValue(before);
    await expect(bar.getByRole('status')).toHaveText('');
  });
});

test.describe('подсказки клавиш', () => {
  test.use({ storageState: storageStateOf('l2') });

  test('видны всегда у полосы сохранения и выключаются в профиле сразу и после перехода', async ({ page }) => {
    await page.goto('/ru/agent/account');
    const zone = page.locator('[data-zone="agent"]');
    await expect(zone).toHaveAttribute('data-key-hints', 'on');
    const toggle = main(page).getByLabel('Показывать подсказки клавиш');
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(zone).toHaveAttribute('data-key-hints', 'off');
    await page.reload();
    await expect(page.locator('[data-zone="agent"]')).toHaveAttribute('data-key-hints', 'off');
    await expect(main(page).getByLabel('Показывать подсказки клавиш')).not.toBeChecked();
    await main(page).getByLabel('Показывать подсказки клавиш').check();
    await expect(zone).toHaveAttribute('data-key-hints', 'on');
  });
});
