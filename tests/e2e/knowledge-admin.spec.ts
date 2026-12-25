import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { fillSummary, openArticleTab } from './helpers/kb';
import { signInStaff, staffAccount } from './helpers/staff';

test.use({ storageState: { cookies: [], origins: [] } });

test('Решения администратора: настройки, новый черновик, публикация и отбор', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место администратора');
  test.setTimeout(120_000);
  const path = '/ru/agent/settings/knowledge';
  await signInStaff(page, staffAccount('admin'));
  await page.goto(path);
  const root = page.getByRole('main');
  const domains = root.locator('#allowed-domains');
  // Соседняя карточка, которая есть всегда: "Текущая версия" скрыта, если в базе есть опубликованный релиз (HDK3, У13).
  const limit = root.locator('#ai-limit');
  await limit.fill('4321');
  await domains.fill('bad_domain!');
  await root.getByRole('button', { name: 'Сохранить домены' }).click();
  await expect(domains).toHaveAttribute('aria-invalid', 'true');
  await expect(domains).toHaveValue('bad_domain!');
  await expect(limit).toHaveValue('4321');
  expect(page.url()).not.toContain('bad_domain');
  await root.locator('#links').getByRole('button', { name: 'Отменить изменения' }).click();
  await expect(limit).toHaveValue('4321');
  const title = 'Проверка возврата ' + Math.random().toString(36).slice(2, 7).replace(/\d/g, 'x');
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru":"Склад администратора","en":"Warehouse","uz":"Ombor"}') on conflict (code) do nothing`, ['e2e-kb-admin-solution']);
  await root.getByRole('link', { name: 'Новое решение', exact: true }).click();
  await expect(root.getByRole('heading', { level: 1 })).toHaveText('Новое решение');
  await root.getByLabel('Заголовок').fill(title);
  await root.getByLabel('Модуль').selectOption({ label: 'Склад администратора' });
  await root.getByRole('button', { name: 'Создать черновик' }).click();
  await expect(page).toHaveURL(/\/solutions\/\d+$/);
  const number = Number(page.url().split('/').pop());
  const editor = root.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await page.keyboard.type('Возврат со склада');
  await editor.locator('.node-step p').first().click();
  await page.keyboard.type('Откройте накладную.');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(page, number);
  const review = page.getByTestId('solution-review');
  await review.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(root.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await root.getByRole('link', { name: 'Управление решениями' }).click();
  const search = root.locator('#solutions-q');
  await search.fill('#' + number);
  await expect(page).toHaveURL(new RegExp('q=%23' + number));
  await root.locator('#solutions-state').selectOption('draft');
  await root.locator('#solution-filters').getByRole('button', { name: 'Показать' }).click();
  await expect(root.locator('#directory p').filter({ hasText: 'Решений не найдено' })).toBeVisible();
  await root.locator('#solutions-state').selectOption('published');
  await root.locator('#solution-filters').getByRole('button', { name: 'Показать' }).click();
  const result = root.locator('[data-solution="' + number + '"]');
  await expect(result).toContainText(title);
  await expect(result).toContainText('Опубликовано');
  expect((await new AxeBuilder({page}).include('main').analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id)).toEqual([]);
  await result.getByRole('link', { name: title, exact: true }).click();
  await expect(root.getByRole('button', { name: 'Править', exact: true })).toBeVisible();
  await openArticleTab(page, 'Свойства');
  await expect(root.locator('#kb-archive')).toBeVisible();
  await root.getByRole('button', { name: 'Править', exact: true }).click();
  await expect(root.getByTestId('draft-over-published')).toBeVisible();
  await editor.locator(':scope > p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' для уточнения');
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await page.goto(path + '?state=changes&q=%23' + number);
  await expect(result).toContainText(title);
  await expect(result).toContainText('Опубликовано');
});

// План HDK3, У13: версию Smartup вводят вручную, пока нет ни одного выпуска; после первого её ведёт релиз, и карточка скрыта.
test('Текущая версия: поле есть, пока выпусков нет, и скрыто после первого', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место администратора');
  await signInStaff(page, staffAccount('admin'));
  const root = page.getByRole('main');
  const version = root.locator('#product-version');
  const released = async () => (await dbRows(`select 1 from hdk_releases where status = 'published' limit 1`)).length > 0;
  const open = async () => {
    await page.goto('/ru/agent/settings/knowledge');
    await expect(root.locator('#ai-limit')).toBeVisible();
  };
  // База у набора общая, чужие выпуски не трогаем: экран сверяется с тем, что в ней есть, и до, и после показа одинаково.
  await expect(async () => {
    const before = await released();
    await open();
    expect(await released()).toBe(before);
    await expect(version).toHaveCount(before ? 0 : 1, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  // Свой выпуск: внутренний и с наименьшей версией, читателям и другим тестам он не виден.
  const [own] = await dbRows<{ release_id: string }>(
    `insert into hdk_releases (version, released_at, audience, status) values ($1, '2020-01-01', 'internal', 'published') returning release_id`, [`0.${Math.floor(Math.random() * 900) + 100}`]);
  try {
    await open();
    await expect(version).toHaveCount(0);
    await expect(root.locator('#allowed-domains')).toBeVisible();
  } finally {
    await dbRows(`delete from hdk_releases where release_id = $1`, [own!.release_id]);
  }
});
