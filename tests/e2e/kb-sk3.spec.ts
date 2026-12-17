import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { type KbArticle, kbArticle, kbSection, paragraph, step } from './helpers/kb-reader';
import { storageStateOf } from './helpers/staff';

// Сценарий SK3 "Перевод" (веха KA, задача 2; ТЗ 18.6, 18.15; KB-05, KB-40, KB-63; решения 0221, 0245, 0260) на
// заглушке модели (AI_STUB=1). Шаг 1: из списка "Нужен перевод" в "перевод рядом". Шаг 2: "Перевести с Тезом", рядом с
// блоком подсказка глоссария (сам термин в запросе к модели проверяет kb-translate-glossary.test.ts: заглушка его не
// применяет). Шаг 3: вычитка, "Подтвердить перевод", после публикации язык "Проверен". Шаг 4: машинный перевод
// публикуется до вычитки с "Коротко", написанным человеком; клиент видит пометку. Шаг 5: языка нет, клиент видит
// статью на запасном языке с пометкой.

const tag = Math.random().toString(36).slice(2, 8);
const TERM = { ru: 'пересорт', uz: 'qayta saralash', en: 'regrading' };

test.describe.configure({ mode: 'serial' });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

let article: KbArticle;

async function staffPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  return context.newPage();
}

test('SK3 steps 1-3: from "Нужен перевод" to the side-by-side view, AI translation with a glossary hint, the confirmed translation is reviewed', async ({ browser }) => {
  // Термин глоссария: уникальность по русскому слову, повторный прогон его не дублирует.
  await dbRows(`insert into hdk_glossary_terms (terms) values ($1::jsonb) on conflict do nothing`, [JSON.stringify(TERM)]);
  const section = await kbSection('clients', { ru: `Склад SK3 ${tag}` });
  article = await kbArticle({ title: `Исправление остатков ${tag}`, section, space: 'clients', blocks: [paragraph(`Документ исправляет пересорт товара ${tag}`), step('Проведите документ пересорта')] });
  // Модуль и шаг обязательны для публикации решения (ARTICLE_TYPE_RULES): модуль помощник теста не ставит.
  await dbRows(`insert into hdr_product_modules (code, name) values ('e2e-kb-sk3', '{"ru": "Склад (SK3)", "uz": "Ombor (SK3)", "en": "Warehouse (SK3)"}') on conflict (code) do nothing`);
  await dbRows(`update hdk_articles set module_id = (select module_id from hdr_product_modules where code = 'e2e-kb-sk3') where article_id = $1`, [article.articleId]);
  const page = await staffPage(browser);

  await page.goto(`/ru/agent/kb/translations?kind=missing&space=clients&lang=uz`);
  const row = page.locator(`li[data-number="${article.number}"][data-locale="uz"]`);
  await expect(row).toBeVisible();
  await row.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/ru/agent/solutions/${article.number}\\?locale=uz`));
  await expect(page.getByTestId('translation-start')).toBeVisible();

  await page.getByRole('button', { name: 'Перевести с Тезом' }).click();
  const original = page.getByTestId('solution-original');
  await expect(original).toBeVisible({ timeout: 30_000 });
  await expect(original).toContainText(`Документ исправляет пересорт товара ${tag}`);
  await expect(original.locator('[data-glossary]').first()).toHaveText(`По глоссарию «${TERM.ru}» переводится как «${TERM.uz}»`);
  // Машинный перевод ждёт вычитки: в панели готовности кнопка "Подтвердить перевод".
  const review = page.getByTestId('solution-review');
  const confirm = review.getByRole('button', { name: 'Подтвердить перевод' });
  await expect(confirm).toBeVisible();

  // Вычитка: "Коротко" на языке перевода пишет человек, затем "Подтвердить перевод" снимает пометку машинного.
  await fillSummary(page, article.number, `Qayta saralash hujjat bilan tuzatiladi ${tag}.`, 'uz');
  await confirm.click();
  await expect(confirm).toHaveCount(0, { timeout: 15_000 });
  await expect(review).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  await review.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('solution-languages').locator('[data-locale="uz"]')).toContainText('Проверен');
  await page.context().close();
});

test('SK3 step 4: a machine translation is published before reading with a human summary, the client sees the mark and the original link', async ({ browser }) => {
  const page = await staffPage(browser);
  await page.goto(`/ru/agent/solutions/${article.number}?locale=en`);
  await expect(page.getByTestId('translation-start')).toBeVisible();
  await page.getByRole('button', { name: 'Перевести с Тезом' }).click();
  await expect(page.getByTestId('solution-original')).toBeVisible({ timeout: 30_000 });
  await fillSummary(page, article.number, `Regrading is fixed with a document ${tag}.`, 'en');
  const review = page.getByTestId('solution-review');
  await expect(review).toHaveAttribute('data-ready', 'yes', { timeout: 15_000 });
  await review.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('solution-languages').locator('[data-locale="en"]')).toContainText('Машинный');
  await page.context().close();

  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const reader = await client.newPage();
  await reader.goto(`/en/help/a/${article.number}`);
  await expect(reader.getByTestId('solution-page')).toHaveAttribute('data-locale', 'en');
  await expect(reader.getByTestId('solution-page')).toContainText('Machine translation.');
  await expect(reader.getByTestId('solution-page').getByRole('link', { name: /^Original: / })).toHaveAttribute('href', new RegExp(`/ru/help/a/${article.number}`));
  await client.close();
});

test('SK3 step 5: without a translation the client reads the article in the fallback language with a note', async ({ browser }) => {
  const section = await kbSection('clients', { ru: `Касса SK3 ${tag}` });
  const only = await kbArticle({ title: `Закрытие смены ${tag}`, section, space: 'clients' });
  const client = await browser.newContext({ storageState: CLIENT_STATE });
  const reader = await client.newPage();
  await reader.goto(`/en/help/a/${only.number}`);
  await expect(reader).toHaveURL(new RegExp(`^[^?]*/en/help/a/${only.number}`));
  await expect(reader.getByTestId('solution-page')).toHaveAttribute('data-locale', 'ru');
  await expect(reader.getByText('This solution is not translated into your language yet. Shown in:', { exact: false })).toBeVisible();
  await client.close();
});
