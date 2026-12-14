import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signInStaff, staffAccount } from './helpers/staff';

// Экран "Сроки и рабочее время" после третьей очереди аудита удобства (план UX3, решение 0316; аудит 06.12.2026, С6, С7,
// С9, Н3, остаток Н2): предпросмотр сроков до сохранения, ошибка у поля, особые дни и названия праздников, сроки
// напоминаний на этом же экране, разделы настроек в палитре команд.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'настройки проверяются на ноутбуке');
});
// Настройки меняет только свежий вход администратора (не старше 15 минут): тест входит сам, без сохранённой сессии.
test.use({ storageState: { cookies: [], origins: [] } });

const main = (page: Page) => page.getByRole('main');
const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);

test('предпросмотр показывает сроки по несохранённым значениям, ошибка порядка сроков у поля приоритета', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  const form = main(page).getByRole('form', { name: 'Сроки по приоритетам' });
  const preview = main(page).getByRole('region', { name: 'Проверка сроков' });
  // Обращение в пятницу 27.11.2026 в 15:00, P3: первый ответ 4 часа, решение 2 рабочих дня.
  await preview.getByLabel('Обращение создано').fill('2026-11-27T15:00');
  await form.getByLabel('P3: первый ответ, часов').fill('4');
  await form.getByLabel('P3: первый ответ, минут').fill('0');
  await form.getByLabel('P3: срок решения').fill('2');
  await form.getByLabel('P3: единица срока решения').selectOption('days');
  await expect(preview.locator('[data-preview="p3"] [data-due="first"]')).toContainText('19:00');
  // Первый ответ 6 часов: до 20:00 пятницы остаётся 5, ещё час в субботу с 09:00.
  await form.getByLabel('P3: первый ответ, часов').fill('6');
  await expect(preview.locator('[data-preview="p3"] [data-due="first"]')).toContainText('10:00');
  // Первый ответ позже решения: предпросмотр предупреждает, сохранение называет поле.
  await form.getByLabel('P3: срок решения').fill('1');
  await form.getByLabel('P3: первый ответ, часов').fill('15');
  await expect(preview.locator('[data-preview="p3"]')).toContainText('Первый ответ позже решения');
  await form.getByRole('button', { name: 'Сохранить сроки' }).click();
  const error = form.locator('#fr-p3-error');
  await expect(error).toHaveText('Первый ответ не может быть позже срока решения.');
  await expect(form.getByLabel('P3: первый ответ, часов')).toHaveAttribute('aria-invalid', 'true');
  // Введённые значения остаются в полях после ошибки.
  await expect(form.getByLabel('P3: первый ответ, часов')).toHaveValue('15');
  expect(await serious(page)).toEqual([]);
});

test('особый день и название праздника сохраняются строкой списка года', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  const year = Number(await main(page).locator('textarea[name="dates"]').nth(1).getAttribute('data-year'));
  const field = main(page).getByLabel(`Праздники и особые дни ${year} года`);
  const before = await field.inputValue();
  const line = `${year}-03-07 09:00-17:00 Перенос`;
  await field.fill(`${year}-03-21 Навруз\n${line}`);
  await main(page).getByRole('button', { name: `Сохранить ${year} год` }).click();
  // В декабре рядом стоит подсказка о празднике следующего года (тоже role=status): ищем итог по тексту.
  await expect(main(page).getByRole('status').filter({ hasText: 'Праздники и особые дни сохранены' })).toBeVisible();
  await expect(main(page).getByLabel(`Праздники и особые дни ${year} года`)).toHaveValue(`${year}-03-07 09:00-17:00 Перенос\n${year}-03-21 Навруз`);
  // Ошибочная строка называется номером, ничего не сохраняется.
  const wrong = `${year}-03-21 Навруз\n${year}-03-07 17:00-09:00`;
  await main(page).getByLabel(`Праздники и особые дни ${year} года`).fill(wrong);
  await main(page).getByRole('button', { name: `Сохранить ${year} год` }).click();
  await expect(main(page).getByRole('alert').filter({ hasText: 'Строка 2' })).toBeVisible();
  // Вставленный список остаётся в поле, поле отмечено ошибкой (план HDR1, Б).
  await expect(main(page).getByLabel(`Праздники и особые дни ${year} года`)).toHaveValue(wrong);
  await expect(main(page).getByLabel(`Праздники и особые дни ${year} года`)).toHaveAttribute('aria-invalid', 'true');
  // Прежнее содержимое года возвращается.
  await main(page).getByLabel(`Праздники и особые дни ${year} года`).fill(before);
  await main(page).getByRole('button', { name: `Сохранить ${year} год` }).click();
  // В декабре рядом стоит подсказка о празднике следующего года (тоже role=status): ищем итог по тексту.
  await expect(main(page).getByRole('status').filter({ hasText: 'Праздники и особые дни сохранены' })).toBeVisible();
});

test('сроки напоминаний на экране сроков, из почты ведёт ссылка, раздел находится в палитре команд', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  const timings = main(page).getByRole('region', { name: 'Сроки напоминаний и автозакрытия' });
  await expect(timings.getByLabel('Напомнить клиенту о нашем вопросе через')).toBeVisible();
  await expect(timings.getByRole('button', { name: 'Сохранить сроки напоминаний' })).toBeVisible();
  await page.goto('/ru/agent/settings/mail');
  await expect(main(page).getByRole('region', { name: 'Сроки напоминаний и автозакрытия' })).toHaveCount(0);
  await main(page).getByRole('link', { name: 'Сроки напоминаний и автозакрытия' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/sla#sla-timings$/);
  // Палитра команд: раздел настроек по названию.
  await page.goto('/ru/agent');
  await expect(page.locator('html')).toHaveAttribute('data-hotkeys', 'ready');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').fill('Уведомления и почта');
  await dialog.getByRole('option', { name: /Настройки \/ Уведомления и почта/ }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/mail$/);
});
