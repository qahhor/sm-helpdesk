import { type Browser, expect, type Page, test } from '@playwright/test';
import { CLIENT_STATE, signInAsCustom, uniqueSub, withOwnAddress } from './helpers/client';
import { dbRows } from './helpers/db';
import { kbArticle, kbComment, kbSection } from './helpers/kb-reader';
import { staffAccount, storageStateOf } from './helpers/staff';

// Комментарии клиентов к статьям: очередь модерации сотрудника (веха K3, задача В2; KB-04, KB-60, K-T9; решение
// 0232). Первый сценарий кладёт комментарии в базу напрямую: очередь видит только сотрудник с уровнем 3 в пространстве
// статьи, текст комментария остаётся текстом, решение пишет журнал. Два последних (поток Б, решение 0231) идут через
// страницы статьи: клиент пишет в кабинете, другой клиент видит комментарий после модерации; на открытой странице
// комментариев и формы нет.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'сценарий рабочего места на ноутбуке');
});

/** Метки комментариев этого прогона: ждущие комментарии с ними убираются после теста (находка U-M13). */
const marks: string[] = [];
const tag = () => {
  const mark = Math.random().toString(36).slice(2, 8);
  marks.push(mark);
  return mark;
};

// База браузерных тестов не очищается: прерванный тест оставил бы ждущие комментарии, а очередь модерации показывает
// 100 самых старых. Свои ждущие комментарии тест убирает при любом исходе.
test.afterEach(async () => {
  if (marks.length === 0) return;
  await dbRows(`delete from hdk_comments where status = 'pending' and body like any($1::text[])`, [marks.splice(0).map((mark) => `%${mark}%`)]);
});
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
  await expect(main(l1).getByRole('heading', { level: 1, name: 'Отзывы клиентов' })).toBeVisible();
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
  // Отклонение спрашивает (план HDK3, Ж3): отмена возвращает фокус на кнопку, причина остаётся, комментарий ждёт.
  await second.getByRole('button', { name: 'Отклонить' }).click();
  await expect(second.getByText('Отклонить комментарий?')).toBeFocused();
  await second.getByRole('button', { name: 'Отмена' }).click();
  await expect(second.getByRole('button', { name: 'Отклонить' })).toBeFocused();
  await expect(second.getByLabel('Причина отклонения')).toHaveValue('Реклама');
  expect((await state(spam)).status).toBe('pending');
  await second.getByRole('button', { name: 'Отклонить' }).click();
  await second.getByRole('button', { name: 'Да, отклонить' }).click();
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

test('client writes, sees pending, moderator publishes, another client sees it', async ({ browser }) => {
  const mark = tag();
  const section = await kbSection('clients', { ru: `Комментарии ${mark}` });
  const a = await kbArticle({ title: `Остаток в отчёте ${mark}`, section, space: 'clients' });
  const text = `Помог пересчёт остатка ${mark}`;

  // Автор: клиент ACME Trade в кабинете.
  const author = await (await browser.newContext({ storageState: CLIENT_STATE })).newPage();
  await author.goto(`/ru/help/a/${a.ref}`);
  const block = author.getByTestId('article-comments');
  await expect(block.getByRole('heading', { level: 2, name: 'Комментарии' })).toBeVisible();
  await expect(block).toContainText('Комментариев пока нет.');
  await block.getByLabel('Ваш комментарий').fill(text);
  await block.getByRole('button', { name: 'Отправить комментарий' }).click();
  await expect(block.getByText('Комментарий отправлен. Он появится после проверки.')).toBeVisible();
  const pending = block.locator('li[data-status="pending"]').filter({ hasText: text });
  await expect(pending).toContainText('Ждёт проверки');
  await expect(pending).toContainText('Вы');
  const commentId = (await pending.getAttribute('data-comment'))!;
  await author.reload();
  await expect(author.getByTestId('article-comments').locator(`li[data-comment="${commentId}"]`)).toHaveAttribute('data-status', 'pending');

  // Клиент другой организации до модерации комментария не видит.
  const other = await (await browser.newContext()).newPage();
  const sub = uniqueSub();
  await signInAsCustom(other, { sub, name: 'Читатель справки', company_id: `8${sub.slice(-6)}`, company_name: `Другая организация ${sub.slice(-4)}` });
  await other.goto(`/ru/help/a/${a.ref}`);
  await expect(other.getByRole('heading', { level: 1, name: a.title })).toBeVisible();
  await expect(other.getByTestId('article-comments')).not.toContainText(text);

  // Модератор публикует из очереди.
  const admin = await staffPage(browser, 'admin');
  await admin.goto('/ru/agent/kb/comments');
  await main(admin).locator(`[data-comment="${commentId}"]`).getByRole('button', { name: 'Опубликовать' }).click();
  await expect(main(admin).getByText('Комментарий опубликован.')).toBeVisible();
  await admin.context().close();

  // Другой клиент видит комментарий с именем автора, без организации и без признака "ждёт проверки".
  const name = (await dbRows<{ name: string }>(`select author_name as name from hdk_comments where comment_id = $1`, [commentId]))[0]!.name;
  await other.reload();
  const shown = other.getByTestId('article-comments').locator(`li[data-comment="${commentId}"]`);
  await expect(shown).toHaveAttribute('data-status', 'published');
  await expect(shown).toContainText(text);
  await expect(shown).toContainText(name);
  await expect(shown).not.toContainText('Вы');
  await expect(shown).not.toContainText('Ждёт проверки');
  await expect(other.getByTestId('article-comments')).not.toContainText('ACME Trade');
  // У автора тот же комментарий теперь без пометки.
  await author.reload();
  await expect(author.getByTestId('article-comments').locator(`li[data-comment="${commentId}"]`)).toHaveAttribute('data-status', 'published');
  await Promise.all([author.context().close(), other.context().close()]);
});

test('public page has no comments and no form', async ({ browser }) => {
  const mark = tag();
  const section = await kbSection('help', { ru: `Открытые комментарии ${mark}` });
  const a = await kbArticle({ title: `Открытая статья с отзывами ${mark}`, section });
  const text = `Опубликованный комментарий ${mark}`;
  await kbComment(a, text);

  // Даже вошедший клиент на открытой странице видит только оценку: комментарии есть только в кабинете (KB-60).
  const page = await (await browser.newContext({ storageState: CLIENT_STATE })).newPage();
  await withOwnAddress(page);
  const html = await (await page.request.get(`/ru/kb/a/${a.ref}`)).text();
  expect(html).not.toContain(text);
  expect(html).not.toContain('Ваш комментарий');
  await page.goto(`/ru/kb/a/${a.ref}`);
  await expect(page.getByRole('heading', { level: 1, name: a.title })).toBeVisible();
  await expect(page.getByTestId('article-comments')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Комментарии' })).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveCount(0);
  await expect(page.getByText(text)).toHaveCount(0);

  // Оценка на открытой странице идёт от посетителя, без сессии и свободного текста.
  const feedback = page.getByTestId('article-feedback');
  await expect(feedback.getByText('Статья помогла?')).toBeVisible();
  await feedback.getByRole('button', { name: 'Нет' }).click();
  await expect(feedback.locator('textarea')).toHaveCount(0);
  await feedback.getByLabel('Устарела').check();
  await feedback.getByRole('button', { name: 'Отправить' }).click();
  await expect(page.getByTestId('article-feedback-done')).toContainText('Спасибо. Мы проверим статью.');
  const votes = await dbRows<{ uid: string | null; visitor: boolean; reason: string; locale: string }>(
    `select user_id as uid, visitor_hash is not null as visitor, reason, locale from hdk_feedback where article_id = $1`,
    [a.articleId],
  );
  expect(votes).toEqual([{ uid: null, visitor: true, reason: 'outdated', locale: 'ru' }]);

  // В кабинете та же статья показывает комментарий и форму.
  await page.goto(`/ru/help/a/${a.ref}`);
  await expect(page.getByTestId('article-comments')).toContainText(text);
  await expect(page.getByTestId('article-comments').getByLabel('Ваш комментарий')).toBeVisible();
  await page.context().close();
});
