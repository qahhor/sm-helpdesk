import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Экран "Пробелы в знаниях" (веха K4, задача 5; KB-26; ТЗ 18.9, строки 4598-4612; решение 0235): список по частоте,
// фильтры по источнику, модулю, периоду и состоянию, "Не нужно" закрывает тему, "Создать" открывает черновик статьи с
// темой в заголовке. Сотрудник с уровнем 2 список видит, но действий у него нет. Темы ставит в базу сам тест: их
// собирает ночная задача kb.gaps, её проверяет tests/integration/kb-gaps.test.ts.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'экран рабочего места на ноутбуке');
});

const MODULE_CODE = 'e2e-kb-gaps';
const tag = () => Math.random().toString(36).slice(2, 8);
const main = (page: Page) => page.getByRole('main');

async function staffPage(browser: Browser, key: 'l1' | 'l2'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

type Seed = { topic: string; source: 'search' | 'ticket' | 'ai_handoff'; count: number; daysAgo?: number; module?: boolean };

/** Темы теста с меткой прогона: тесты идут одновременно и видят темы друг друга, поэтому сверяются только свои. */
async function seed(mark: string, gaps: Seed[]): Promise<void> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса (пробелы)", "uz": "Kassa (bo''shliqlar)", "en": "Cash desk (gaps)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  for (const gap of gaps) {
    const topic = `e2e-gap ${mark} ${gap.topic}`;
    await dbRows(
      `insert into hdk_gaps (topic, topic_key, source, locale, count, last_seen_on, examples, module_id)
       values ($1, $1, $2, 'ru', $3, now() - make_interval(days => $4), array[$1, $1 || ' срочно'], case when $5 then (select module_id from hdr_product_modules where code = $6) end)`,
      [topic, gap.source, gap.count, gap.daysAgo ?? 0, gap.module === true, MODULE_CODE],
    );
  }
}

const topics = async (page: Page, mark: string) => (await main(page).locator('[data-gap] [data-topic]').allTextContents()).filter((topic) => topic.includes(mark));

test('list by frequency, filters, dismiss and a draft from a gap', async ({ browser }) => {
  const mark = tag();
  await seed(mark, [
    { topic: 'печать ценников', source: 'search', count: 9, daysAgo: 40 },
    { topic: 'возврат товара от клиента', source: 'search', count: 41 },
    { topic: 'не приходит код подтверждения', source: 'ai_handoff', count: 17 },
    { topic: 'как закрыть кассовую смену', source: 'ticket', count: 12, module: true },
  ]);
  const page = await staffPage(browser, 'l2');
  // Список открывается со страницы статей.
  await page.goto('/ru/agent/kb');
  await main(page).getByRole('navigation', { name: 'Разделы базы знаний' }).getByRole('link', { name: 'Задачи' }).click();
  await main(page).getByRole('navigation', { name: 'Задачи' }).getByRole('link', { name: 'Пробелы в знаниях' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/kb\/gaps$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Пробелы в знаниях' })).toBeVisible();
  // По умолчанию открытые темы за 30 дней, по частоте: тема сорокадневной давности в список не входит.
  expect(await topics(page, mark)).toEqual([`e2e-gap ${mark} возврат товара от клиента`, `e2e-gap ${mark} не приходит код подтверждения`, `e2e-gap ${mark} как закрыть кассовую смену`]);
  const first = main(page).locator('[data-gap]', { hasText: `${mark} возврат товара от клиента` });
  await expect(first).toContainText('Поиск без результата');
  await expect(first).toContainText('41');
  // Фильтры: период, источник, модуль.
  await main(page).getByLabel('Период').selectOption({ label: '90 дней' });
  await main(page).getByRole('button', { name: 'Показать' }).click();
  expect(await topics(page, mark)).toHaveLength(4);
  await main(page).getByLabel('Источник').selectOption({ label: 'Передача от Теза' });
  await main(page).getByRole('button', { name: 'Показать' }).click();
  expect(await topics(page, mark)).toEqual([`e2e-gap ${mark} не приходит код подтверждения`]);
  await main(page).getByLabel('Источник').selectOption({ label: 'Любой' });
  await main(page).getByLabel('Модуль').selectOption({ label: 'Касса (пробелы)' });
  await main(page).getByRole('button', { name: 'Показать' }).click();
  expect(await topics(page, mark)).toEqual([`e2e-gap ${mark} как закрыть кассовую смену`]);
  await expect(main(page).locator('[data-gap]', { hasText: mark })).toContainText('Касса (пробелы)');
  // "Не нужно": тема уходит из открытых и остаётся в закрытых, откуда её можно вернуть.
  await page.goto('/ru/agent/kb/gaps?period=90');
  const dismissed = main(page).locator('[data-gap]', { hasText: `${mark} печать ценников` });
  await dismissed.getByRole('button', { name: 'Не нужно' }).click();
  await expect(main(page).getByText('Тема закрыта: статья по ней не нужна.')).toBeVisible();
  await expect(main(page).locator('[data-gap]', { hasText: `${mark} печать ценников` })).toHaveCount(0);
  await main(page).getByLabel('Состояние').selectOption({ label: 'Закрытые' });
  await main(page).getByRole('button', { name: 'Показать' }).click();
  await expect(main(page).locator('[data-gap]', { hasText: `${mark} печать ценников` }).getByRole('button', { name: 'Вернуть в открытые' })).toBeVisible();
  // "Создать": открывается редактор черновика с темой в заголовке; тема запланирована и ведёт на статью.
  await page.goto('/ru/agent/kb/gaps');
  await main(page).locator('[data-gap]', { hasText: `${mark} возврат товара от клиента` }).getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/, { timeout: 15_000 });
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await expect(page.getByRole('textbox', { name: 'Заголовок' })).toHaveValue(`e2e-gap ${mark} возврат товара от клиента`);
  const [gap] = await dbRows<{ status: string; number: string | null }>(
    `select g.status, a.number::text as number from hdk_gaps g left join hdk_articles a on a.article_id = g.article_id where g.topic = $1`,
    [`e2e-gap ${mark} возврат товара от клиента`],
  );
  expect(gap).toEqual({ status: 'planned', number: String(number) });
  // Примеры запросов лежат заметкой для сотрудников.
  const [note] = await dbRows<{ body: string }>(`select body from hdk_staff_notes where article_id = (select article_id from hdk_articles where number = $1)`, [number]);
  expect(note!.body).toContain(`- e2e-gap ${mark} возврат товара от клиента срочно`);
  await page.goto('/ru/agent/kb/gaps?status=planned');
  await expect(main(page).locator('[data-gap]', { hasText: `${mark} возврат товара от клиента` }).getByRole('link', { name: `Черновик №${number}` })).toBeVisible();
  await dbRows(`delete from hdk_draft_locks where article_id = (select article_id from hdk_articles where number = $1)`, [number]);
  await page.context().close();
});

test('level 2 sees the list without actions', async ({ browser }) => {
  const mark = tag();
  await seed(mark, [{ topic: 'интеграция с маркетплейсом', source: 'search', count: 5 }]);
  const page = await staffPage(browser, 'l1');
  await page.goto('/ru/agent/kb/gaps');
  const row = main(page).locator('[data-gap]', { hasText: `${mark} интеграция с маркетплейсом` });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
  await expect(main(page).getByText('Создавать черновик и закрывать тему может сотрудник с уровнем рецензента')).toBeVisible();
  // Фильтр другого источника эту тему не показывает.
  await page.goto('/ru/agent/kb/gaps?source=ticket');
  await expect(main(page).getByRole('heading', { level: 1, name: 'Пробелы в знаниях' })).toBeVisible();
  await expect(main(page).locator('[data-gap]', { hasText: mark })).toHaveCount(0);
  await page.context().close();
});
