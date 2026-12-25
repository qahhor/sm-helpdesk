import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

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
  // Отказ слышен программе экранного доступа, фокус стоит на поле с ошибкой, введённое на месте.
  await expect(form.getByRole('alert')).toContainText('Ничего не сохранено');
  await expect(form.getByLabel('P3: первый ответ, часов')).toBeFocused();
  await expect(form.getByLabel('P3: первый ответ, часов')).toHaveValue('15');
  // Негодный срок решения отмечен у своего поля.
  await form.getByLabel('P3: первый ответ, часов').fill('4');
  await form.getByLabel('P3: срок решения').fill('61');
  await form.getByRole('button', { name: 'Сохранить сроки' }).click();
  await expect(form.locator('#res-p3-error')).toHaveText('Укажите целое число от 1 до 60.');
  await expect(form.getByLabel('P3: срок решения')).toBeFocused();
  expect(await serious(page)).toEqual([]);
});

test('особый день и название праздника сохраняются строкой списка года', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla?tab=calendar');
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
  await page.goto('/ru/agent/settings/sla?tab=reminders');
  const timings = main(page).getByRole('form', { name: 'Напоминания и автозакрытие' });
  await expect(timings.getByLabel('Напомнить клиенту о нашем вопросе через')).toBeVisible();
  await expect(timings.getByRole('button', { name: 'Сохранить', exact: true })).toBeVisible();
  await page.goto('/ru/agent/settings/mail');
  await expect(main(page).getByRole('region', { name: 'Сроки напоминаний и автозакрытия' })).toHaveCount(0);
  await main(page).getByRole('link', { name: 'Сроки напоминаний и автозакрытия' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/sla\?tab=reminders$/);
  // Палитра команд: раздел настроек по названию.
  await page.goto('/ru/agent');
  await expect(page.locator('html')).toHaveAttribute('data-hotkeys', 'ready');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').fill('Уведомления и почта');
  await dialog.getByRole('option', { name: /Настройки \/ Уведомления и почта/ }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/settings\/mail$/);
});

test('график недели и добавление особого дня до сохранения', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla?tab=calendar');
  const calendar = main(page).locator('[data-week-editor]');
  await expect(calendar.locator('[name=from0]')).toBeDisabled();
  await calendar.locator('[name=from1]').fill('11:30');
  await calendar.getByRole('button', { name: 'Скопировать на будни' }).click();
  await expect(calendar.locator('[name=from5]')).toHaveValue('11:30');
  await expect(calendar.locator('[name=from6]')).toHaveValue('09:00');
  await calendar.locator('[name=to1]').fill('10:00');
  await expect(calendar.locator('[name=to1]')).toHaveAttribute('aria-invalid', 'true');
  await expect(calendar.locator('button[type=submit]')).toBeDisabled();
  await calendar.getByRole('button', { name: 'Отменить изменения' }).click();
  await expect(calendar.locator('[name=from1]')).toHaveValue('08:00');
  const list = main(page).locator('textarea[name=dates]').nth(1);
  const year = await list.getAttribute('data-year');
  const initial = await list.inputValue();
  const form = main(page).locator('[data-year-editor="' + year + '"]');
  await form.locator('[data-add-day]').click();
  await form.locator('input[type=date]').fill(year + '-03-19');
  await form.locator('select').selectOption('special');
  await form.locator('input[type=time]').first().fill('10:00');
  await form.locator('input[type=time]').last().fill('15:00');
  await form.locator('input[type=text]').fill('Короткий день');
  await form.getByRole('button', { name: 'Добавить в список' }).click();
  await expect(list).toHaveValue(/03-19 10:00-15:00 Короткий день/);
  await form.getByRole('button', { name: 'Убрать дату 19.03.' + year }).click();
  // Кнопка исчезла вместе с днём: фокус остаётся в редакторе года.
  await expect(form.locator('[data-remove-day]:focus, [data-add-day]:focus')).toHaveCount(1);
  await expect(list).toHaveValue(initial);
});

test('после сохранения сводка показывает новые сроки, а график сохраняется при перезагрузке', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla?tab=calendar');
  const calendar = main(page).locator('[data-week-editor]');
  const monday = calendar.locator('[name=from1]');
  const start = await monday.inputValue();
  await monday.fill('08:15');
  await calendar.getByRole('button', { name: 'Сохранить график' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Рабочее время сохранено' })).toBeVisible();
  await page.reload();
  await expect(monday).toHaveValue('08:15');
  await monday.fill(start);
  await calendar.getByRole('button', { name: 'Сохранить график' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Рабочее время сохранено' })).toBeVisible();
  await page.goto('/ru/agent/settings/sla');
  const form = main(page).getByRole('form', { name: 'Сроки по приоритетам' });
  const minutes = form.locator('#frm-p1');
  const prior = await minutes.inputValue();
  const hours = Number(await form.locator('#fr-p1').inputValue());
  const summary = main(page).locator('#summary-p1 dd').first();
  const old = await summary.innerText();
  const value = prior === '10' ? '9' : '10';
  await minutes.fill(value);
  await form.getByRole('button', { name: 'Сохранить сроки' }).click();
  await expect(summary).toHaveText((hours * 60 + Number(value)) + ' мин');
  await minutes.fill(prior);
  await form.getByRole('button', { name: 'Сохранить сроки' }).click();
  await expect(summary).toHaveText(old);
});

test('категория показывает собственный срок и возвращается к общему после очистки', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  const section = main(page).locator('[data-sla-category="A"]');
  const summary = section.locator('summary');
  const first = section.locator('[name="p1.minutes"]');
  const resolve = section.locator('[name="p1.resolution"]');
  const save = section.getByRole('button', { name: 'Сохранить категорию A' });
  await expect(summary).toContainText('0 / 4');
  await summary.click();
  await expect(first).toHaveValue('');
  await expect(first).toHaveAttribute('placeholder', /\d+/);
  // Только первый ответ: приоритет назван, введённое остаётся.
  await first.fill('10');
  await save.click();
  await expect(section.getByText('Заполните первый ответ и решение или оставьте оба пустыми.')).toBeVisible();
  await expect(first).toHaveValue('10');
  await resolve.fill('90');
  await save.click();
  await expect(summary).toContainText('1 / 4');
  await page.reload();
  await summary.click();
  await expect(section.locator('[name="p1.hours"]')).toHaveValue('0');
  await expect(first).toHaveValue('10');
  await expect(resolve).toHaveValue('90');
  await expect(section.getByText('Свой срок категории')).toHaveCount(1);
  await section.locator('[name="p1.hours"]').clear();
  await first.clear();
  await resolve.clear();
  await save.click();
  await expect(summary).toContainText('0 / 4');
  await expect(section.getByText('Общий срок', { exact: true })).toHaveCount(4);
});

test('пересчёт сроков открытых обращений: число затронутых видно до запуска (план HDR2, 0.3)', async ({ page, browser }) => {
  const number = await createClientTicket(browser, 'Пересчёт сроков');
  await expect.poll(async () => (await dbRows(`select 1 from hdt_tickets where number = $1 and sla_terms is not null`, [number])).length).toBe(1);
  // Срок решения сдвинут прямо в базе: так же он расходится с графиком после правки праздников, а общий календарь
  // прогона не меняется. Запуск здесь не нажимается: он пересчитал бы сроки, которые выставили себе соседние тесты.
  // Сам пересчёт держит tests/integration/sla-recalc.test.ts.
  await dbRows(`update hdt_tickets set resolution_due_on = resolution_due_on + interval '1 day' where number = $1`, [number]);
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla?tab=calendar');
  const block = main(page).locator('[data-sla-recalc]');
  await expect(block.getByRole('button', { name: 'Пересчитать' })).toHaveCount(0);
  await block.getByRole('button', { name: 'Проверить обращения' }).click();
  await expect(block.getByRole('status')).toContainText('Срок изменится у обращений:');
  await block.getByRole('button', { name: 'Пересчитать' }).click();
  // Подтверждение называет число ещё раз, отмена ничего не запускает.
  const dialog = page.getByRole('dialog', { name: 'Пересчитать сроки обращений?' });
  await expect(dialog).toContainText(/Сроки изменятся у обращений: \d+/);
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(block).not.toContainText('Пересчёт запущен');
});

test('линии и каналы: одна кнопка, негодное значение названо у поля, введённое остаётся (план HDR2, 1.1 и 1.2)', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/sla');
  await main(page).getByRole('link', { name: 'Линии и каналы' }).click();
  await expect(page).toHaveURL(/tab=lines$/);
  const form = main(page).getByRole('form', { name: 'Линии и каналы' });
  const live = form.getByRole('region', { name: 'Первый ответ в живом чате' }).getByLabel('Рабочих минут');
  const unidentified = form.getByRole('region', { name: 'Обращения из "Неопознанных"' }).getByLabel('Рабочих часов');
  const save = form.getByRole('button', { name: 'Сохранить', exact: true });
  const before = await unidentified.inputValue();
  await unidentified.fill(before === '6' ? '7' : '6');
  // Предел поля держит и сервер: ограничение браузера снято, как у старого браузера.
  await live.evaluate((input: HTMLInputElement) => input.removeAttribute('max'));
  await live.fill('500');
  await save.click();
  await expect(live).toHaveAttribute('aria-invalid', 'true');
  await expect(live).toBeFocused();
  await expect(live).toHaveValue('500');
  await expect(form.getByText('Укажите целое число от 1 до 120.')).toBeVisible();
  await expect(unidentified).toHaveValue(before === '6' ? '7' : '6');
  expect(await serious(page)).toEqual([]);
  await live.fill('3');
  await save.click();
  await expect(form.getByRole('status').filter({ hasText: 'Изменения сохранены' })).toBeVisible();
  await page.reload();
  await expect(unidentified).toHaveValue(before === '6' ? '7' : '6');
  await unidentified.fill(before);
  await save.click();
  await expect(form.getByRole('status').filter({ hasText: 'Изменения сохранены' })).toBeVisible();
});
