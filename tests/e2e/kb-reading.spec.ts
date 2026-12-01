import { expect, type Page, test } from '@playwright/test';
import { kbArticle, type KbArticle, type KbSection, kbSection, paragraph, runMark, table } from './helpers/kb-reader';

// Чтение справки на любом экране (веха K3, задача Б3; KB-12; ТЗ 8.1, 18.9): ширины 360, 768 и 1280, узбекский текст с
// длинными словами. Страницы не прокручиваются вбок, всё, что нажимают, не меньше 44 px, широкая таблица прокручивается
// в своей рамке, длинное слово и длинный заголовок переносятся. Ширина задаётся в тесте, поэтому файл идёт одним
// проектом (ноутбук).

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'ширины задаются в самом тесте');
});

const WIDTHS = [360, 768, 1280] as const;
const LONG_WORD = 'Hisobotlarnitayyorlashdagiqoldiqlarnihisoblashjarayonidagixatoliklarnituzatish';

type Pages = { section: KbSection; article: KbArticle; wide: KbArticle };

async function prepare(): Promise<Pages> {
  const mark = runMark();
  const section = await kbSection('help', { ru: `Ombor qoldiqlari va hisobotlarni tayyorlash ${mark}`, uz: `Ombor qoldiqlari va hisobotlarni tayyorlash ${mark}` });
  const uzTitle = `${LONG_WORD} ${mark}`;
  const article = await kbArticle({
    title: uzTitle,
    section,
    copies: { uz: uzTitle },
    summary: `Qisqa javob: ${LONG_WORD} uchun hujjatni qayta o'tkazing.`,
    blocks: [paragraph(`Omborda qoldiq noto'g'ri ko'rsatilsa, ${LONG_WORD} bo'limini oching va hujjatni qayta o'tkazing.`)],
  });
  const wide = await kbArticle({
    title: `Jadval ${mark}`,
    section,
    copies: { uz: `Jadval ${mark}` },
    blocks: [
      paragraph('Quyidagi jadvalda barcha maydonlar.'),
      table([
        ['Maydon', 'Tavsif', 'Majburiy', 'Misol', 'Izoh', 'Versiya'],
        ['qoldiq_miqdori_hisobot', 'Ombordagi qoldiqning hisobotdagi miqdori', 'ha', '1234567890', 'hisoblanadigan_maydon_nomi', '5.12'],
        ['narx_turi_identifikatori', 'Narx turining ichki identifikatori', "yo'q", 'price_type_retail_default', 'faqat_administrator_uchun', '5.11'],
      ]),
    ],
  });
  return { section, article, wide };
}

/** Страница не шире окна: прокрутки вбок нет. */
async function noHorizontalScroll(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, label).toBeLessThanOrEqual(0);
}

let pages: Pages;
test.beforeAll(async () => {
  pages = await prepare();
});

test('no horizontal scroll on home, section and article', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/uz/kb', `/uz/kb/s/${pages.section.number}`, `/uz/kb/a/${pages.article.number}`, `/uz/kb/a/${pages.wide.number}`]) {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      await noHorizontalScroll(page, `${width} ${path}`);
    }
  }
});

test('tap targets are at least 44 px', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/uz/kb', `/uz/kb/s/${pages.section.number}`, `/uz/kb/a/${pages.article.number}`]) {
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();
      // Видимые ссылки и кнопки шапки, страницы и подвала. Ссылка "к содержимому" видна только при фокусе.
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('header a, header button, main a, main button, footer a, footer button, [data-reader] > div a')]
          .filter((el) => {
            const box = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return box.width > 1 && box.height > 1 && style.visibility !== 'hidden';
          })
          .filter((el) => {
            const box = el.getBoundingClientRect();
            return box.height < 44 || box.width < 44;
          })
          .map((el) => `${el.tagName} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
      );
      expect(small, `${width} ${path}`).toEqual([]);
    }
  }
});

test('wide table scrolls inside its frame', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/uz/kb/a/${pages.wide.number}`);
  const frame = page.locator('table').first().locator('xpath=..');
  await expect(frame).toBeVisible();
  const sizes = await frame.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflow: getComputedStyle(el).overflowX }));
  expect(sizes.overflow).toBe('auto');
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  await noHorizontalScroll(page, 'table 360');
  // Рамку прокручивают пальцем: содержимое сдвигается, страница остаётся на месте.
  await frame.evaluate((el) => el.scrollBy({ left: 200 }));
  expect(await frame.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
});

test('long word and long title wrap', async ({ page }) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/uz/kb/a/${pages.article.number}`);
    const viewport = width;
    for (const locator of [page.getByRole('heading', { level: 1 }), page.getByTestId('reader-summary'), page.getByTestId('reader-article').locator('p').filter({ hasText: "Omborda qoldiq noto'g'ri" })]) {
      const box = await locator.first().boundingBox();
      expect(box, `${width}`).not.toBeNull();
      expect(box!.x + box!.width, `${width}`).toBeLessThanOrEqual(viewport);
      const inner = await locator.first().evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(inner, `${width}`).toBeLessThanOrEqual(0);
    }
    await noHorizontalScroll(page, `${width} article`);
    // Длинное название раздела в карточке и хлебных крошках тоже переносится.
    await page.goto(`/uz/kb/s/${pages.section.number}`);
    await noHorizontalScroll(page, `${width} section`);
  }
});
