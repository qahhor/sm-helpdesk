import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE } from './helpers/client';
import { dbRows } from './helpers/db';
import { fillSummary, queueJob } from './helpers/kb';
import { staffAccount, storageStateOf } from './helpers/staff';
import { openStaffSection } from './helpers/staff-nav';

// Сценарий SK7 "Проверка актуальности" (ТЗ 18.6, строки 4303-4307; KB-21, KB-09; веха K2, задачи 5 и 9; решение 0213;
// волна W15, B2.1). Шаг 1: у статьи истёк срок "проверена до". Шаг 2: владелец получает задачу, в списке статья
// отмечена "Требует проверки", читатели продолжают её видеть. Шаг 3: владелец подтверждает актуальность одним нажатием.
// Шаг 4: задача, не закрытая 14 дней, уходит управляющему пространства.
//
// Срок и возраст пометки сдвигаются в базе (ждать 180 и 14 суток тест не может), пометку и передачу ставит настоящая
// задача kb.freshness фонового процесса. Релиз модуля как причина пометки (шаг 1, вторая половина) это веха K6.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

const MODULE_CODE = 'e2e-kb-sk7';
const tag = () => Math.random().toString(36).slice(2, 8);
const main = (page: Page) => page.getByRole('main');

type Freshness = { reason: string | null; until: string | null; escalated: boolean; owner: string | null };
const freshness = async (number: number) =>
  (
    await dbRows<Freshness>(
      `select needs_review_reason as reason, verified_until::text as until, review_escalated_on is not null as escalated, owner_id as owner from hdk_articles where number = $1`,
      [number],
    )
  )[0]!;
const userId = async (key: 'l1' | 'l2' | 'admin') => (await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount(key).email]))[0]!.id;

async function staffPage(browser: Browser, key: 'l1' | 'l2' | 'admin'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

/** Статья "Для клиентов": пишет первая линия (она владелец), публикует вторая. Возвращает номер. */
async function publishedArticle(browser: Browser, title: string): Promise<number> {
  await dbRows(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад (SK7)", "uz": "Ombor (SK7)", "en": "Warehouse (SK7)"}') on conflict (code) do nothing`, [MODULE_CODE]);
  const author = await staffPage(browser, 'l1');
  await author.goto('/ru/agent/solutions/new');
  await author.getByLabel('Заголовок').fill(title);
  await author.getByLabel('Модуль').selectOption({ label: 'Склад (SK7)' });
  await author.getByRole('button', { name: 'Создать' }).click();
  await expect(author).toHaveURL(/\/ru\/agent\/solutions\/\d+$/);
  const number = Number(/solutions\/(\d+)/.exec(author.url())?.[1]);
  const editor = author.locator('.doc-editor');
  await editor.locator(':scope > p').first().click();
  await author.keyboard.type('Остаток не сходится после инвентаризации');
  await editor.locator('.node-step p').first().click();
  await author.keyboard.type('Откройте раздел Склад и проведите инвентаризацию заново');
  await expect(author.getByTestId('save-status')).toHaveText(/Сохранено в/, { timeout: 15_000 });
  await fillSummary(author, number);
  await author.context().close();
  // Черновик держит блокировка автора (KB-45): публикующий открывает его после снятия.
  await dbRows(`delete from hdk_draft_locks where article_id = (select article_id from hdk_articles where number = $1)`, [number]);
  const publisher = await staffPage(browser, 'l2');
  await publisher.goto(`/ru/agent/solutions/${number}`);
  await expect(publisher.getByTestId('save-status')).toBeVisible();
  await publisher.getByTestId('solution-review').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(publisher.getByText('Решение опубликовано.')).toBeVisible({ timeout: 15_000 });
  await publisher.context().close();
  return number;
}

/** Задача kb.freshness фонового процесса: ставится в очередь, пока статья не придёт в ожидаемое состояние. */
async function sweepUntil(number: number, done: (row: Freshness) => boolean): Promise<void> {
  await expect
    .poll(
      async () => {
        const row = await freshness(number);
        if (!done(row)) await queueJob('kb.freshness');
        return done(row);
      },
      { timeout: 60_000, intervals: [1000, 2000, 3000] },
    )
    .toBe(true);
}

/** Снять пометку статьи теста, если тест оборвался до подтверждения: задача не остаётся в "Моих задачах" следующих прогонов. */
const closeTask = (number: number) =>
  dbRows(`update hdk_articles set needs_review_reason = null, needs_review_since = null, review_escalated_on = null where number = $1 and needs_review_reason is not null`, [number]);

test('SK7: expired article is in the owner\'s tasks and marked in the list, readers still see it, owner confirms', async ({ browser }) => {
  test.setTimeout(180_000);
  const title = `Остаток после инвентаризации ${tag()}`;
  const number = await publishedArticle(browser, title);
  try {
    // Публикация поставила срок: сегодня по Ташкенту плюс срок пространства (180 суток), владелец автор черновика.
    const fresh = await freshness(number);
    expect(fresh).toMatchObject({ reason: null, escalated: false, owner: await userId('l1') });
    const [day] = await dbRows<{ d: string }>(`select ((now() at time zone 'Asia/Tashkent')::date + 180)::text as d`);
    expect(fresh.until).toBe(day!.d);

    // Шаг 1: срок истёк. Пометку ставит ежедневная задача.
    await dbRows(`update hdk_articles set verified_until = current_date - 1 where number = $1`, [number]);
    await sweepUntil(number, (row) => row.reason === 'expired');

    // Шаг 2: владелец получил уведомление и задачу; в списке статья отмечена.
    const owner = await staffPage(browser, 'l1');
    await owner.goto('/ru/agent/notifications');
    await expect(owner.getByRole('link', { name: `Статья ${number}: подтвердите, что она актуальна` }).first()).toBeVisible();
    await owner.goto('/ru/agent');
    await openStaffSection(owner, 'Знания', 'Мои задачи');
    await expect(owner).toHaveURL(/\/ru\/agent\/kb\/tasks$/);
    const group = owner.locator('section[data-group="verification"]');
    const task = group.locator(`[data-task="${number}"]`);
    await expect(task).toContainText(title);
    await expect(task).toContainText('Срок проверки актуальности истёк');
    await expect(task).not.toContainText('Передана управляющим');
    await owner.goto(`/ru/agent/kb?verify=1&q=${encodeURIComponent(title)}`);
    const row = owner.getByTestId('kb-list').locator(`[data-article="${number}"]`);
    await expect(row.locator('[data-column="state"]')).toContainText('Требует проверки');
    await expect(row.locator('[data-column="verified-until"]')).toHaveText('просрочено');

    // Читатели продолжают видеть статью, пометки на странице клиента нет.
    const client = await browser.newContext({ storageState: CLIENT_STATE });
    const clientPage = await client.newPage();
    await clientPage.goto(`/ru/help/a/${number}`);
    await expect(clientPage.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(clientPage.getByTestId('solution-page')).toContainText('Откройте раздел Склад и проведите инвентаризацию заново');
    await expect(clientPage.getByRole('main')).not.toContainText('Требует проверки');
    await client.close();

    // Шаг 3: владелец подтверждает одним нажатием. Срок продлён, пометка снята, задача закрыта.
    await owner.goto('/ru/agent/kb/tasks');
    const filters = owner.getByTestId('kb-tasks');
    await filters.locator('#task-q').fill('#' + number);
    await filters.getByRole('button', { name: /^Просрочено/ }).click();
    await expect(owner).toHaveURL(/due=overdue/);
    await expect(task).toHaveAttribute('data-priority', 'urgent');
    await task.getByRole('button', { name: 'Проверено' }).click();
    await expect(main(owner).getByText('Актуальность подтверждена, срок продлён.')).toBeVisible();
    await expect(task).toHaveCount(0);
    await expect(filters.locator('#task-q')).toHaveValue('#' + number);
    await expect(filters.getByRole('button', { name: /^Просрочено/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await freshness(number)).toMatchObject({ reason: null, until: day!.d, escalated: false });
    const audit = await dbRows(`select 1 from hdc_audit_log where action = 'kb.verified' and (diff->>'number')::bigint = $1`, [number]);
    expect(audit).toHaveLength(1);
    await owner.goto(`/ru/agent/kb?q=${encodeURIComponent(title)}`);
    await expect(owner.getByTestId('kb-list').locator(`[data-article="${number}"] [data-column="state"]`)).not.toContainText('Требует проверки');
    await owner.context().close();
  } finally {
    await closeTask(number);
  }
});

test('SK7: unclosed task reaches the space manager after 14 days', async ({ browser }) => {
  test.setTimeout(180_000);
  const title = `Остаток без владельца задачи ${tag()}`;
  const number = await publishedArticle(browser, title);
  try {
    await dbRows(`update hdk_articles set verified_until = current_date - 1 where number = $1`, [number]);
    await sweepUntil(number, (row) => row.reason === 'expired');

    // До 14 суток задача у владельца, у управляющего её нет.
    const manager = await staffPage(browser, 'admin');
    await manager.goto('/ru/agent/kb/tasks');
    await expect(manager.getByRole('heading', { level: 1 })).toHaveText('Мои задачи');
    const task = manager.locator('section[data-group="verification"]').locator(`[data-task="${number}"]`);
    await expect(task).toHaveCount(0);

    // Шаг 4: владелец не закрыл задачу 14 суток, ежедневная задача передаёт её управляющим один раз.
    await dbRows(`update hdk_articles set needs_review_since = now() - interval '15 days' where number = $1`, [number]);
    await sweepUntil(number, (row) => row.escalated);
    await manager.goto('/ru/agent/notifications');
    await expect(manager.getByRole('link', { name: `Статья ${number} больше 14 дней ждёт проверки актуальности` }).first()).toBeVisible();
    await manager.goto('/ru/agent/kb/tasks');
    await expect(task).toContainText(title);
    await expect(task).toContainText('Передана управляющим');
    // У владельца задача остаётся: закрыть её может и он.
    const owner = await staffPage(browser, 'l1');
    await owner.goto('/ru/agent/kb/tasks');
    await expect(owner.locator('section[data-group="verification"]').locator(`[data-task="${number}"]`)).toContainText('Передана управляющим');
    await owner.context().close();

    // Управляющий закрывает задачу тем же действием.
    await task.getByRole('button', { name: 'Проверено' }).click();
    await expect(main(manager).getByText('Актуальность подтверждена, срок продлён.')).toBeVisible();
    await expect(task).toHaveCount(0);
    expect(await freshness(number)).toMatchObject({ reason: null, escalated: false });
    await manager.context().close();
  } finally {
    await closeTask(number);
  }
});
