import { expect, type Page, test } from '@playwright/test';
import { clientTicket } from './helpers/agent-workplace';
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

test('создание, цвет, повтор названия без потери ввода и правка с сохранением отбора', async ({ page }) => {
  const name = 'Склад ' + Date.now().toString(36);
  const path = '/ru/agent/settings/tags';
  await signInStaff(page, staffAccount('admin'));
  await page.goto(path + '?edit=new');
  const editor = main(page).locator('[data-tag-editor]');
  const field = editor.getByLabel('Название', { exact: true });
  await field.fill(name);
  await editor.getByLabel('Бирюзовый', { exact: true }).check();
  await expect(editor.locator('[data-tag-preview] [data-tag]')).toHaveText(name);
  await editor.getByRole('button', { name: 'Создать тег' }).click();
  const row = main(page).locator('[data-tag-row="' + name + '"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Бирюзовый');
  await main(page).getByRole('link', { name: 'Новый тег' }).click();
  await field.fill(name.toUpperCase());
  await editor.getByLabel('Оранжевый', { exact: true }).check();
  await editor.getByRole('button', { name: 'Создать тег' }).click();
  await expect(editor.getByRole('alert')).toContainText('уже есть');
  await expect(field).toHaveValue(name.toUpperCase());
  await expect(editor.getByLabel('Оранжевый', { exact: true })).toBeChecked();
  // Повторная отправка без нового выбора цвета должна взять именно выбранный вариант.
  const other = 'Отгрузка ' + Date.now().toString(36);
  await field.fill(other);
  await editor.getByRole('button', { name: 'Создать тег' }).click();
  const second = main(page).locator('[data-tag-row="' + other + '"]');
  await expect(second).toContainText('Оранжевый');
  await second.getByRole('button', { name: 'Удалить тег' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(second).toHaveCount(0);
  await main(page).locator('#list-q').fill(name);
  await expect(page).toHaveURL(/find=/);
  await main(page).locator('#tag-filter-color').selectOption('teal');
  await expect(page).toHaveURL(/color=teal/);
  await main(page).getByRole('link', { name: /Без обращений/ }).click();
  await expect(page).toHaveURL(/usage=free/);
  await row.getByRole('link', { name: /Изменить/ }).click();
  await field.fill(name + ' А');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  const updated = main(page).locator('[data-tag-row="' + name + ' А"]');
  await expect(updated).toBeVisible();
  await expect(main(page).locator('#list-q')).toHaveValue(name);
  await expect(main(page).locator('#tag-filter-color')).toHaveValue('teal');
  await expect(page).toHaveURL(/usage=free/);
  await updated.getByRole('button', { name: 'Удалить тег' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(main(page).locator('[data-empty="no-results"]')).toBeVisible();
  await main(page).getByRole('link', { name: 'Сбросить фильтры' }).first().click();
  await expect(main(page).locator('#list-q')).toHaveValue('');
});

test('слияние: описание в списке, правило с тегом останавливает, после замены тег объединяется (план HDR2, 1.5)', async ({ page }) => {
  const stamp = Date.now().toString(36);
  const [extra, main_] = ['Возврат ' + stamp, 'Возвраты ' + stamp];
  const [row] = await dbRows<{ tag_id: string }>(`insert into hdr_tags (name, description) values ($1, 'Клиент просит вернуть деньги') returning tag_id`, [extra]);
  await dbRows(`insert into hdr_tags (name) values ($1)`, [main_]);
  const [rule] = await dbRows<{ rule_id: string }>(
    `insert into hdw_rules (name, event, conditions, actions, order_no, is_enabled) values ($1, 'ticket_created', '{"match":"all","items":[]}', $2, 900, false) returning rule_id`,
    ['Правило ' + stamp, JSON.stringify([{ action: 'add_tag', tagId: row!.tag_id }])],
  );
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/tags?usage=fresh&find=' + encodeURIComponent(stamp));
  const card = main(page).locator(`[data-tag-row="${extra}"]`);
  await expect(card).toContainText('Клиент просит вернуть деньги');
  await expect(card).toContainText('Новый');
  await card.getByRole('link', { name: 'Объединить' }).click();
  const panel = main(page).locator('[data-tag-merge]');
  await expect(panel.getByRole('link', { name: 'Правило ' + stamp })).toHaveAttribute('href', new RegExp(rule!.rule_id));
  await expect(panel.getByRole('button', { name: 'Объединить теги' })).toHaveCount(0);
  await dbRows(`delete from hdw_rules where rule_id = $1`, [rule!.rule_id]);
  await page.reload();
  await expect(panel).toContainText('Обращений с этим тегом нет.');
  await panel.getByLabel('Оставить тег').selectOption({ label: main_ });
  await panel.getByRole('button', { name: 'Объединить теги' }).click();
  await expect(main(page).getByRole('status').filter({ hasText: 'Теги объединены' })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(main(page).locator(`[data-tag-row="${main_}"]`)).toBeVisible();
});

test('число обращений с тегом открывает отобранную очередь, отмена сохраняет метку', async ({ page, browser }) => {
  const name = 'Доставка ' + Date.now().toString(36);
  const number = await clientTicket(browser, 'Проверка срока доставки заказа в торговую точку');
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/tickets/SUP-' + number);
  const panel = page.getByRole('complementary', { name: 'Сведения об обращении' });
  await panel.getByLabel('Добавить тег').fill(name);
  await panel.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(panel.locator('[data-ticket-tags] [data-tag]')).toContainText(name);
  await page.goto('/ru/agent/settings/tags?usage=used&sort=popular');
  const row = main(page).locator('[data-tag-row="' + name + '"]');
  const queue = row.getByRole('link', { name: /Открыть обращения с тегом/ });
  await expect(queue).toHaveText('1 обращение');
  await row.getByRole('button', { name: 'Удалить тег' }).click();
  await expect(page.getByRole('dialog')).toContainText('Тег будет снят с 1 обращения');
  await page.keyboard.press('Escape');
  await queue.click();
  await expect(page).toHaveURL(/queue=all&tag=/);
  await expect(main(page).locator('tr[data-number="' + number + '"]')).toBeVisible();
});
