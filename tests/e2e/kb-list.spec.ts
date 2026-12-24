import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { signInStaff, staffAccount, storageStateOf } from './helpers/staff';
import { openStaffSection } from './helpers/staff-nav';

// Список статей базы знаний и новая статья (веха K1, задача 9; ТЗ 18.9 "Список статей"; SK1, шаг 1): автор выбирает
// пространство, раздел, вид и шаблон и попадает в редактор статьи с блоками шаблона. Раздел теста создаётся в
// "Для клиентов" и удаляется вместе со статьёй: параллельные тесты его не видят.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке; узкие ширины задаёт тест доступности');
});

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;

async function section(name: string): Promise<string> {
  const [row] = await dbRows<{ section_id: string }>(`insert into hdk_sections (space_id) select space_id from hdk_spaces where code = 'clients' returning section_id`);
  await dbRows(`insert into hdk_section_translations (section_id, locale, name, slug) values ($1, 'ru', $2, $3)`, [row!.section_id, name, `s-${unique()}`]);
  return row!.section_id;
}

test('author creates an instruction from the list: space, section, template, and lands in the editor', async ({ page }) => {
  const name = `Возвраты ${unique()}`;
  const sectionId = await section(name);
  const title = `Как оформить возврат ${unique()}`;
  try {
    await signInStaff(page, staffAccount('l1'));
    await page.goto('/ru/agent');
    await openStaffSection(page, 'Знания', 'База знаний');
    // База знаний открывается чтением (план HDK3); ведение статей в одном переходе под деревом.
    await expect(page).toHaveURL(/\/ru\/agent\/kb\/read$/);
    await page.getByRole('navigation', { name: 'Пространства и разделы' }).getByRole('link', { name: 'Все статьи' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/kb$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('База знаний');
    await page.getByRole('link', { name: 'Новая статья' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/kb\/new$/);
    const form = page.getByTestId('kb-new');
    await form.getByLabel('Заголовок').fill(title);
    await form.getByLabel('Пространство').selectOption({ label: 'Для клиентов' });
    await form.getByLabel('Раздел').selectOption({ label: name });
    await form.getByLabel('Вид статьи').selectOption({ label: 'Инструкция' });
    // Шаблоны вида и языка: по умолчанию выбран шаблон по умолчанию.
    await expect(form.getByLabel('Шаблон', { exact: true })).toHaveValue(/[0-9a-f-]{36}/);
    await expect(form.getByLabel('Шаблон', { exact: true }).locator('option:checked')).toHaveText('Инструкция');
    await form.getByRole('button', { name: 'Создать статью' }).click();
    await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
    // В редакторе блоки шаблона инструкции.
    const editor = page.getByRole('textbox').filter({ hasText: 'Что понадобится' });
    await expect(editor).toContainText('Что сделать');
    await expect(editor).toContainText('Что получится');
    const [article] = await dbRows<{ number: string; type: string; section_id: string }>(
      `select a.number, a.type, a.section_id from hdk_articles a join hdk_article_versions v using (article_id) where v.title = $1`,
      [title],
    );
    expect(article).toMatchObject({ type: 'instruction', section_id: sectionId });
    // Статья в списке с хлебными крошками и фильтром раздела.
    await page.goto(`/ru/agent/kb?section=${sectionId}`);
    const row = page.getByTestId('kb-list').locator(`[data-article="${article!.number}"]`);
    await expect(row.getByTestId('kb-crumbs')).toHaveText(`База знаний > Для клиентов > ${name}`);
    await expect(row.locator('[data-locale="ru"]')).toHaveText('Черновик');
    const filters = page.getByTestId('kb-filters');
    await filters.locator('[name="state"]').selectOption('draft');
    await filters.locator('[name="q"]').fill('#' + article!.number);
    await filters.getByRole('button', { name: 'Показать' }).click();
    await expect(page).toHaveURL(/state=draft/);
    await expect(row.locator('[data-column="state"]')).toContainText('Черновик');
    await page.setViewportSize({ width: 360, height: 800 });
    await row.scrollIntoViewIfNeeded();
    expect(await row.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(360);
    await expect(page.getByTestId('kb-list').locator('[data-article]')).toHaveCount(1);
  } finally {
    await dbRows(`delete from hdk_articles where article_id in (select article_id from hdk_article_versions where title = $1)`, [title]).catch(() => undefined);
    await dbRows(`delete from hdk_sections where section_id = $1`, [sectionId]).catch(() => undefined);
  }
});

// Отдельный результат для каждой ширины. При сбое повторяем только пять страниц этой ширины.
for (const width of [390, 600, 768, 1440]) {
  test(`knowledge base list and new article: axe without findings and no horizontal scroll at ${width}`, async ({ page }) => {
    test.setTimeout(120_000);
    await signInStaff(page, staffAccount('admin'));
    // 600 и списки на узбекском и английском: строки uz длиннее (проверка K1-K2, F15).
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/ru/agent/kb', '/ru/agent/kb/new', '/ru/agent/kb/templates', '/uz/agent/kb', '/en/agent/kb']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // Раздел "Создать с Claude" включён на весь прогон (global-setup): он проверяется на каждой ширине (решение 0244, U-I8).
      if (path === '/ru/agent/kb/new') await expect(page.getByTestId('kb-new-ai')).toBeVisible();
      expect(await fits(page), `${path} ${width}`).toBe(true);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations, `${path} ${width}`).toEqual([]);
    }
  });
}

test('the Uzbek knowledge base list fits 600 px for the care department', async ({ browser }) => {
  // Проверка K1-K2, F15: на 600 узбекские подписи шапки выводили страницу за край на 3 px.
  const context = await browser.newContext({ storageState: storageStateOf('care'), viewport: { width: 600, height: 900 } });
  const page = await context.newPage();
  for (const path of ['/uz/agent/kb', '/en/agent/kb', '/ru/agent/kb']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await fits(page), path).toBe(true);
  }
  await context.close();
});
