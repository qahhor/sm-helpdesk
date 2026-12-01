import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { fillSummary } from './helpers/kb';
import { storageStateOf } from './helpers/staff';

// Статьи в обращении (веха K4, поток Г, задача 12; KB-23): рекомендованные статьи по обращению с видом статьи,
// вставка ссылки в ответ, пометка "статью нужно исправить" с комментарием, создание статьи из обращения по шаблону.
// Вторая линия ведёт обращение и пишет статьи; рабочее место проверяется на ноутбуке.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'рабочее место проверяется на ноутбуке');
});
test.use({ storageState: storageStateOf('l2') });

const MODULE_CODE = 'e2e-kb-ticket-articles';
const tag = () =>
  Array.from({ length: 7 }, () => 'бвгджзклмнпрстфхцчшщ'[Math.floor(Math.random() * 20)])
    .join('')
    .replace(/^./, (c) => c.toUpperCase());

/** Статья для клиентов, опубликованная второй линией через редактор, с векторами индекса. */
async function publishArticle(browser: Browser, title: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса (статьи)", "uz": "Kassa (maqolalar)", "en": "Cash desk (articles)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const context = await browser.newContext({ storageState: storageStateOf('l2') });
  const page = await context.newPage();
  await page.goto('/ru/agent/solutions/new');
  await page.getByLabel('Заголовок').fill(title);
  await page.getByLabel('Модуль').selectOption({ label: 'Касса (статьи)' });
  await page.getByRole('button', { name: 'Создать' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(page.url())?.[1]);
  await page.locator('.doc-editor > p').first().click();
  await page.keyboard.type('Кнопка закрытия смены пропала из окна кассы.');
  await page.locator('.doc-editor .node-step p').first().click();
  await page.keyboard.type('Откройте меню Касса и нажмите Закрыть смену');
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

/** Обращение клиента ACME Trade в работе с темой, как у статьи. */
async function ticketWithTitle(title: string): Promise<number> {
  const [client] = await dbRows<{ user_id: string; org_id: string }>(
    `select m.user_id, m.org_id from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' and m.state = 'active' limit 1`,
  );
  if (!client) throw new Error('нет клиента ACME Trade');
  const [ticket] = await dbRows<{ number: string }>(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, module_id)
     values ($1, $2, 'bug', 'minor', 'p3', 'org', $3, 'Не могу закрыть смену в кассе', 'ru', 'portal', 'in_progress', (select module_id from hdr_product_modules where code = $4)) returning number`,
    [client.org_id, client.user_id, title, MODULE_CODE],
  );
  return Number(ticket!.number);
}

test('статьи в обращении: рекомендованная статья с видом, вставка ссылки, "статью нужно исправить", статья из обращения по шаблону', async ({ page, browser }) => {
  test.setTimeout(150_000);
  const word = tag();
  const title = `Касса ${word} не закрывает смену`;
  const number = await publishArticle(browser, title);
  const ticket = await ticketWithTitle(title);

  await page.goto(`/ru/agent/tickets/SUP-${ticket}`);
  const related = page.getByTestId('related-solutions');
  const item = related.locator(`[data-related="${number}"]`);
  await expect(item.getByRole('link', { name: title })).toBeVisible();
  await expect(item).toContainText('Решение проблемы');

  // Ссылка на статью для клиентов уходит в поле ответа.
  await item.getByRole('button', { name: 'Вставить ссылку в ответ' }).click();
  await expect(page.getByLabel('Текст ответа')).toHaveValue(new RegExp(`/ru/help/a/${number}-`));

  // "Статью нужно исправить": комментарий заметкой для сотрудников, задача владельцу.
  await item.getByText('Статью нужно исправить').click();
  await item.getByLabel('Что исправить').fill(`Кнопка теперь в меню Касса ${word}`);
  expect((await new AxeBuilder({ page }).include('[data-testid="related-solutions"]').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
  await item.getByRole('button', { name: 'Отметить статью' }).click();
  await expect(item.getByText('Статья отмечена. Владелец получит задачу проверить её.')).toBeVisible();
  const [article] = await dbRows<{ reason: string | null; notes: number }>(
    `select a.needs_review_reason as reason, (select count(*)::int from hdk_staff_notes n where n.article_id = a.article_id and n.body like $2) as notes from hdk_articles a where a.number = $1`,
    [number, `%SUP-${ticket}%${word}%`],
  );
  expect(article).toEqual({ reason: 'feedback', notes: 1 });

  // Статья из обращения по шаблону: решённое обращение, кнопка "Создать решение" ведёт в редактор нового черновика.
  await dbRows(`update hdt_tickets set status = 'resolved', resolved_on = now(), resolution_type = 'solved' where number = $1`, [ticket]);
  await page.goto(`/ru/agent/tickets/SUP-${ticket}`);
  await page.getByTestId('ticket-solution').getByRole('button', { name: 'Создать решение' }).click();
  await expect(page).toHaveURL(/\/ru\/agent\/solutions\/\d+/);
  expect(Number(/solutions\/(\d+)/.exec(page.url())?.[1])).not.toBe(number);
});
