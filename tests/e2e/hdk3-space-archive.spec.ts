import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { kbArticle, kbHelpSite, kbSection, runMark } from './helpers/kb-reader';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';

// План HDK3, Ж2 (решение 0677): администратор убирает базу в архив с вопросом и возвращает её. Посетитель и сотрудник первой
// линии её не находят, управляющий видит с отметкой, после возврата статья открывается по прежнему адресу.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места, ширины проверяет сам');
});

test('архив базы: вопрос, закрытие для читателей, отметка, возврат', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const mark = runMark();
  const site = await kbHelpSite(`Дилеры ${mark}`);
  const article = await kbArticle({ title: `Скидки ${mark}`, section: await kbSection(site.space, { ru: `Условия ${mark}` }), space: site.space });
  // Первая линия здесь только читатель: уровень автора добавил бы базу в выбор пространства параллельных тестов (kb-spaces).
  await dbRows(`insert into hdk_space_members (space_id, role, level) select space_id, 'agent_l1', 1 from hdk_spaces where code = $1 returning 1`, [site.space]);
  await dbRows(`update hdk_space_members set level = 5 where role = 'care' and space_id = (select space_id from hdk_spaces where code = $1) returning 1`, [site.space]);
  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  const status = async (path: string) => (await visitor.goto(path))!.status();
  const card = `/ru/agent/kb/spaces/${site.space}`;
  try {
    expect(await status(`/ru/kb/a/${article.ref}`)).toBe(200);
    const line = await (await browser.newContext({ storageState: storageStateOf('l1') })).newPage();
    await line.goto('/ru/agent/kb/read');
    await expect(line.getByRole('main')).toContainText(`Дилеры ${mark}`);
    await signInStaff(page, staffAccount('admin'));
    await page.goto(card);
    const archive = page.getByTestId('space-archive');
    await archive.getByRole('button', { name: 'В архив', exact: true }).click();
    await expect(archive).toContainText('Перестанет открываться 1 статья.');
    await archive.getByRole('button', { name: 'Да, в архив' }).click();
    await expect(page.getByText('База в архиве.', { exact: true })).toBeVisible();
    await expect(page.getByText(/База в архиве с/)).toBeVisible();
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `ширина ${width}`).toBe(true);
      await archive.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `test-results/hdk3-archive-${width}.png` });
    }
    expect((await new AxeBuilder({ page }).analyze()).violations.map((item) => item.id)).toEqual([]);
    for (const path of [`/ru/kb/a/${article.ref}`, `/ru/kb/${site.code}`]) expect(await status(path), path).toBe(404);

    await line.goto('/ru/agent/kb/read');
    await expect(line.getByRole('main').getByRole('heading').first()).toBeVisible();
    await expect(line.getByRole('main')).not.toContainText(`Дилеры ${mark}`);
    const manager = await (await browser.newContext({ storageState: storageStateOf('care') })).newPage();
    await manager.goto('/ru/agent/kb/spaces');
    await expect(manager.locator(`[data-space="${site.space}"]`)).toContainText('В архиве');
    await manager.goto(card);
    await expect(manager.getByTestId('space-archive')).toHaveCount(0);

    await archive.getByRole('button', { name: 'Вернуть базу' }).click();
    await expect(page.getByText('База возвращена.')).toBeVisible();
    expect(await status(`/ru/kb/a/${article.ref}`)).toBe(200);
  } finally {
    await dbRows(`update hdk_spaces set archived_on = null where code = $1 returning 1`, [site.space]);
    await dbRows(`delete from hdk_space_members where role = 'agent_l1' and space_id = (select space_id from hdk_spaces where code = $1) returning 1`, [site.space]);
  }
});
