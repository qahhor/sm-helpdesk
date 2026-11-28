import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';

// Отметка "ответ уже был в знаниях" на странице обращения сотрудника (волна W9, задача 4; решение 0184): признак (г)
// второго числа решения ТЗ 83. Первая линия отмечает решение номером, решение, опубликованное после обращения, не
// принимается, отметка снимается; клиент на своей странице обращения блока не видит. Проверяется на ноутбуке.

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});

const main = (page: Page) => page.getByRole('main');

/** Решение для клиентов с опубликованной копией на русском; published: момент публикации. */
async function solution(title: string, published: string): Promise<number> {
  const [article] = await dbRows<{ article_id: string; number: string }>(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id, number`);
  const doc = JSON.stringify({ version: 1, blocks: [] });
  const [version] = await dbRows<{ version_id: string }>(
    `insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, $2, $3, 'published') returning version_id`,
    [article!.article_id, title, doc],
  );
  await dbRows(
    `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, published_on) values ($1, $2, 'ru', $3, 'clients', $4, $5, $4, 'e2e-otmetka', 'ru', ${published})`,
    [article!.article_id, article!.number, version!.version_id, title, doc],
  );
  return Number(article!.number);
}

/** Обращение клиента, созданное через портал. Возвращает номер. */
async function clientTicket(browser: Browser, description: string): Promise<number> {
  const context = await browser.newContext({ storageState: CLIENT_STATE });
  const page = await context.newPage();
  await page.goto('/ru/tickets/new');
  await expect(page.locator('form[data-ready]').first()).toBeAttached();
  await page.getByLabel('Что случилось?').fill(description);
  await dbRows(`delete from hdc_rate_limits where code like 'ticket-create:user:%'`);
  await page.getByRole('button', { name: 'Отправить обращение' }).click();
  await expect(page).toHaveURL(/\/ru\/tickets\/SUP-\d+/);
  const number = Number(/SUP-(\d+)/.exec(page.url())?.[1]);
  await context.close();
  return number;
}

test('first line marks the answer that was already in knowledge, a later solution is refused, the client sees nothing', async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const ready = await solution(`Готовый ответ ${stamp}`, `now() - interval '1 day'`);
  const number = await clientTicket(browser, `Как распечатать накладную ${stamp}`);
  const late = await solution(`Поздний ответ ${stamp}`, `now() + interval '1 minute'`);

  const context = await browser.newContext({ storageState: storageStateOf('l1') });
  const page = await context.newPage();
  await page.goto(`/ru/agent/tickets/SUP-${number}`);
  const block = main(page).getByTestId('knowledge-mark');
  await expect(block).toContainText('Ответ уже был в знаниях');
  await expect(block).toContainText('Не отмечено');

  await block.getByLabel('Номер решения или ссылка на него').fill(String(late));
  await block.getByRole('button', { name: 'Отметить' }).click();
  await expect(block.getByRole('alert')).toHaveText('Нет такого решения для клиентов, опубликованного до создания обращения.');

  await block.getByLabel('Номер решения или ссылка на него').fill(String(ready));
  await block.getByRole('button', { name: 'Отметить' }).click();
  await expect(block.locator(`[data-knowledge-marked="${ready}"]`)).toContainText(`Решение ${ready}. Отметил`);
  const [row] = await dbRows<{ article: string | null }>(`select a.number::text as article from hdt_tickets t left join hdk_articles a on a.article_id = t.knowledge_article_id where t.number = $1`, [number]);
  expect(row?.article).toBe(String(ready));
  const audit = await dbRows<{ action: string }>(`select action from hdc_audit_log where action like 'ticket.knowledge_%' and diff ->> 'number' = $1`, [String(number)]);
  expect(audit.map((r) => r.action)).toEqual(['ticket.knowledge_marked']);
  const axe = await new AxeBuilder({ page }).include('[data-testid="knowledge-mark"]').analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);

  // Клиент: на странице обращения нет ни блока, ни номера решения отметки.
  const clientContext = await browser.newContext({ storageState: CLIENT_STATE });
  const client = await clientContext.newPage();
  await client.goto(`/ru/tickets/SUP-${number}`);
  await expect(client.getByRole('main')).toContainText(`Как распечатать накладную ${stamp}`);
  await expect(client.getByTestId('knowledge-mark')).toHaveCount(0);
  expect(await client.content()).not.toContain('Ответ уже был в знаниях');
  await clientContext.close();

  await block.getByRole('button', { name: 'Снять отметку' }).click();
  await expect(block).toContainText('Не отмечено');
  expect((await dbRows<{ id: string | null }>(`select knowledge_article_id as id from hdt_tickets where number = $1`, [number]))[0]?.id).toBeNull();
  await context.close();
});
