import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { addComment, anonymizeCommentAuthor, articleComments, listPendingComments, moderateComment } from '@/modules/hdk/api/comments';
import { moderateCommentTx } from '@/modules/hdk/core/comments';
import { anonymizeAccount } from '@/modules/hdu/api/accounts';
import { clientCtx, staffCtx } from './helpers/auth';
import { seedAgentToken } from './helpers/agent';
import { asActor, pools } from './helpers/db';
import { audit, draft, type Draft, type Member, member, publish } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Веха K3, задача В2 (KB-04 "Комментарии: клиентские с модерацией"; KB-60 "доступны только вошедшим клиентам и
// показываются в кабинете... проходят модерацию до показа, автор показан без названия организации"; ТЗ 18.8
// kb_comments "К: опубликованные и свои. П: нет. Модерация: уровень 3"; K-T9; K-I12 "Клиент читает чужой комментарий на
// модерации: ноль строк"; решение 10 плана K3, решение 0232).

const VISITOR = { type: 'public' } as const;

let f: Fixture;
let moduleId: string;
let author: Member;
let publisher: Member;
let moderator: Member;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse-cm', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`delete from hdc_rate_limits`);
  author = await member('agent_l1');
  publisher = await member('agent_l2');
  // Уровень 3 (рецензент) личной записью: ролей с уровнем 3 по умолчанию нет.
  moderator = await member('care', 3);
});
afterEach(() => setJobQueueForTests(null));

async function article(audience: 'clients' | 'public' | 'internal', title = 'Остаток не списывается'): Promise<Draft> {
  const d = await draft(author, moduleId, audience === 'internal' ? 'internal' : 'clients', title);
  await publish(publisher, d, d.versionId);
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [d.articleId]);
  return d;
}

const table = (articleId: string) =>
  pools.root
    .query(`select comment_id, org_id, author_id, author_name, body, status, moderated_by, moderated_on is not null as moderated, reject_reason, locale, article_number::int as number from hdk_comments where article_id = $1 order by created_on`, [articleId])
    .then((r) => r.rows);
const notices = (kind: string) => pools.root.query(`select user_id, payload from hdn_notifications where kind = $1 order by created_on, user_id`, [kind]).then((r) => r.rows);
const read = (actor: Parameters<typeof asActor>[1], sql: string) => asActor(pools.app, actor, (c) => c.query(sql)).then((r) => r.rows);

test("K-I12: client reads another client's pending comment: zero rows", async () => {
  const d = await article('clients');
  const a = await clientCtx(f.aUser);
  const { commentId } = await addComment(a, { number: d.number, locale: 'ru', body: 'Шаг 2 не сработал на складе Б' });
  expect(await table(d.articleId)).toEqual([
    { comment_id: commentId, org_id: f.orgA.orgId, author_id: f.aUser.userId, author_name: f.aUser.name, body: 'Шаг 2 не сработал на складе Б', status: 'pending', moderated_by: null, moderated: false, reject_reason: null, locale: 'ru', number: d.number },
  ]);
  // Чужой клиент, клиент той же организации и администратор клиента: ни строки таблицы, ни строки представления.
  for (const other of [f.bUser, f.aAdmin, f.bAdmin]) {
    expect(await read(other.actor, `select comment_id from hdk_comments`), other.name).toEqual([]);
    expect(await read(other.actor, `select comment_id from hdk_comments_shown`), other.name).toEqual([]);
    expect(await articleComments(await clientCtx(other), { number: d.number, locale: 'ru' })).toEqual([]);
  }
  // Автор видит свой комментарий с пометкой "ждёт модерации".
  expect(await articleComments(a, { number: d.number, locale: 'ru' })).toEqual([
    { commentId, body: 'Шаг 2 не сработал на складе Б', authorName: f.aUser.name, createdOn: expect.any(Date), mine: true, published: false, status: 'pending', rejectReason: null },
  ]);
  expect(await read(f.aUser.actor, `select comment_id from hdk_comments_shown`)).toEqual([]);
  // После публикации его видят клиенты всех организаций; отклонённый снова только автор.
  await moderateComment(staffCtx(moderator), { commentId, decision: 'published' });
  expect(await articleComments(await clientCtx(f.bUser), { number: d.number, locale: 'ru' })).toEqual([
    { commentId, body: 'Шаг 2 не сработал на складе Б', authorName: f.aUser.name, createdOn: expect.any(Date), mine: false, published: true, status: 'published', rejectReason: null },
  ]);
  expect((await articleComments(a, { number: d.number, locale: 'ru' })).map((c) => [c.mine, c.published])).toEqual([[true, true]]);
  await moderateComment(staffCtx(moderator), { commentId, decision: 'rejected', reason: 'Реклама' });
  expect(await articleComments(await clientCtx(f.bUser), { number: d.number, locale: 'ru' })).toEqual([]);
  expect((await articleComments(a, { number: d.number, locale: 'ru' })).map((c) => [c.status, c.rejectReason])).toEqual([['rejected', 'Реклама']]);
});

test('shown view has no org and no author id', async () => {
  const d = await article('clients');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Спасибо, помогло' });
  await moderateComment(staffCtx(moderator), { commentId, decision: 'published' });
  const columns = (await pools.root.query(`select column_name from information_schema.columns where table_name = 'hdk_comments_shown' order by ordinal_position`)).rows.map((r) => r.column_name);
  expect(columns).toEqual(['comment_id', 'article_number', 'locale', 'body', 'author_name', 'created_on', 'is_mine']);
  const [row] = await read(f.bUser.actor, `select * from hdk_comments_shown`);
  expect(row).toMatchObject({ comment_id: commentId, author_name: f.aUser.name, is_mine: false });
  const text = JSON.stringify(row);
  for (const hidden of [f.orgA.orgId, f.orgA.name, f.aUser.userId]) expect(text).not.toContain(hidden);
  // Имя автора это имя человека из учётной записи, а не из запроса: лишнее поле запроса отклоняется.
  await expect(addComment(await clientCtx(f.bUser), { number: d.number, locale: 'ru', body: 'Текст', authorName: 'Smartup' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Статья перестала быть видна клиентам: её опубликованные комментарии уходят из представления.
  await pools.root.query(`update hdk_articles set audience = 'internal' where article_id = $1`, [d.articleId]);
  expect(await read(f.bUser.actor, `select comment_id from hdk_comments_shown`)).toEqual([]);
});

test('visitor and agent see nothing', async () => {
  const d = await article('public');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Комментарий к публичной статье' });
  await moderateComment(staffCtx(moderator), { commentId, decision: 'published' });
  const agent = (await seedAgentToken()).actor;
  for (const actor of [VISITOR, agent]) {
    expect(await read(actor, `select comment_id from hdk_comments`)).toEqual([]);
    expect(await read(actor, `select comment_id from hdk_comments_shown`)).toEqual([]);
    await expect(
      asActor(pools.app, actor, (c) => c.query(`insert into hdk_comments (org_id, article_id, author_id, article_number, locale, body) values ($1, $2, $3, $4, 'ru', 'спам')`, [f.orgA.orgId, d.articleId, f.aUser.userId, d.number])),
    ).rejects.toThrow(/row-level security/);
    expect((await asActor(pools.app, actor, (c) => c.query(`update hdk_comments set status = 'rejected'`))).rowCount).toBe(0);
  }
  // Без актора и под ролью входа представление пусто.
  expect((await pools.app.query(`select 1 from hdk_comments_shown`)).rows).toEqual([]);
  await expect(pools.auth.query(`select 1 from hdk_comments_shown`)).rejects.toThrow(/permission denied/);
});

test('comment to an internal article is refused', async () => {
  const inner = await article('internal', 'Только для сотрудников');
  const client = await clientCtx(f.aUser);
  await expect(addComment(client, { number: inner.number, locale: 'ru', body: 'Текст' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(addComment(client, { number: 999_999, locale: 'ru', body: 'Текст' })).rejects.toMatchObject({ code: 'not_found' });
  // Прямая вставка: закрытая статья, чужой автор, чужая организация, сразу опубликованный.
  const d = await article('clients');
  const insert = (articleId: string, number: number, authorId: string, orgId: string, status = 'pending') =>
    asActor(pools.app, f.aUser.actor, (c) =>
      c.query(`insert into hdk_comments (org_id, article_id, author_id, article_number, locale, body, status) values ($1, $2, $3, $4, 'ru', 'Текст', $5) returning status, org_id, author_id`, [orgId, articleId, authorId, number, status]),
    );
  await expect(insert(inner.articleId, inner.number, f.aUser.userId, f.orgA.orgId)).rejects.toThrow(/row-level security/);
  await expect(insert(d.articleId, inner.number, f.aUser.userId, f.orgA.orgId)).rejects.toThrow(/row-level security/);
  await expect(insert(d.articleId, d.number, f.bUser.userId, f.orgA.orgId)).rejects.toThrow(/row-level security/);
  await expect(insert(d.articleId, d.number, f.aUser.userId, f.orgB.orgId)).rejects.toThrow(/row-level security/);
  await expect(insert(d.articleId, d.number, f.aUser.userId, f.orgA.orgId, 'published')).rejects.toThrow(/row-level security/);
  expect((await insert(d.articleId, d.number, f.aUser.userId, f.orgA.orgId)).rows).toEqual([{ status: 'pending', org_id: f.orgA.orgId, author_id: f.aUser.userId }]);
  // Длина и пустой текст.
  await expect(addComment(client, { number: d.number, locale: 'ru', body: 'я'.repeat(2001) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(addComment(client, { number: d.number, locale: 'ru', body: '   ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(addComment(client, { number: d.number, locale: 'ru', body: 'до\u0000после' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(
    pools.root.query(`insert into hdk_comments (org_id, article_id, author_id, article_number, locale, body) values ($1, $2, $3, $4, 'ru', $5)`, [f.orgA.orgId, d.articleId, f.aUser.userId, d.number, 'я'.repeat(2001)]),
  ).rejects.toThrow(/hdk_comments_c1/);
  expect((await addComment(client, { number: d.number, locale: 'ru', body: 'я'.repeat(2000) })).commentId).toMatch(/^[0-9a-f-]{36}$/);
});

test('staff below level 3 cannot moderate', async () => {
  const d = await article('clients');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Шаг 2 не сработал' });
  // Уровни 1 и 2 (читатель, автор) очереди не видят и решение не принимают; публикующий (4) и администратор могут.
  for (const low of [author, await member('care', 1), await member('care', 2)]) {
    expect(await listPendingComments(staffCtx(low))).toEqual([]);
    await expect(moderateComment(staffCtx(low), { commentId, decision: 'published' })).rejects.toMatchObject({ code: 'not_found' });
    expect((await asActor(pools.app, low.actor, (c) => c.query(`update hdk_comments set status = 'published'`))).rowCount).toBe(0);
    expect(await read(low.actor, `select comment_id from hdk_comments`)).toEqual([]);
  }
  await expect(moderateComment(await clientCtx(f.aUser) as never, { commentId, decision: 'published' })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await table(d.articleId))[0]).toMatchObject({ status: 'pending' });
  // Уровень 3 в другом пространстве не даёт модерации в этом.
  const elsewhere = await member('agent_l1', 3, ['internal']);
  expect(await listPendingComments(staffCtx(elsewhere))).toEqual([]);
  await expect(moderateComment(staffCtx(elsewhere), { commentId, decision: 'published' })).rejects.toMatchObject({ code: 'not_found' });

  expect(await listPendingComments(staffCtx(moderator))).toEqual([
    { commentId, articleNumber: d.number, articleTitle: 'Остаток не списывается', locale: 'ru', body: 'Шаг 2 не сработал', authorName: f.aUser.name, createdOn: expect.any(Date) },
  ]);
  // Комментарий ждёт: уведомление получили сотрудники с уровнем 3 и выше в пространстве статьи, без текста.
  const told = await notices('kb_comment_pending');
  expect(told.map((n) => n.payload)).toEqual(told.map(() => ({ number: d.number })));
  expect(told.map((n) => n.user_id)).toContain(moderator.userId);
  expect(told.map((n) => n.user_id)).toContain(publisher.userId);
  expect(told.map((n) => n.user_id)).not.toContain(author.userId);
  expect(told.map((n) => n.user_id)).not.toContain(elsewhere.userId);
  // Второй комментарий к той же статье, пока первый ждёт, нового уведомления не шлёт.
  await addComment(await clientCtx(f.bUser), { number: d.number, locale: 'ru', body: 'И у нас' });
  expect(await notices('kb_comment_pending')).toHaveLength(told.length);
  // Опубликованный комментарий сотрудник с уровнем 1 читает.
  await moderateComment(staffCtx(publisher), { commentId, decision: 'published' });
  expect(await read(author.actor, `select comment_id from hdk_comments`)).toEqual([{ comment_id: commentId }]);
});

test('moderation writes audit in the same transaction', async () => {
  const d = await article('clients');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Шаг 2 не сработал' });
  await expect(
    withActor(moderator.actor, async (tx) => {
      await moderateCommentTx(tx, commentId, 'published');
      throw new Error('сбой после решения');
    }),
  ).rejects.toThrow('сбой после решения');
  expect((await table(d.articleId))[0]).toMatchObject({ status: 'pending', moderated_by: null });
  expect(await audit('kb.comment_published')).toEqual([]);

  await moderateComment(staffCtx(moderator), { commentId, decision: 'published' });
  expect((await table(d.articleId))[0]).toMatchObject({ status: 'published', moderated_by: moderator.userId, moderated: true, reject_reason: null });
  // В журнале номер статьи и идентификатор комментария, без текста и имени клиента.
  expect(await audit('kb.comment_published')).toEqual([{ actor_id: moderator.userId, object_id: d.articleId, diff: { number: d.number, comment: commentId } }]);
  // Повтор того же решения ничего не меняет и в журнал не пишет.
  await expect(moderateComment(staffCtx(moderator), { commentId, decision: 'published' })).rejects.toMatchObject({ code: 'conflict' });
  expect(await audit('kb.comment_published')).toHaveLength(1);
  await moderateComment(staffCtx(publisher), { commentId, decision: 'rejected', reason: 'Не по теме статьи' });
  expect((await table(d.articleId))[0]).toMatchObject({ status: 'rejected', moderated_by: publisher.userId, reject_reason: 'Не по теме статьи' });
  expect((await audit('kb.comment_rejected')).map((r) => r.diff)).toEqual([{ number: d.number, comment: commentId }]);
  // Вернуть на модерацию нельзя; причина только у отклонённого.
  await expect(pools.root.query(`update hdk_comments set status = 'pending' where comment_id = $1`, [commentId])).rejects.toThrow(/не возвращается/);
  await expect(moderateComment(staffCtx(moderator), { commentId, decision: 'published', reason: 'лишняя' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(moderateComment(staffCtx(moderator), { commentId, decision: 'hidden' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('body cannot change after creation', async () => {
  const d = await article('clients');
  const other = await article('clients', 'Другая статья');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Исходный текст' });
  // Автор, модератор и система: текст, статья, язык, автор и организация строки не меняются.
  for (const actor of [f.aUser.actor, moderator.actor, { type: 'system', job: 'test' } as const])
    for (const set of [`body = 'Другой текст'`, `article_id = '${other.articleId}'`, `article_number = ${other.number}`, `locale = 'uz'`, `author_id = '${f.bUser.userId}'`, `org_id = '${f.orgB.orgId}'`, `created_on = now() - interval '1 day'`])
      await expect(asActor(pools.app, actor, (c) => c.query(`update hdk_comments set ${set} where comment_id = $1`, [commentId])), `${actor.type}: ${set}`).rejects.toThrow(/permission denied/);
  // Суперпользователю текст не даёт менять триггер.
  await expect(pools.root.query(`update hdk_comments set body = 'Другой текст' where comment_id = $1`, [commentId])).rejects.toThrow(/не меняется/);
  // Автор не публикует свой комментарий и не удаляет его; удаления нет ни у кого.
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdk_comments set status = 'published' where comment_id = $1`, [commentId]))).rowCount).toBe(0);
  for (const actor of [f.aUser.actor, moderator.actor]) await expect(asActor(pools.app, actor, (c) => c.query(`delete from hdk_comments`))).rejects.toThrow(/permission denied/);
  expect((await table(d.articleId))[0]).toMatchObject({ body: 'Исходный текст', status: 'pending' });
});

test('rate limit per user', async () => {
  const d = await article('clients');
  const client = await clientCtx(f.aUser);
  for (let i = 0; i < 5; i += 1) await addComment(client, { number: d.number, locale: 'ru', body: `Комментарий ${i}` });
  await expect(addComment(client, { number: d.number, locale: 'ru', body: 'Шестой за час' })).rejects.toMatchObject({ code: 'rate_limited' });
  expect(await table(d.articleId)).toHaveLength(5);
  // Предел свой у каждого пользователя.
  await addComment(await clientCtx(f.bUser), { number: d.number, locale: 'ru', body: 'Другой пользователь' });
  expect(await table(d.articleId)).toHaveLength(6);
});

test('anonymized author keeps the comment without a name', async () => {
  const d = await article('clients');
  const { commentId } = await addComment(await clientCtx(f.aUser), { number: d.number, locale: 'ru', body: 'Шаг 2 не сработал' });
  await moderateComment(staffCtx(moderator), { commentId, decision: 'published' });
  const admin = staffCtx(f.adminStaff);
  // До обезличивания имя не снимается, и не администратору действие закрыто.
  expect(await anonymizeCommentAuthor(admin, { userId: f.aUser.userId })).toEqual({ comments: 0 });
  await expect(anonymizeCommentAuthor(staffCtx(moderator), { userId: f.aUser.userId })).rejects.toMatchObject({ code: 'forbidden' });
  await anonymizeAccount(admin, { userId: f.aUser.userId });
  expect(await anonymizeCommentAuthor(admin, { userId: f.aUser.userId })).toEqual({ comments: 1 });
  expect((await table(d.articleId))[0]).toMatchObject({ author_name: null, body: 'Шаг 2 не сработал', status: 'published', author_id: f.aUser.userId });
  expect(await articleComments(await clientCtx(f.bUser), { number: d.number, locale: 'ru' })).toEqual([
    { commentId, body: 'Шаг 2 не сработал', authorName: null, createdOn: expect.any(Date), mine: false, published: true, status: 'published', rejectReason: null },
  ]);
  expect((await listPendingComments(staffCtx(moderator))).length).toBe(0);
  // Повтор ничего не меняет.
  expect(await anonymizeCommentAuthor(admin, { userId: f.aUser.userId })).toEqual({ comments: 0 });
});
