import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { dropKbSections, indexed, kbArticle, type KbSection, kbSection, paragraph, runMark, step } from './helpers/kb-reader';
import { signInStaff, staffAccount } from './helpers/staff';
import { openStaffSection } from './helpers/staff-nav';

// План HDK3, часть Б: сотрудник читает закрытую базу как справку. Дерево, раздел, статья и поиск по тексту; автору видна
// кнопка "Править", ведение статей в одном переходе. Ширины 360 и 1280, axe без находок.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширины задаёт сам тест');
});

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('сотрудник находит внутреннюю статью деревом и поиском по тексту, автор переходит к правке', async ({ page }) => {
  const mark = runMark();
  const sections: KbSection[] = [];
  try {
    const section = await kbSection('internal', { ru: `Дежурства ${mark}` });
    sections.push(section);
    const rule = await kbArticle({ title: `Регламент смены ${mark}`, section, space: 'internal', audience: 'internal', type: 'regulation', blocks: [paragraph(`Смену сдают с запиской о кварцевании ${mark}`), step('Закройте чат'), step('Передайте записку')] });
    const memo = await kbArticle({ title: `Памятка дежурного ${mark}`, section, space: 'internal', audience: 'internal', type: 'instruction', blocks: [step('Проверьте очередь')] });
    await indexed(rule);

    await signInStaff(page, staffAccount('l1'));
    await page.goto('/ru/agent');
    await openStaffSection(page, 'Знания', 'База знаний');
    await expect(page).toHaveURL(/\/ru\/agent\/kb\/read$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('База знаний');

    const tree = page.getByTestId('kb-tree').filter({ visible: true });
    await tree.getByRole('link', { name: new RegExp(`Дежурства ${mark}`) }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Дежурства ${mark}`);
    await expect(tree.locator('[aria-current="page"]')).toContainText(`Дежурства ${mark}`);
    await tree.getByRole('link', { name: rule.title }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(rule.title);
    await expect(page.getByTestId('kb-read-article')).toContainText('Смену сдают с запиской');
    await expect(page.getByText('Только сотрудники')).toBeVisible();
    await page.screenshot({ path: 'test-results/hdk3-article-1280.png' });

    // Поиск по словам из текста, а не из заголовка; открытая статья отмечена в журнале без имени.
    await page.getByRole('searchbox', { name: 'Искать по тексту статей' }).fill(`записка кварцевание ${mark}`);
    await page.getByRole('button', { name: 'Найти', exact: true }).click();
    await expect(page.getByTestId('kb-read-found')).toContainText(rule.title);
    await page.screenshot({ path: 'test-results/hdk3-search-1280.png' });
    await page.getByTestId('kb-read-found').getByRole('link', { name: new RegExp(rule.title) }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(rule.title);
    await expect.poll(async () => (await dbRows<{ zone: string; actor_kind: string }>(`select zone, actor_kind from hdk_search_log where query_clean like $1 and clicked_on is not null`, [`%${mark}%`]))[0]).toEqual({ zone: 'agent', actor_kind: 'staff' });

    await page.getByRole('link', { name: 'Править' }).click();
    await expect(page).toHaveURL(new RegExp(`/ru/agent/solutions/${rule.number}$`));
    expect(memo.number).toBeGreaterThan(0);
  } finally {
    await dropKbSections(sections);
  }
});

test('новая статья одним нажатием: черновик в открытом разделе, сразу редактор', async ({ page }) => {
  const mark = runMark();
  const section = await kbSection('internal', { ru: `Быстрое создание ${mark}` });
  let number = 0;
  try {
    // Раздел без опубликованных статей в дереве чтения не стоит, поэтому одна статья в нём есть.
    await kbArticle({ title: `Первая статья ${mark}`, section, space: 'internal', audience: 'internal', type: 'instruction', blocks: [step('Проверьте')] });
    await signInStaff(page, staffAccount('l1'));
    await page.goto(`/ru/agent/kb/read/s/${section.ref}`);
    await page.getByRole('button', { name: 'Новая статья' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
    number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
    await expect(page.locator('.doc-editor')).toBeVisible();
    const [row] = await dbRows<{ type: string; audience: string; section_id: string }>(`select type, audience, section_id from hdk_articles where number = $1`, [number]);
    expect(row).toEqual({ type: 'instruction', audience: 'internal', section_id: section.sectionId });
  } finally {
    if (number) await dbRows(`delete from hdk_articles where number = $1`, [number]).catch(() => undefined);
    await dropKbSections([section]);
  }
});

test('страница статьи: текст и вкладки рядом, внутренняя статья публикуется из "Проверки", вкладка помнится', async ({ page }) => {
  const title = `Панель статьи ${runMark()}`;
  await signInStaff(page, staffAccount('l2'));
  await page.goto('/ru/agent/kb/read/b/internal');
  await page.getByRole('button', { name: 'Новая статья' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  try {
    const panels = page.getByTestId('article-panels');
    // От 1280 px вкладки стоят справа от редактора на одной высоте с ним.
    const [editor, side] = [await page.locator('#kb-content').boundingBox(), await panels.boundingBox()];
    expect(side!.x).toBeGreaterThan(editor!.x + editor!.width - 1);
    await page.locator('#solution-title').fill(title);
    await page.getByLabel('Коротко').fill('Как сдать смену.');
    await page.locator('.doc-editor .node-step p').first().click();
    await page.keyboard.type('Закройте смену и передайте записку');
    await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
    await page.screenshot({ path: 'test-results/hdk3-editor-1280.png' });
    await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
    await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
    // Стрелка переводит на соседнюю вкладку, перезагрузка её не сбрасывает.
    await panels.getByRole('tab', { name: 'Проверка' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(panels.getByRole('tab', { name: 'Свойства' })).toHaveAttribute('aria-selected', 'true');
    await page.reload();
    await expect(panels.getByRole('tab', { name: 'Свойства' })).toHaveAttribute('aria-selected', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto('/ru/agent/kb/read/a/' + number);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  } finally {
    await dbRows(`update hdk_articles set status = 'archived', archived_on = now() where number = $1`, [number]).catch(() => undefined);
  }
});

for (const width of [360, 1280]) {
  test(`экраны чтения: axe без находок и без прокрутки вбок на ${width}`, async ({ page }) => {
    test.setTimeout(120_000);
    const mark = runMark();
    const section = await kbSection('internal', { ru: `Проверка вида ${mark}` });
    try {
      const article = await kbArticle({ title: `Как проверить кассу ${mark}`, section, space: 'internal', audience: 'internal', type: 'instruction', blocks: [paragraph('Перед проверкой закройте смену.'), step('Откройте кассу'), step('Сверьте остаток')] });
      await signInStaff(page, staffAccount('admin'));
      await page.setViewportSize({ width, height: 800 });
      for (const path of ['/ru/agent/kb/read', '/uz/agent/kb/read', '/ru/agent/kb/read/b/internal', `/ru/agent/kb/read/s/${section.ref}`, `/ru/agent/kb/read/a/${article.ref}`, '/ru/agent/kb/read/search?q=сверка', '/ru/agent/kb/read/releases']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await fits(page), `${path} ${width}`).toBe(true);
        expect((await new AxeBuilder({ page }).analyze()).violations, `${path} ${width}`).toEqual([]);
      }
      await page.goto('/ru/agent/kb/read');
      await page.screenshot({ path: `test-results/hdk3-home-${width}.png` });
      await page.goto(`/ru/agent/kb/read/a/${article.ref}`);
      if (width === 360) await page.locator('summary', { hasText: 'Пространства и разделы' }).click();
      await page.screenshot({ path: `test-results/hdk3-article-tree-${width}.png` });
    } finally {
      await dropKbSections([section]);
    }
  });
}
