import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { storageStateOf } from './helpers/staff';
import { applyStatusNow, expectAboveComposer, NOTICE_TIMEOUT, openSettledTicket, ticketAction, waitTicketJobs } from './helpers/ticket-page';
import { chooseImpact } from './helpers/tickets';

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
  await chooseImpact(page);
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
  // Страница открывается после фонового разбора нового обращения: иначе он перечитывал её между шагами.
  await openSettledTicket(page, number);
  const block = main(page).getByTestId('knowledge-mark');
  await expect(block).toContainText('Ответ уже был в знаниях');
  await expect(block).toContainText('Не отмечено');

  await block.getByLabel('Номер решения или ссылка на него').fill(String(late));
  await block.getByRole('button', { name: 'Отметить' }).click();
  await expect(block.getByRole('alert')).toHaveText('Нет такого решения для клиентов, опубликованного до создания обращения.');

  await block.getByLabel('Номер решения или ссылка на него').fill(String(ready));
  await block.getByRole('button', { name: 'Отметить' }).click();
  await expect(block.locator(`[data-knowledge-marked="${ready}"]`)).toContainText(`Решение ${ready}. Отметка:`);
  // Форма сменилась: фокус на блоке, а не в начале страницы (проверка W9, F8).
  await expect(block).toBeFocused();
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
  await expect(block).toBeFocused();
  expect((await dbRows<{ id: string | null }>(`select knowledge_article_id as id from hdt_tickets where number = $1`, [number]))[0]?.id).toBeNull();
  await context.close();
});

// Напоминание об отметке при решении вопроса (решение 0184, выбор владельца 28.11.2026): решение не блокируется,
// "Отметить решение" ведёт к форме отметки, "Не было в знаниях" только закрывает напоминание и ничего не пишет.
// Напоминания нет, если отметка уже стоит, если обращение не вопрос и если помощник ответил решением.
test.describe('напоминание при решении', () => {
  const reminder = (page: Page) => main(page).getByTestId('knowledge-reminder');

  async function openTicket(browser: Browser, type: 'question' | 'bug', stamp: string) {
    const number = await clientTicket(browser, `Напоминание ${type} ${stamp}`);
    // Тип и статус ставятся после фонового разбора нового обращения: разбор мог записать свой тип поверх.
    await waitTicketJobs(number);
    await dbRows(`update hdt_tickets set type = $2, status = 'in_progress' where number = $1`, [number, type]);
    const context = await browser.newContext({ storageState: storageStateOf('l1') });
    const page = await context.newPage();
    await openSettledTicket(page, number);
    return { number, context, page };
  }

  async function resolve(page: Page, number: number): Promise<void> {
    // Форма итога в шапке (решение 0300): в кнопке "Решено", если обращение у сотрудника, иначе в меню "Статус".
    const menu = main(page).locator('details[data-menu]').filter({ has: page.locator('#ctl-resolution') });
    await menu.locator(':scope > summary').click();
    await menu.getByLabel('Итог', { exact: true }).selectOption('solved');
    await ticketAction(page, number, async () => {
      await menu.getByRole('button', { name: 'Отметить решённым' }).click();
      await applyStatusNow(page);
    });
    await expect(main(page).getByText('Статус изменён', { exact: false }).first()).toBeVisible({ timeout: NOTICE_TIMEOUT });
  }

  test('question resolved without a mark shows the reminder; marking from it sets the mark', async ({ browser }) => {
    const stamp = Date.now().toString(36);
    const ready = await solution(`Напоминание готовое ${stamp}`, `now() - interval '1 day'`);
    const { number, context, page } = await openTicket(browser, 'question', stamp);
    await expect(reminder(page)).toHaveCount(0);
    await resolve(page, number);
    expect((await dbRows<{ status: string }>(`select status from hdt_tickets where number = $1`, [number]))[0]?.status).toBe('resolved');
    // Напоминание под сообщением о смене статуса, в видимой части окна; фокус на сообщении, текст в живой области
    // (проверка W9, F3).
    await expect(reminder(page)).toBeInViewport();
    await expect(main(page).locator('[data-focus-notice]')).toBeFocused();
    await expect(main(page).locator('[data-focus-notice]')).toContainText('Статус изменён');
    await expect(reminder(page).locator('xpath=..')).toHaveAttribute('role', 'status');
    await reminder(page).getByRole('button', { name: 'Отметить решение' }).click();
    const field = main(page).getByTestId('knowledge-mark').getByLabel('Номер решения или ссылка на него');
    await expect(field).toBeFocused();
    await page.keyboard.type(String(ready));
    await page.keyboard.press('Enter');
    await expect(main(page).locator(`[data-knowledge-marked="${ready}"]`)).toBeVisible();
    await expect(reminder(page)).toHaveCount(0);
    const axe = await new AxeBuilder({ page }).include('[data-testid="knowledge-mark"]').analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
    await context.close();
  });

  test('"Not in knowledge" only closes the reminder and writes nothing', async ({ browser }) => {
    const stamp = Date.now().toString(36);
    const { number, context, page } = await openTicket(browser, 'question', stamp);
    // Телефон: правая колонка уходит далеко вниз, напоминание всё равно в окне.
    await page.setViewportSize({ width: 360, height: 740 });
    await resolve(page, number);
    await expectAboveComposer(page, reminder(page));
    await reminder(page).getByRole('button', { name: 'Не было в знаниях' }).click();
    await expect(reminder(page)).toHaveCount(0);
    await expect(main(page).locator('[data-focus-notice]')).toBeFocused();
    const [row] = await dbRows<{ id: string | null }>(`select knowledge_article_id as id from hdt_tickets where number = $1`, [number]);
    expect(row?.id).toBeNull();
    expect(await dbRows(`select 1 from hdc_audit_log where action like 'ticket.knowledge_%' and diff ->> 'number' = $1`, [String(number)])).toEqual([]);
    await context.close();
  });

  test('no reminder when the mark is already set, for a bug, or when the assistant answered with a solution', async ({ browser }) => {
    // Общий предел 30 с мал для полного прогона под нагрузкой (25.12.2026): один в поток сценарий проходит. Проверки прежние.
    test.setTimeout(90_000);
    const stamp = Date.now().toString(36);
    const ready = await solution(`Напоминание отмечено ${stamp}`, `now() - interval '1 day'`);
    const marked = await openTicket(browser, 'question', `${stamp}-m`);
    const field = main(marked.page).getByTestId('knowledge-mark').getByLabel('Номер решения или ссылка на него');
    await field.fill(String(ready));
    await main(marked.page).getByTestId('knowledge-mark').getByRole('button', { name: 'Отметить' }).click();
    await expect(main(marked.page).locator(`[data-knowledge-marked="${ready}"]`)).toBeVisible();
    await resolve(marked.page, marked.number);
    await expect(reminder(marked.page)).toHaveCount(0);
    await marked.context.close();

    const bug = await openTicket(browser, 'bug', stamp);
    await resolve(bug.page, bug.number);
    await expect(reminder(bug.page)).toHaveCount(0);
    await bug.context.close();

    const ai = await openTicket(browser, 'question', `${stamp}-a`);
    const [article] = await dbRows<{ article_id: string }>(`select article_id from hdk_articles where number = $1`, [ready]);
    await dbRows(`update hdt_tickets set solution_id = $2 where number = $1`, [ai.number, article!.article_id]);
    await ai.page.reload();
    await resolve(ai.page, ai.number);
    await expect(reminder(ai.page)).toHaveCount(0);
    await ai.context.close();
  });
});
