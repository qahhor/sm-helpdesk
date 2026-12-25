import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// План HDK3, Ж3 (HDK2, У15): список длиннее страницы листается по курсору, поиск при переходе не теряется, чужой курсор в
// адресе открывает первую страницу, а не ошибку.

test.use({ storageState: storageStateOf('admin') });

test('блоки: вторая страница, поиск сохраняется, "В начало" возвращает', async ({ page }) => {
  const mark = `Листание${Date.now()}`;
  await dbRows(`insert into hdk_reusable_blocks (space_id, name, audience, original_locale) select space_id, $1 || ' ' || n, 'clients', 'ru' from hdk_spaces cross join generate_series(1, 203) n where code = 'clients' returning 1`, [mark]);
  try {
    await page.goto(`/ru/agent/kb/blocks?find=${mark}`);
    const rows = page.getByTestId('kb-blocks').locator('tr[data-block]');
    await expect(rows).toHaveCount(200);
    const pages = page.getByRole('navigation', { name: 'Страницы' });
    await pages.getByRole('link', { name: 'Далее' }).click();
    await expect(rows).toHaveCount(3);
    await expect(page).toHaveURL(new RegExp(`find=${encodeURIComponent(mark)}`));
    await expect(pages.getByRole('link', { name: 'Далее' })).toHaveCount(0);
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `ширина ${width}`).toBe(true);
    }
    expect((await new AxeBuilder({ page }).analyze()).violations.map((item) => item.id)).toEqual([]);
    await pages.getByRole('link', { name: 'В начало' }).click();
    await expect(rows).toHaveCount(200);
    await page.goto(`/ru/agent/kb/blocks?find=${mark}&after=чужое`);
    await expect(rows).toHaveCount(200);
  } finally {
    await dbRows(`delete from hdk_reusable_blocks where name like $1 || ' %' returning 1`, [mark]);
  }
});
