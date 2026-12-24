import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { clientTicket, main, seriousViolations } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Рабочее место агента, очереди (план M3; FR-AG-01, 13, 20, UX-A-10): новые и поиск, "Список", массовое назначение,
// вернувшиеся из отложенных.
// Разнесено из agent.spec.ts (разбор модуля hdt, план MR1, пункт Г). Проверяется на ноутбуке: сотрудник первой
// линии из сохранённой сессии, клиент Алишер (ACME Trade) из своей.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l1') });

test('очереди: новое обращение клиента в "Новых" со сроком, поиск по номеру, без серьёзных нарушений доступности', async ({ page, browser }) => {
  const description = `Очередь агента ${Date.now()}`;
  const number = await clientTicket(browser, description);
  await page.goto('/ru/agent');
  // В очереди есть обращения: подсказки "Начните с очередей" нет, в очередь ведёт карточка счётчика (UX8-б, Р-10).
  await main(page).locator('[data-queue="new"]').click();
  await expect(page).toHaveURL(/\/ru\/agent\/queues/);
  await expect(main(page).getByRole('link', { name: /^Новые/ })).toHaveAttribute('aria-current', 'page');
  await main(page).getByLabel('Поиск').fill(`SUP-${number}`);
  await main(page).getByRole('button', { name: 'Показать' }).click();
  const row = main(page).locator(`tr[data-number="${number}"]`);
  await expect(row).toContainText(description.slice(0, 20));
  await expect(row).toContainText('ACME Trade');
  // Срок показан текстом и цветом (UX-A-08): у нового обращения он ещё не нарушен.
  await expect(row.locator('[data-sla]')).toHaveAttribute('data-sla', /calm|soon/);
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  // Номер из другой очереди находится одним вводом: поиск продолжается во всех обращениях (FR-AG-10; аудит 06.12.2026, Р-1).
  await page.goto('/ru/agent/queues?queue=mine');
  await main(page).getByLabel('Поиск').fill(`SUP-${number}`);
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('queue') === 'all' && url.searchParams.get('from') === 'mine');
  await expect(main(page).locator('[data-searched-all]')).toContainText('ничего не нашлось');
  await expect(main(page).locator(`tr[data-number="${number}"]`)).toContainText(description.slice(0, 20));
});

test('массовое назначение из очереди: итог по каждому обращению', async ({ page, browser }) => {
  const stamp = `Массовое ${Date.now()}`;
  const first = await clientTicket(browser, `${stamp} первое`);
  const second = await clientTicket(browser, `${stamp} второе`);
  await page.goto(`/ru/agent/queues?queue=all&q=${encodeURIComponent(stamp)}`);
  await main(page).getByLabel(`Выбрать SUP-${first}`).check();
  await main(page).getByLabel(`Выбрать SUP-${second}`).check();
  const bar = main(page).getByRole('form', { name: 'Действия с выбранными' });
  const apply = bar.getByRole('button', { name: 'Применить к выбранным' });
  await expect(apply).toBeDisabled();
  await bar.getByLabel('Действие').selectOption('unassign');
  await apply.click();
  const confirmation = page.getByRole('dialog', { name: 'Снять назначение' });
  await expect(confirmation).toContainText('Количество обращений: 2');
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeHidden();
  await bar.getByLabel('Действие').selectOption('assign');
  await expect(apply).toBeDisabled();
  await bar.getByLabel('Исполнитель').selectOption({ label: 'Камила' });
  await bar.getByRole('button', { name: 'Применить к выбранным' }).click();
  await expect(bar.getByRole('status')).toContainText('Готово: 2');
  await expect(main(page).locator(`tr[data-number="${first}"]`)).toContainText('Камила');
  await expect(main(page).locator(`tr[data-number="${second}"]`)).toContainText('Камила');
});

test('очереди по образцу "Список": отбор в адресе, сортировка в заголовке, строка итогов, карточки статусов (решение 0303)', async ({ page, browser }) => {
  const stamp = `Отбор ${Date.now()}`;
  const urgent = await clientTicket(browser, `${stamp} срочное`);
  const calm = await clientTicket(browser, `${stamp} обычное`);
  await dbRows(`update hdt_tickets set priority = 'p1' where number = $1`, [urgent]);
  await dbRows(`update hdt_tickets set priority = 'p4' where number = $1`, [calm]);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  const table = main(page).locator('[data-queue-table]');
  await expect(table.locator(`tr[data-number="${urgent}"]`)).toContainText(`SUP-${urgent}`);
  await expect(table.locator(`tr[data-number="${urgent}"] [data-priority="p1"]`)).toHaveText('P1');
  await expect(table.locator('[data-queue-summary]')).toContainText('Итого на странице: 2');
  await expect(table.locator('[data-queue-summary] [data-summary="priority"]')).toHaveText('P1: 1');
  // Отбор по приоритету: сервер отдаёт только P1, отбор в адресе страницы.
  // Выбор столбцов (решение 0509) тоже подписан "Приоритет" и "Канал": отбор ищется в форме отбора.
  await main(page).getByRole('search', { name: 'Отбор очереди' }).getByLabel('Приоритет').selectOption('p1');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('priority') === 'p1');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table.locator(`tr[data-number="${urgent}"]`)).toBeVisible();
  // Отбор, по которому ничего нет: пустое состояние со сбросом, а не переход во все обращения.
  await main(page).getByRole('search', { name: 'Отбор очереди' }).getByLabel('Канал').selectOption('phone');
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get('channel') === 'phone' && url.searchParams.get('queue') === 'all');
  await expect(main(page).locator('[data-empty="no-results"]')).toBeVisible();
  await main(page).locator('[data-empty="no-results"]').getByRole('link', { name: 'Сбросить фильтры' }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has('priority') && !url.searchParams.has('channel') && !url.searchParams.has('q'));
  // Сортировка в заголовке: "Срок" сортирует по ближайшему сроку и отмечается aria-sort.
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await main(page).getByRole('columnheader', { name: 'Срок' }).getByRole('link').click();
  await expect(page).toHaveURL((url) => url.searchParams.get('sort') === 'sla');
  await expect(main(page).getByRole('columnheader', { name: 'Срок' })).toHaveAttribute('aria-sort', 'ascending');
  // Рабочая очередь: карточки статусов со счётчиками, карточка отбирает по статусу.
  await page.goto(`/ru/agent/queues?queue=new&q=${encodeURIComponent(stamp)}`);
  const counters = main(page).getByRole('group', { name: 'Обращения по статусам' });
  await expect(counters.locator('[data-counter="new"]')).toContainText('2');
  await counters.locator('[data-counter="new"]').click();
  await expect(page).toHaveURL((url) => url.searchParams.get('status') === 'new');
  await expect(counters.locator('[data-counter="new"]')).toHaveAttribute('aria-current', 'true');
  expect(await seriousViolations(page)).toEqual([]);
});

test('вернувшееся из отложенных помечено в очереди и на странице обращения (FR-AG-13)', async ({ page, browser }) => {
  const stamp = `Возврат из отложенных ${Date.now()}`;
  const number = await clientTicket(browser, stamp);
  await dbRows(`update hdt_tickets set snooze_returned_on = now() where number = $1`, [number]);
  await page.goto(`/ru/agent/queues?queue=all&sort=updated&q=${encodeURIComponent(stamp)}`);
  await expect(main(page).locator('[data-queue-table] [data-snooze-returned]')).toHaveText('вернулось из отложенных');
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  await expect(main(page).getByText('Вернулось из отложенных')).toBeVisible();
});
