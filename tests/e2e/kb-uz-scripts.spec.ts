import { expect, test } from '@playwright/test';
import { dropKbSections, indexed, kbArticle, kbSection } from './helpers/kb-reader';

// Поиск по справке на узбекском в любой записи (план IMP1, решения 1-5): статья в новой записи латиницы (решение 0295)
// находится вопросом кириллицей, старой латиницей с апострофом и новой записью. Открытая справка, без входа.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'поиск справки проверяется один раз, на ноутбуке');
});

test('узбекская статья в новой записи находится запросом кириллицей, старой и новой латиницей', async ({ page }) => {
  const mark = `${Date.now()}`.slice(-6);
  const section = await kbSection('help', { ru: `Отчёты ${mark}`, uz: `Hisobotlar ${mark}` });
  try {
    const title = `Yetkazib beruvçilar bõyiça qarzdorlik hisobotini şakllantiriş ${mark}`;
    const article = await kbArticle({ title, section, copies: { uz: title } });
    await indexed(article);
    for (const q of ['Етказиб берувчилар бўйича қарздорлик ҳисоботи', "Yetkazib beruvchilar bo'yicha qarzdorlik hisoboti", 'Yetkazib beruvçilar bõyiça qarzdorlik hisoboti']) {
      await page.goto(`/uz/kb/search?${new URLSearchParams({ q })}`);
      await expect(page.getByTestId('kb-search-articles').getByRole('link', { name: title }), q).toBeVisible();
    }
  } finally {
    await dropKbSections([section]);
  }
});
