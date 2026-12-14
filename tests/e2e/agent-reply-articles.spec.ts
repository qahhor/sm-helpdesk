import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { storageStateOf } from './helpers/staff';

// Вставка статьи или решения в ответ по "?" (план GAP1, пункт CR-4; решение 0520): "?" в начале слова открывает окно,
// поиск по справке на языке обращения, превью "Коротко", Enter вставляет ссылку вместо "?", "Ответ из решения"
// вставляет шаги дословно. "?" в конце фразы окно не открывает. Рабочее место проверяется на ноутбуке.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l2') });

const MODULE_CODE = 'e2e-reply-articles';
const tag = () =>
  Array.from({ length: 7 }, () => 'бвгджзклмнпрстфхцчшщ'[Math.floor(Math.random() * 20)])
    .join('')
    .replace(/^./, (c) => c.toUpperCase());

/** Решение для клиентов, опубликованное второй линией через редактор, с векторами индекса. */
async function publishArticle(browser: Browser, title: string, step: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (вставка)", "uz": "Ombor (qõyiş)", "en": "Warehouse (insert)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Склад (вставка)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await page.locator('.doc-editor > p').first().click();
  await page.keyboard.type('Остаток на складе не совпадает с документами.');
  await page.locator('.doc-editor .node-step p').first().click();
  await page.keyboard.type(step);
  await expect(page.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(page, number);
  await page.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await context.close();
  await expect
    .poll(async () => (await dbRows<{ n: number }>(`select count(*)::int as n from hdk_search_documents d join hdk_articles a on a.article_id = d.ref_id where a.number = $1`, [number]))[0]?.n, { timeout: 30_000 })
    .toBeGreaterThan(0);
  return number;
}

/** Обращение клиента ACME Trade в работе на другую тему: статья ищется вручную, а не блоком "Связанные решения". */
async function ticket(): Promise<number> {
  const [client] = await dbRows<{ user_id: string; org_id: string }>(
    `select m.user_id, m.org_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' and m.state = 'active' limit 1`,
  );
  if (!client) throw new Error('нет клиента ACME Trade');
  const [row] = await dbRows<{ number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status)
     values ($1, $2, 'question', 'minor', 'p3', 'org', 'Вопрос по отчётам', 'Где посмотреть движение товара', 'ru', 'portal', 'in_progress') returning number`,
    [client.org_id, client.user_id],
  );
  return Number(row!.number);
}

test('"?" открывает окно статьи: поиск, превью, ссылка вместо знака, ответ из решения, "?" в конце фразы окно не открывает', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const word = tag();
  const title = `Остаток ${word} не сходится`;
  const step = `Проведите инвентаризацию ${word} по складу`;
  const number = await publishArticle(browser, title, step);
  const sup = await ticket();

  await page.goto(`/ru/agent/tickets/SUP-${sup}`);
  const field = page.getByLabel('Текст ответа');
  await expect(page.locator('form[data-ready]')).toBeVisible();
  await field.click();
  await field.pressSequentially('Проверили?');
  await expect(page.locator('[data-article-picker]')).toHaveCount(0);

  await field.pressSequentially(' Смотрите ?');
  const picker = page.locator('[data-article-picker]');
  await expect(picker.getByRole('heading', { name: 'Статья или решение в ответ' })).toBeVisible();
  await picker.getByRole('combobox', { name: 'Поиск по справке' }).fill(word);
  const option = picker.locator(`[data-article-option="${number}"]`);
  await expect(option).toContainText(title);
  await expect(option).toContainText('Решение проблемы');
  await expect(picker.locator(`[data-article-preview="${number}"]`)).toContainText(title);
  expect((await new AxeBuilder({ page }).include('[data-article-picker]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // Enter вставляет ссылку вместо набранного "?": заголовок и адрес на языке обращения.
  await picker.getByRole('combobox', { name: 'Поиск по справке' }).press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(field).toHaveValue(new RegExp(`^Проверили\\? Смотрите ${title}\\nhttps?://[^\\s]+/ru/help/a/${number}-`));
  await expect(field).toBeFocused();

  // Кнопка "Статья" и "Ответ из решения": шаги решения дословно, без модели.
  await field.fill('');
  await page.locator('[data-article-open]').click();
  await picker.getByRole('combobox', { name: 'Поиск по справке' }).fill(word);
  await expect(picker.locator(`[data-article-preview="${number}"]`)).toBeVisible();
  await picker.getByRole('button', { name: 'Ответ из решения' }).click();
  await expect(picker).toHaveCount(0);
  await expect(field).toHaveValue(new RegExp(step));

  // Esc без вставки: "?" остаётся в тексте.
  await field.fill('');
  await field.pressSequentially('?');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(field).toHaveValue('?');
});
