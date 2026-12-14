import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { clientTicket } from './helpers/agent-workplace';
import { storageStateOf } from './helpers/staff';

// CR-9 разбора Crisp (решение 0529): режим разбора очереди. Из очереди "Разобрать по очереди" открывает первое
// обращение с полосой разбора: очередь, сколько осталось, "Пропустить" и "Завершить разбор". Очередь общая с другими
// тестами: проверяется переход и полоса, а не конкретные номера соседей.

test.use({ storageState: storageStateOf('l1') });

test('разбор очереди: первое обращение, пропуск к следующему, выход в очередь', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
  // Свежие обращения сверху очереди "Все" по последнему изменению.
  await clientTicket(browser, `Разбор очереди один ${Date.now()}`);
  await clientTicket(browser, `Разбор очереди два ${Date.now()}`);
  await page.goto('/ru/agent/queues?queue=all');
  await page.locator('[data-triage-start]').click();
  await expect(page).toHaveURL((url) => /\/ru\/agent\/tickets\/SUP-\d+$/.test(url.pathname) && url.searchParams.get('triage') === '1' && url.searchParams.get('queue') === 'all');
  const bar = page.getByRole('navigation', { name: 'Разбор очереди' });
  await expect(bar).toContainText('Разбор очереди «Все»');
  // У очереди "Все" счётчика нет и в списке очередей (слишком дорого считать): полоса число не придумывает.
  await expect(bar.locator('[data-triage-remaining]')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).include('[data-triage]').analyze();
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);

  const first = new URL(page.url()).pathname;
  await bar.getByRole('link', { name: 'Пропустить' }).click();
  await expect(page).toHaveURL((url) => url.pathname !== first && url.searchParams.get('triage') === '1');
  await expect(page.getByRole('navigation', { name: 'Разбор очереди' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Разбор очереди' }).getByRole('link', { name: 'Завершить разбор' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/ru/agent/queues' && url.searchParams.get('queue') === 'all');
  // Без отметки в адресе полосы нет.
  await page.goto(first);
  await expect(page.locator('[data-triage]')).toHaveCount(0);
});
