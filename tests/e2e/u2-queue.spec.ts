import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { createClientTicket } from './helpers/tickets';

// План U2, шаг U2-11а (холст "4 · Рабочее место", метки М2, М3): очередь шире 1024 px. Фильтры одной строкой
// (поиск, "Показать", фильтры пилюлями с подписью внутри, сортировка), в таблице приоритет первым, под темой
// "организация · канал" вместо отдельной колонки "Клиент".

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'вид очереди таблицей на компьютере');
});
test.use({ storageState: storageStateOf('l1') });

const main = (page: Page) => page.getByRole('main');

test('очередь по холсту: фильтры одной строкой, приоритет первым, клиент и канал под темой', async ({ page, browser }) => {
  const stamp = `Очередь U2 ${Date.now()}`;
  const number = await createClientTicket(browser, stamp);
  const [org] = await dbRows<{ name: string }>(`select o.name from hdt_tickets t join hdu_organizations o on o.org_id = t.org_id where t.number = $1`, [number]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);

  // Фильтры: подписи остаются для программ экранного доступа, все поля в одной строке.
  const search = main(page).getByRole('search');
  const controls = [
    search.getByLabel('Поиск', { exact: true }),
    search.getByRole('button', { name: 'Показать' }),
    search.getByLabel('Приоритет', { exact: true }),
    search.getByLabel('Статус', { exact: true }),
    search.getByLabel('Исполнитель', { exact: true }),
    search.getByLabel('Канал', { exact: true }),
    search.getByLabel('Организация', { exact: true }),
    search.getByLabel('Сортировка', { exact: true }),
  ];
  // Строка поиска с сортировкой и строка пилюль: фильтры на одной высоте, вся панель не выше двух строк.
  const tops = await Promise.all(controls.slice(2, 7).map(async (control) => (await control.boundingBox())?.y ?? -1));
  expect(Math.max(...tops) - Math.min(...tops), `верх фильтров: ${tops.join(', ')}`).toBeLessThanOrEqual(8);
  expect((await search.boundingBox())?.height ?? 0).toBeLessThanOrEqual(110);
  const [box, sortBox] = await Promise.all([controls[0]!.boundingBox(), controls[7]!.boundingBox()]);
  expect(Math.abs((sortBox?.y ?? 0) + (sortBox?.height ?? 0) / 2 - ((box?.y ?? 0) + (box?.height ?? 0) / 2))).toBeLessThanOrEqual(4);

  const table = main(page).locator('[data-queue-table]');
  await expect(table.locator('th[data-column="client"]')).toHaveCount(0);
  const order = await table.locator('thead th[data-column]').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('data-column')));
  expect(order.filter((column) => column !== 'select').slice(0, 3)).toEqual(['priority', 'number', 'title']);
  await expect(table.getByRole('columnheader', { name: 'Тема и клиент' })).toBeVisible();

  const row = table.locator(`tr[data-number="${number}"]`);
  const meta = row.locator('[data-row-meta]');
  await expect(meta).toContainText(org?.name ?? '');
  await expect(meta).toContainText('Портал');
  // Строка в одну тему высотой 56 px.
  expect(Math.round((await row.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(57);
});
