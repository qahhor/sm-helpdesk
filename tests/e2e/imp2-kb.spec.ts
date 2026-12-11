import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { dropKbSections, kbArticle, type KbSection, kbSection, paragraph, runMark } from './helpers/kb-reader';

// Открытая справка, вторая очередь (план IMP2, решения 7, 10, 11 и 13; оценка 11.12.2026, P2 9, 15, 17 и P3 22, 23):
// - 1280 и 1920 px: оглавление сбоку при трёх h2, читаемые якоря, "Копировать ссылку" у h2, поле поиска в шапке и тело
//   статьи не шире токена ширины текста;
// - телефон: язык в меню шапки (отдельной полосы нет), крошки свёрнуты до "..." и двух последних звеньев, тело статьи
//   без рамки карточки, описание раздела под заголовком;
// - печать статьи с её страницы (Ctrl+P): без шапки, поиска, оценки и подвала.
// Каждая страница без серьёзных нарушений доступности (axe).

/** Ширина текста клиента (--container-client-text в src/ui/tokens.css). */
const CLIENT_TEXT = 768;

async function noAxeViolations(page: Page, where: string): Promise<void> {
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), where).toEqual([]);
}

const heading = (text: string) => ({ type: 'heading', attrs: { id: `h2${runMark()}`, level: 2 }, content: [{ type: 'text', text }] });

/** Статья с тремя разделами h2 и описанием раздела; раздел вложен в родителя (три звена крошек). */
async function prepare(mark: string) {
  const parent = await kbSection('help', { ru: `Склад ${mark}` });
  const child = await kbSection('help', { ru: `Остатки ${mark}` });
  await dbRows(`update hdk_sections set parent_id = $1 where section_id = $2`, [parent.sectionId, child.sectionId]);
  await dbRows(`update hdk_section_translations set description = $2 where section_id = $1 and locale = 'ru'`, [child.sectionId, `Как вести остатки склада ${mark}.`]);
  const article = await kbArticle({
    title: `Списание остатков ${mark}`,
    section: child,
    blocks: [heading('Что проверить'), paragraph(`Проверьте склад ${mark}.`), heading('Как списать'), paragraph('Откройте документ.'), heading('Если не вышло'), paragraph('Создайте обращение.')],
  });
  return { parent, child, article, sections: [child, parent] as KbSection[] };
}

test.describe('широкий экран', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'desktop', 'ширины 1280 и 1920 задаются в самом тесте');
  });

  test('оглавление сбоку при трёх h2, читаемые якоря, ссылка на раздел, ширина чтения и поиска по токену', async ({ page, context }) => {
    const mark = runMark();
    const data = await prepare(mark);
    try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      for (const width of [1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/ru/kb/a/${data.article.ref}`);
        const toc = page.getByRole('navigation', { name: 'Содержание' });
        await expect(toc, `${width}`).toBeVisible();
        await expect(toc.getByRole('link')).toHaveText(['Что проверить', 'Как списать', 'Если не вышло']);
        await expect(page.getByRole('heading', { level: 2, name: 'Как списать' })).toHaveAttribute('id', 'kak-spisat');
        // Оглавление сбоку от тела статьи, а не под ним.
        const article = await page.getByTestId('reader-article').boundingBox();
        const side = await toc.boundingBox();
        expect(side!.x, `${width}`).toBeGreaterThan(article!.x + article!.width - 1);
        // Тело статьи и поле поиска в шапке не шире текста клиента.
        expect(article!.width, `${width}`).toBeLessThanOrEqual(CLIENT_TEXT);
        const search = await page.locator('header [data-slot="kb-search"]').boundingBox();
        expect(search!.width, `${width}`).toBeLessThanOrEqual(CLIENT_TEXT);
        await toc.getByRole('link', { name: 'Если не вышло' }).click();
        await expect(page).toHaveURL(new RegExp(`/ru/kb/a/${data.article.ref}#esli-ne-vyshlo$`));
        await noAxeViolations(page, `статья ${width}`);
      }
      // "Копировать ссылку" у h2: адрес с якорем в буфере, итог в общей живой области страницы.
      await page.getByRole('button', { name: 'Копировать ссылку' }).nth(1).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/ru/kb/a/${data.article.ref}#kak-spisat$`));
      await expect(page.getByTestId('reader-live-status')).toHaveText('Ссылка на раздел скопирована');
      // Прежний якорь #b-{id} ведёт к тому же заголовку.
      const legacy = await page.getByRole('heading', { level: 2, name: 'Как списать' }).locator('span[id^="b-"]').getAttribute('id');
      expect(legacy).toMatch(/^b-h2/);
      // Статья с двумя h2 без оглавления.
      const short = await kbArticle({ title: `Два раздела ${mark}`, section: data.child, blocks: [heading('Один'), paragraph('a'), heading('Два'), paragraph('b')] });
      await page.goto(`/ru/kb/a/${short.ref}`);
      await expect(page.getByTestId('reader-article')).toBeVisible();
      await expect(page.getByTestId('reader-toc')).toHaveCount(0);
    } finally {
      await dropKbSections(data.sections);
    }
  });

  test('Ctrl+P на странице статьи: без шапки, поиска, оценки, действий и подвала, текст статьи на месте', async ({ page }) => {
    const mark = runMark();
    const data = await prepare(mark);
    try {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/ru/kb/a/${data.article.ref}`);
      await expect(page.getByTestId('reader-feedback')).toBeVisible();
      await page.emulateMedia({ media: 'print' });
      for (const hidden of [page.locator('header').first(), page.getByRole('search'), page.getByTestId('reader-feedback'), page.getByTestId('reader-actions'), page.getByTestId('reader-footer'), page.getByTestId('reader-toc')])
        await expect(hidden).toBeHidden();
      await expect(page.getByRole('heading', { level: 1, name: data.article.title })).toBeVisible();
      await expect(page.getByTestId('reader-article')).toContainText(`Проверьте склад ${mark}.`);
      await expect(page.getByRole('button', { name: 'Копировать ссылку' }).first()).toBeHidden();
      await page.emulateMedia({ media: 'screen' });
    } finally {
      await dropKbSections(data.sections);
    }
  });
});

test.describe('телефон', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== 'phone', 'проверяется на телефоне 360 px');
  });

  test('язык в меню шапки, крошки свёрнуты до двух последних звеньев, тело без рамки, описание раздела', async ({ page }) => {
    const mark = runMark();
    const data = await prepare(mark);
    try {
      await page.goto(`/ru/kb/a/${data.article.ref}`);
      await expect(page.getByRole('heading', { level: 1, name: data.article.title })).toBeVisible();
      // Отдельной полосы языков под шапкой нет: ссылки языков скрыты до раскрытия меню.
      await expect(page.locator('a[hreflang="uz"]').filter({ visible: true })).toHaveCount(0);
      const menu = page.getByTestId('reader-language-menu');
      await expect(menu).toBeVisible();
      await menu.locator('summary').click();
      await expect(menu.getByRole('link', { name: /узбекский|Õzbekça/i })).toBeVisible();
      await noAxeViolations(page, 'статья, меню языка открыто');
      await menu.locator('summary').click();
      // Крошки: "..." ведёт на главную справки, видны два последних звена.
      const crumbs = page.getByTestId('reader-breadcrumbs');
      const more = crumbs.locator('[data-crumb-more] a');
      await expect(more).toBeVisible();
      await expect(more).toHaveAttribute('href', '/ru/kb');
      await expect(more).toHaveAccessibleName('Справка');
      await expect(crumbs.getByRole('link', { name: `Склад ${mark}` })).toBeVisible();
      await expect(crumbs.getByRole('link', { name: `Остатки ${mark}` })).toBeVisible();
      await expect(crumbs.locator('li:not([data-crumb-more])').filter({ visible: true })).toHaveCount(2);
      // Тело статьи на телефоне без рамки карточки.
      // Карточка тела: родитель блока с языком статьи (CardContent), в котором стоит текст статьи.
      const body = page.getByTestId('reader-article').locator('div[lang="ru"]').filter({ hasText: `Проверьте склад ${mark}.` }).first().locator('xpath=..');
      expect(await body.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
      // Описание раздела под заголовком страницы раздела и в meta description.
      await page.goto(`/ru/kb/s/${data.child.ref}`);
      await expect(page.getByTestId('reader-section-description')).toHaveText(`Как вести остатки склада ${mark}.`);
      await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', `Как вести остатки склада ${mark}.`);
      await noAxeViolations(page, 'раздел');
      // Язык из меню: та же страница на узбекском.
      await page.goto(`/ru/kb/a/${data.article.ref}`);
      await page.getByTestId('reader-language-menu').locator('summary').click();
      await page.getByTestId('reader-language-menu').locator('a[hreflang="en"]').click();
      await expect(page).toHaveURL(new RegExp(`/en/kb/a/${data.article.number}`));
    } finally {
      await dropKbSections(data.sections);
    }
  });
});
