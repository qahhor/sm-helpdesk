import { expect, test } from '@playwright/test';
import { main, noSideScroll, seriousViolations } from './helpers/agent-workplace';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount } from './helpers/staff';

// Экраны "Функции" и "Состояние системы" (план HDC2, 1.2 и 1.5; решение 0658). Настройки меняет только свежий вход,
// поэтому тест входит сам. Опрос и способ подсчёта голосов общие для базы тестов: идёт один проект, значения возвращаются.
test.use({ storageState: { cookies: [], origins: [] } });
const reset = () => dbRows(`delete from hdc_settings where code in ('kb.answer_clarify_enabled', 'hrm.kpi_export_enabled')`);
test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'общие настройки меняет один проект; ширины проверяет сам тест');
  await reset();
});
test.afterEach(reset);

test('функции: обычная меняется сразу, важная через подтверждение, закрытая показывает команду', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/functions');
  const row = (key: string) => main(page).locator(`[data-function="${key}"]`);

  // Уточняющий вопрос справки: переключается сразу, но не действует без ответов AI.
  await row('kbClarify').getByRole('button').click();
  await expect(main(page).getByText('Сохранено.')).toBeVisible();
  await expect(row('kbClarify')).toHaveAttribute('data-state', 'true');

  // Выгрузка KPI: отмена ничего не меняет, подтверждение включает.
  await row('hrmKpiExport').getByRole('button', { name: 'Включить' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Включить «Выгрузка KPI в Verifix»?');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(row('hrmKpiExport')).toHaveAttribute('data-state', 'false');
  await row('hrmKpiExport').getByRole('button', { name: 'Включить' }).click();
  await dialog.getByRole('button', { name: 'Включить' }).click();
  await expect(row('hrmKpiExport')).toHaveAttribute('data-state', 'true');

  // Удаление по срокам: кнопки нет, есть команда.
  await expect(row('retentionTickets').getByRole('button')).toHaveCount(0);
  await expect(row('retentionTickets')).toContainText('hub settings:set --code retention.tickets_enabled');

  expect(await seriousViolations(page)).toEqual([]);
  for (const width of [360, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await noSideScroll(page), `ширина ${width}`).toBe(true);
  }
  await page.goto('/ru/agent/settings/functions?view=orgs');
  await expect(main(page).getByRole('columnheader', { name: 'Опрос оценки' })).toBeVisible();
  expect(await noSideScroll(page)).toBe(true);
});

test('состояние системы: блоки со статусом словами; Customer Care оба экрана не открывает', async ({ page }) => {
  await signInStaff(page, staffAccount('admin'));
  await page.goto('/ru/agent/settings/system');
  for (const key of ['worker', 'outbox', 'backups', 'search', 'jobs', 'hosts']) await expect(main(page).locator(`[data-health="${key}"]`)).toContainText(/Работает|Требует внимания|Нет данных/);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await noSideScroll(page)).toBe(true);
  await page.context().clearCookies();
  await signInStaff(page, staffAccount('care'));
  for (const path of ['functions', 'system']) expect((await page.goto(`/ru/agent/settings/${path}`))?.status(), path).toBe(404);
});
