import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// Рабочее место, UX8-б (аудит удобства 06.12.2026, Р-6, Р-9, Р-10, Р-12, Р-13; план UX8, решения 4, 5, 6, 9):
// отбор очереди по организации, сохранённый список с тегом и организацией, переименование и удаление списка с
// подтверждением, "Выбрать все" и подтверждение массового "Закрыть как дубль", стрелки вне списка прокручивают
// страницу, "Ничего не найдено" в живой области палитры, "Неопознанные" в палитре, подсказка на главной.
// Клиент тестов работает в организации ACME Trade.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');
const keysReady = (page: Page) => expect(page.locator('html[data-hotkeys="ready"]')).toHaveCount(1);
const seriousViolations = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
const orgId = async (name: string) => (await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name = $1 limit 1`, [name]))[0]?.org_id ?? '';

test('отбор по организации: поиск по названию, выбор из найденных, снятие; чужая организация ничего не показывает', async ({ page, browser }) => {
  const stamp = `Организация ${Date.now()}`;
  const number = await createClientTicket(browser, stamp);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await main(page).getByLabel('Организация', { exact: true }).fill('ACME Trade');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  const results = main(page).locator('[data-org-results]');
  await expect(results.getByRole('heading', { name: 'Выберите организацию' })).toBeVisible();
  await results.getByRole('link', { name: 'ACME Trade', exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('org') !== null && !url.searchParams.has('orgq'));
  const chosen = main(page).getByRole('group', { name: 'Организация' });
  await expect(chosen).toContainText('ACME Trade');
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  // Организация остаётся при смене другого отбора и снимается своей кнопкой.
  // Подпись "Приоритет" есть и у флажка столбцов (общий Checkbox, HDT2, Д3): отбор берётся из формы поиска.
  await page.getByRole('search', { name: 'Отбор очереди' }).getByLabel('Приоритет').selectOption('');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('org') !== null);
  await chosen.getByRole('link', { name: 'Снять организацию ACME Trade' }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has('org'));
  await expect(main(page).getByLabel('Организация', { exact: true })).toHaveValue('');

  // Другая организация: обращения ACME Trade в списке нет, пустое состояние со сбросом.
  const [other] = await dbRows<{ org_id: string }>(`select org_id from hdu_organizations where name <> 'ACME Trade' limit 1`);
  test.skip(!other, 'в базе тестов нет второй организации');
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}&org=${other!.org_id}`);
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toHaveCount(0);
  await expect(main(page).locator('[data-empty="no-results"]')).toBeVisible();
});

test('сохранённый список хранит тег и организацию; переименование и удаление своего списка с подтверждением', async ({ page }) => {
  const stamp = Date.now();
  const [tag] = await dbRows<{ tag_id: string }>(`insert into hdr_tags (name) values ($1) returning tag_id`, [`Список-${stamp}`]);
  const acme = await orgId('ACME Trade');
  await page.goto(`/ru/agent/queues?queue=all&tag=${tag!.tag_id}&org=${acme}`);
  const save = main(page).locator('details').filter({ hasText: 'Сохранить как список' });
  await save.locator('summary').click();
  await save.getByLabel('Название списка').fill(`ACME с тегом ${stamp}`);
  await save.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(main(page).getByText('Список сохранён')).toBeVisible();
  // Итог получает фокус (HDT2, И18).
  await expect(main(page).locator('[data-focus-notice]')).toBeFocused();

  const saved = main(page).getByRole('navigation', { name: 'Очереди' }).locator('[data-saved-filter]').filter({ hasText: `ACME с тегом ${stamp}` });
  const link = saved.getByRole('link', { name: `ACME с тегом ${stamp}` });
  await expect(link).toHaveAttribute('href', new RegExp(`tag=${tag!.tag_id}`));
  await expect(link).toHaveAttribute('href', new RegExp(`org=${acme}`));
  // Список открывается с тегом и организацией, даже если сотрудник ушёл в другую очередь.
  await page.goto('/ru/agent/queues?queue=new');
  await link.click();
  await expect(page).toHaveURL((url) => url.searchParams.get('tag') === tag!.tag_id && url.searchParams.get('org') === acme);

  // Переименование своего списка.
  await saved.locator('summary').click();
  await saved.getByLabel('Название списка').fill(`ACME срочные ${stamp}`);
  await saved.getByRole('button', { name: 'Переименовать' }).click();
  await expect(main(page).getByText('Список переименован')).toBeVisible();
  const renamed = main(page).locator('[data-saved-filter]').filter({ hasText: `ACME срочные ${stamp}` });
  await expect(renamed.getByRole('link', { name: `ACME срочные ${stamp}` })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  // Удаление спрашивает подтверждение: "Отмена" оставляет список, "Удалить" в окне удаляет.
  await renamed.locator('summary').click();
  await renamed.getByRole('button', { name: 'Удалить' }).click();
  const dialog = page.getByRole('dialog', { name: `Удалить список "ACME срочные ${stamp}"?` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(dialog).toBeHidden();
  await expect(renamed).toHaveCount(1);
  await renamed.getByRole('button', { name: 'Удалить' }).click();
  await dialog.getByRole('button', { name: 'Удалить' }).click();
  await expect(main(page).getByText('Список удалён')).toBeVisible();
  await expect(main(page).locator('[data-saved-filter]').filter({ hasText: `ACME срочные ${stamp}` })).toHaveCount(0);
});

test('"Выбрать все на странице" с числом выбранных; "Закрыть как дубль" для выбранных только после подтверждения', async ({ page, browser }) => {
  const stamp = `Дубли ${Date.now()}`;
  const target = await createClientTicket(browser, `${stamp} основное`);
  const first = await createClientTicket(browser, `${stamp} первое`);
  const second = await createClientTicket(browser, `${stamp} второе`);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await expect(main(page).locator('[data-queue-table] tbody tr')).toHaveCount(3);
  const bar = main(page).getByRole('form', { name: 'Действия с выбранными' });

  // Флажок в шапке выбирает все строки страницы, панель называет число из скольких.
  await main(page).getByLabel('Выбрать все на странице').check();
  await expect(bar.getByText('Выбрано обращений: 3 из 3')).toBeVisible();
  await bar.getByRole('button', { name: 'Снять выбор' }).click();
  await expect(bar).toBeHidden();
  await expect(main(page).getByLabel('Выбрать все на странице')).not.toBeChecked();
  await main(page).getByLabel(`Выбрать SUP-${first}`).check();
  await expect(bar.getByText('Выбрано обращений: 1 из 3')).toBeVisible();
  await bar.getByRole('button', { name: 'Выбрать все' }).click();
  await expect(bar.getByText('Выбрано обращений: 3 из 3')).toBeVisible();
  await expect(main(page).getByLabel('Выбрать все на странице')).toBeChecked();
  await bar.getByRole('button', { name: 'Снять выбор' }).click();

  await main(page).getByLabel(`Выбрать SUP-${first}`).check();
  await main(page).getByLabel(`Выбрать SUP-${second}`).check();
  await bar.getByLabel('Действие').selectOption('duplicate');
  await bar.getByLabel('Номер основного обращения').fill(`SUP-${target}`);
  await bar.getByRole('button', { name: 'Применить к выбранным' }).click();
  const confirm = page.getByRole('dialog', { name: 'Закрыть выбранные как дубли?' });
  await expect(confirm).toContainText('Выбрано: 2');
  expect(await seriousViolations(page)).toEqual([]);
  // "Отмена": ничего не закрыто.
  await confirm.getByRole('button', { name: 'Отмена' }).click();
  await expect(confirm).toBeHidden();
  const closed = async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdt_tickets where number = any($1) and status = 'closed'`, [[first, second]]))[0]?.n;
  expect(await closed()).toBe(0);
  await bar.getByRole('button', { name: 'Применить к выбранным' }).click();
  await confirm.getByRole('button', { name: 'Закрыть как дубли' }).click();
  await expect(bar.getByRole('status')).toContainText('Готово: 2');
  await expect.poll(closed).toBe(2);
});

test('стрелки вне списка прокручивают страницу, в списке и с телом страницы ведут строки', async ({ page, browser }) => {
  const stamp = `Стрелки ${Date.now()}`;
  const number = await createClientTicket(browser, stamp);
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await keysReady(page);
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(true);
  const rowLink = main(page).locator(`tr[data-number="${number}"] [data-row-link]`);

  // Фокус на ссылке колонки очередей: стрелка прокручивает страницу, строка не выбирается.
  await main(page).getByRole('navigation', { name: 'Очереди' }).getByRole('link', { name: /^Мои/ }).first().focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(rowLink).not.toBeFocused();

  // Фокус в поле отбора: стрелки принадлежат полю, строки не двигаются.
  await main(page).getByLabel('Поиск').focus();
  await page.keyboard.press('ArrowDown');
  await expect(main(page).getByLabel('Поиск')).toBeFocused();

  // Тело страницы (после загрузки, без фокуса на элементе): стрелка ставит фокус в строку, как раньше (UX-A-01).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ArrowDown');
  await expect(rowLink).toBeFocused();
  // Фокус в списке: стрелка остаётся у списка.
  await page.keyboard.press('ArrowUp');
  await expect(rowLink).toBeFocused();
});

test('палитра: "Ничего не найдено" в живой области, "Неопознанные" находятся по названию', async ({ page }) => {
  // Полный и частичный ответ для одного пустого запроса. Сами источники проверяет agent-palette.
  let partial = false;
  await page.route('**/api/agent/palette', route => route.fulfill({
    json: { groups: [{ kind: 'tickets', items: [], partial }] },
  }));
  await page.goto('/ru/agent');
  await keysReady(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Палитра команд' });
  const live = palette.getByRole('status');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText('');
  await palette.getByRole('combobox').fill('щщщщщ такого раздела нет');
  await expect(live).toHaveText('Ничего не найдено');
  expect(await seriousViolations(page)).toEqual([]);
  partial = true;
  await palette.getByRole('combobox').fill('щщщщщ другой запрос');
  await expect(live).toHaveText('Неполные результаты: Обращения.');
  partial = false;
  await palette.getByRole('combobox').fill('Неопознанные');
  await expect(live).toHaveText('');
  await expect(palette.getByRole('option', { name: /Неопознанные/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/ru\/agent\/queues\/unidentified$/);
});

test('главная: подсказки "Начните с очередей" нет, когда в "Моих" есть обращение', async ({ page, browser }) => {
  const number = await createClientTicket(browser, `Главная ${Date.now()}`);
  const [me] = await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('l1').email]);
  await dbRows(`update hdt_tickets set assignee_id = $1, status = 'in_progress' where number = $2`, [me!.id, number]);
  await page.goto('/ru/agent');
  await expect(main(page).locator('[data-queue="mine"]')).toBeVisible();
  await expect(main(page).getByTestId('home-hint')).toHaveCount(0);
  await expect(main(page).getByRole('heading', { name: 'Начните с очередей' })).toHaveCount(0);
  // Холст, метка РМ3 (план U2, шаг U2-10б): "Ближе всего к сроку" из "Моих", не больше трёх ссылок на обращения.
  // Под полным прогоном в "Моих" бывают обращения соседних тестов с более близким сроком, поэтому тема не проверяется.
  const due = main(page).getByTestId('home-due').getByRole('link');
  await expect(due.first()).toHaveAttribute('href', /\/ru\/agent\/tickets\/\d+$/);
  expect(await due.count()).toBeLessThanOrEqual(3);
  expect(await seriousViolations(page)).toEqual([]);
  // Обращение из теста не остаётся в "Моих" сотрудника: соседние тесты считают свои строки.
  await dbRows(`update hdt_tickets set assignee_id = null where number = $1`, [number]);
});

test('столбец приоритета: "P" с полным названием для подсказки и программы экранного доступа (Р-12)', async ({ page, browser }) => {
  const stamp = `Приоритет ${Date.now()}`;
  await createClientTicket(browser, stamp);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  const header = main(page).locator('[data-queue-table] th[data-column="priority"]');
  await expect(header.locator('abbr')).toHaveAttribute('title', 'Приоритет');
  await expect(main(page).getByRole('columnheader', { name: 'Приоритет' })).toBeVisible();
  // Пояснение очереди "Не открыли обращение" под её названием в колонке очередей.
  await expect(main(page).getByRole('link', { name: 'Не открыли обращение' })).toHaveAccessibleDescription(/Благодарности клиентов после решения/);
});
