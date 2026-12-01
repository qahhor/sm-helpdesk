import { type Browser, expect, type Page, test } from '@playwright/test';
import { dbRows } from './helpers/db';
import { staffAccount, storageStateOf } from './helpers/staff';

// Комментарии клиентов к статьям: очередь модерации сотрудника (веха K3, задача В2; KB-04, KB-60, K-T9; решение
// 0232). Комментарии клиента кладутся в базу напрямую: блок комментариев на странице статьи кабинета ставит поток Б
// вехи, и сценарии "клиент пишет и видит свой комментарий" и "на открытой странице нет комментариев и формы"
// добавляются сюда после этого. Здесь: очередь видит только сотрудник с уровнем 3 в пространстве статьи, текст
// комментария остаётся текстом, решение пишет журнал.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

const tag = () => Math.random().toString(36).slice(2, 8);
const main = (page: Page) => page.getByRole('main');

async function staffPage(browser: Browser, key: 'l1' | 'admin'): Promise<Page> {
  const context = await browser.newContext({ storageState: storageStateOf(key) });
  return context.newPage();
}

/** Опубликованная статья "Для клиентов" строками базы, как в наборе изоляции. */
async function article(title: string): Promise<{ articleId: string; number: number }> {
  const [a] = await dbRows<{ article_id: string; number: string }>(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id, number`);
  const doc = JSON.stringify({ version: 1, blocks: [] });
  const [v] = await dbRows<{ version_id: string }>(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, $2, $3, 'published') returning version_id`, [a!.article_id, title, doc]);
  await dbRows(`insert into hdk_article_translations (article_id, locale, published_version_id, slug) values ($1, 'ru', $2, 'kommentarii')`, [a!.article_id, v!.version_id]);
  await dbRows(
    `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale) values ($1, $2, 'ru', $3, 'clients', $4, $5, '', 'kommentarii', 'ru')`,
    [a!.article_id, a!.number, v!.version_id, title, doc],
  );
  return { articleId: a!.article_id, number: Number(a!.number) };
}

/** Ждущий комментарий клиента организации ACME Trade. */
async function comment(articleId: string, number: number, body: string): Promise<string> {
  const [row] = await dbRows<{ comment_id: string }>(
    `insert into hdk_comments (org_id, article_id, author_id, article_number, locale, author_name, body)
     select m.org_id, $1, m.user_id, $2, 'ru', 'Алишер Каримов', $3
       from hdu_memberships m join hdu_organizations o on o.org_id = m.org_id where o.name = 'ACME Trade' limit 1
     returning comment_id`,
    [articleId, number, body],
  );
  return row!.comment_id;
}

const state = async (commentId: string) =>
  (await dbRows<{ status: string; reason: string | null; by: string | null }>(`select status, reject_reason as reason, moderated_by as by from hdk_comments where comment_id = $1`, [commentId]))[0]!;

test('moderator publishes and declines client comments, the text stays plain text', async ({ browser }) => {
  const mark = tag();
  const title = `Остаток не сходится ${mark}`;
  const a = await article(title);
  const risky = await comment(a.articleId, a.number, `<script>window.__pwned_${mark} = 1</script> <b>жирный</b> javascript:alert(1) см. https://docs.example.com/${mark}?a=1 и http://plain.example/${mark}`);
  const spam = await comment(a.articleId, a.number, `Купите у нас ${mark}`);
  const adminId = (await dbRows<{ id: string }>(`select id from auth."user" where email = $1`, [staffAccount('admin').email]))[0]!.id;

  // Автор первой линии (уровень 2 в пространстве "Для клиентов") очереди не видит.
  const l1 = await staffPage(browser, 'l1');
  await l1.goto('/ru/agent/kb/comments');
  await expect(main(l1).getByRole('heading', { level: 1, name: 'Комментарии клиентов' })).toBeVisible();
  await expect(main(l1).locator(`[data-comment="${risky}"]`)).toHaveCount(0);
  await l1.context().close();

  // Администратор приходит из "Моих задач".
  const admin = await staffPage(browser, 'admin');
  await admin.goto('/ru/agent/kb/tasks');
  await main(admin).getByRole('link', { name: 'Открыть очередь комментариев' }).click();
  await expect(admin).toHaveURL(/\/ru\/agent\/kb\/comments$/);
  const first = main(admin).locator(`[data-comment="${risky}"]`);
  await expect(first).toContainText(title);
  await expect(first).toContainText('Автор: Алишер Каримов');
  // Разметка и скрипт показаны текстом и не выполнены; ссылкой стал только адрес https, с rel из K-T9.
  await expect(first).toContainText(`<script>window.__pwned_${mark} = 1</script> <b>жирный</b> javascript:alert(1)`);
  expect(await admin.evaluate((key) => (window as unknown as Record<string, unknown>)[key], `__pwned_${mark}`)).toBeUndefined();
  const links = first.locator('p a');
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute('href', `https://docs.example.com/${mark}?a=1`);
  await expect(links).toHaveAttribute('rel', 'nofollow ugc noopener noreferrer');
  await expect(first).toContainText(`http://plain.example/${mark}`);

  await first.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(main(admin).getByText('Комментарий опубликован.')).toBeVisible();
  expect(await state(risky)).toEqual({ status: 'published', reason: null, by: adminId });
  await expect(main(admin).locator(`[data-comment="${risky}"]`)).toHaveCount(0);

  const second = main(admin).locator(`[data-comment="${spam}"]`);
  await second.getByLabel('Причина отклонения').fill('Реклама');
  await second.getByRole('button', { name: 'Отклонить' }).click();
  await expect(main(admin).getByText('Комментарий отклонён.')).toBeVisible();
  expect(await state(spam)).toEqual({ status: 'rejected', reason: 'Реклама', by: adminId });

  // Журнал: оба решения, с номером статьи и без текста комментария.
  const log = await dbRows<{ action: string; diff: Record<string, unknown> }>(`select action, diff from hdc_audit_log where action like 'kb.comment_%' and diff ->> 'comment' = any($1::text[]) order by created_on`, [[risky, spam]]);
  expect(log).toEqual([
    { action: 'kb.comment_published', diff: { number: a.number, comment: risky } },
    { action: 'kb.comment_rejected', diff: { number: a.number, comment: spam } },
  ]);
  // Клиент видит опубликованный комментарий через представление, без организации и автора; отклонённого там нет.
  const shown = await dbRows<Record<string, unknown>>(`select * from hdk_comments_shown where article_number = $1`, [a.number]);
  expect(shown.map((row) => row.comment_id)).toEqual([risky]);
  expect(Object.keys(shown[0]!).sort()).toEqual(['article_number', 'author_name', 'body', 'comment_id', 'created_on', 'is_mine', 'locale']);
  await admin.context().close();
});
