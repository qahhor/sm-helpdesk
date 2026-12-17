import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { withActor } from '@/db/with-actor';
import { confirmVerified, freshnessSweep, sendToVerification, setOwner } from '@/modules/hdk/api/freshness';
import { bulkSendToVerification } from '@/modules/hdk/api/bulk';
import { myTasks } from '@/modules/hdk/api/tasks';
import { markNeedsReviewTx } from '@/modules/hdk/core/freshness';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { migrate } from '../../scripts/db/migrate.mjs';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, dropMigratedObjects, pools } from './helpers/db';
import { audit, draft, editPublished, member, publish, spaceId } from './helpers/kb-flow';

// Веха K2, задача 5 (KB-21 "у статьи есть владелец и срок, до которого она считается проверенной"; KB-09; SK7 "Если
// задача не закрыта 14 дней, она уходит управляющему пространством"; решения 16, 17 плана K2): срок ставит публикация
// оригинала, ежедневная задача kb.freshness помечает и передаёт задачи, владелец подтверждает одним действием.

const SYSTEM = { type: 'system', job: 'kb.freshness' } as const;
const DAY = 24 * 60 * 60_000;

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const today = () => pools.root.query(`select ((now() at time zone 'Asia/Tashkent')::date)::text as d`).then((r) => r.rows[0].d as string);
const plusDays = async (days: number) => pools.root.query(`select ((now() at time zone 'Asia/Tashkent')::date + $1::int)::text as d`, [days]).then((r) => r.rows[0].d as string);
const freshness = (articleId: string) =>
  pools.root
    .query(`select verified_until::text as verified_until, needs_review_reason, needs_review_since is not null as since, review_escalated_on is not null as escalated, owner_id from hdk_articles where article_id = $1`, [articleId])
    .then((r) => r.rows[0]);
const notices = (kind: string) => pools.root.query(`select user_id, payload from hdn_notifications where kind = $1 order by created_on`, [kind]).then((r) => r.rows);
const expire = (articleId: string) => pools.root.query(`update hdk_articles set verified_until = current_date - 1 where article_id = $1`, [articleId]);

/** Опубликованная статья "Для клиентов", владелец автор черновика (agent_l1), опубликовал agent_l2. */
async function published(title = 'Остаток не списывается') {
  const owner = await member('agent_l1');
  const publisher = await member('agent_l2');
  const d = await draft(owner, moduleId, 'clients', title);
  await publish(publisher, d, d.versionId);
  return { d, owner, publisher };
}

test('publication of the original sets verified_until by the space period', async () => {
  const { d, publisher } = await published();
  expect(await freshness(d.articleId)).toMatchObject({ verified_until: await plusDays(180), needs_review_reason: null });
  // Перевод срок не трогает; новая публикация оригинала продлевает срок и снимает пометку.
  await pools.root.query(`update hdk_articles set verified_until = current_date + 3, needs_review_reason = 'release', needs_review_since = now() where article_id = $1`, [d.articleId]);
  const v2 = await editPublished(publisher, d, 'Остаток не списывается: шаги');
  await publish(publisher, d, v2);
  expect(await freshness(d.articleId)).toMatchObject({ verified_until: await plusDays(180), needs_review_reason: null, since: false });
});

test('publication and confirmation take the review period of the article space; empty period means no reminder', async () => {
  // Веха K2, задача 3 (решение 0211): срок у пространства (hdk_spaces.review_period_days), а не постоянная кода.
  await pools.root.query(`update hdk_spaces set review_period_days = 90 where code = 'clients'`);
  const { d, owner, publisher } = await published();
  expect(await freshness(d.articleId)).toMatchObject({ verified_until: await plusDays(90) });
  await pools.root.query(`update hdk_spaces set review_period_days = 365 where code = 'clients'`);
  expect(await confirmVerified(staffCtx(owner), { number: d.number })).toEqual({ verifiedUntil: await plusDays(365) });
  await pools.root.query(`update hdk_spaces set review_period_days = null where code = 'clients'`);
  const v2 = await editPublished(publisher, d, 'Остаток не списывается: шаги');
  await publish(publisher, d, v2);
  expect(await freshness(d.articleId)).toMatchObject({ verified_until: null, needs_review_reason: null });
  // Без срока статья не истекает: ежедневная задача её не помечает.
  await freshnessSweep(SYSTEM, new Date(Date.now() + 400 * DAY));
  expect((await freshness(d.articleId)).needs_review_reason).toBeNull();
});

test('expired article is marked and its owner gets a task and a notification', async () => {
  const { d, owner } = await published();
  await expire(d.articleId);
  expect(await freshnessSweep(SYSTEM)).toEqual({ marked: 1, escalated: 0, reminded: 0 });
  expect(await freshness(d.articleId)).toMatchObject({ needs_review_reason: 'expired', since: true, escalated: false });
  expect((await notices('kb_verify_due')).map((n) => [n.user_id, n.payload])).toEqual([[owner.userId, { number: d.number }]]);
  expect((await audit('kb.needs_review_marked')).map((r) => r.diff)).toEqual([{ number: d.number, reason: 'expired' }]);
  // Повтор задачи в тот же день ничего не помечает заново.
  expect(await freshnessSweep(SYSTEM)).toEqual({ marked: 0, escalated: 0, reminded: 0 });
  expect(await notices('kb_verify_due')).toHaveLength(1);
});

test('readers, suggest and the first line still see a marked article', async () => {
  const { d } = await published('Видна с пометкой');
  await expire(d.articleId);
  await freshnessSweep(SYSTEM);
  // Копия для читателей и строка поиска не меняются: клиент, подсказка и первая линия читают их как раньше.
  const rows = await asActor(pools.app, clientA, (c) => c.query(`select title from hdk_published where article_id = $1`, [d.articleId]));
  expect(rows.rows).toEqual([{ title: 'Видна с пометкой' }]);
  const l1 = await member('agent_l1');
  expect((await asActor(pools.app, l1.actor, (c) => c.query(`select 1 from hdk_published where article_id = $1`, [d.articleId]))).rows).toHaveLength(1);
});

test('owner confirms in one action and the mark goes away', async () => {
  const { d, owner } = await published();
  await expire(d.articleId);
  await freshnessSweep(SYSTEM);
  expect(await confirmVerified(staffCtx(owner), { number: d.number })).toEqual({ verifiedUntil: await plusDays(180) });
  expect(await freshness(d.articleId)).toMatchObject({ verified_until: await plusDays(180), needs_review_reason: null, since: false, escalated: false });
  expect((await audit('kb.verified')).map((r) => r.diff)).toEqual([{ number: d.number, verifiedUntil: await plusDays(180) }]);
});

test('a task older than 14 days goes to the space managers once', async () => {
  const { d, owner } = await published();
  const manager = await member('admin');
  await expire(d.articleId);
  await freshnessSweep(SYSTEM);
  // Через 13 суток ещё у владельца.
  expect(await freshnessSweep(SYSTEM, new Date(Date.now() + 13 * DAY))).toMatchObject({ escalated: 0 });
  expect(await freshnessSweep(SYSTEM, new Date(Date.now() + 15 * DAY))).toMatchObject({ escalated: 1 });
  expect(await freshness(d.articleId)).toMatchObject({ needs_review_reason: 'expired', escalated: true });
  const escalated = (await notices('kb_verify_escalated')).map((n) => n.user_id);
  expect(escalated).toContain(manager.userId);
  expect(escalated).not.toContain(owner.userId);
  expect(await audit('kb.verify_escalated')).toHaveLength(1);
  // Один раз: повтор задачи не уведомляет снова.
  expect(await freshnessSweep(SYSTEM, new Date(Date.now() + 16 * DAY))).toMatchObject({ escalated: 0 });
  expect((await notices('kb_verify_escalated')).length).toBe(escalated.length);
});

test('article without an owner goes to managers', async () => {
  const { d } = await published();
  const manager = await member('admin');
  await pools.root.query(`update hdk_articles set owner_id = null where article_id = $1`, [d.articleId]);
  await expire(d.articleId);
  await freshnessSweep(SYSTEM);
  const to = (await notices('kb_verify_due')).map((n) => n.user_id);
  expect(to).toContain(manager.userId);
  // Управляющие пространства: уровень 5 (администратор или личный уровень); не сотруднику и не системе пусто.
  const managers = (actor: Parameters<typeof asActor>[1]) => asActor(pools.app, actor, async (c) => (await c.query(`select app.kb_space_managers($1)::text[] as ids`, [space])).rows[0].ids as string[]);
  const space = await spaceId('clients');
  expect(await managers(SYSTEM)).toContain(manager.userId);
  expect(await managers(clientA)).toEqual([]);
});

test('markNeedsReview by module marks only active published articles of that module', async () => {
  const { d } = await published('Модуль склада');
  const other = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('bank', '{"ru": "Банк"}') returning module_id`)).rows[0].module_id as string;
  const publisher = await member('agent_l2');
  const foreign = await draft(publisher, other, 'clients', 'Модуль банка');
  await publish(publisher, foreign, foreign.versionId);
  const unpublished = await draft(publisher, moduleId, 'clients', 'Черновик склада');
  const archived = await draft(publisher, moduleId, 'clients', 'Архив склада');
  await publish(publisher, archived, archived.versionId);
  await pools.root.query(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [archived.articleId]);
  expect(await withActor(SYSTEM, (tx) => markNeedsReviewTx(tx, { reason: 'release', moduleIds: [moduleId] }))).toBe(1);
  expect((await freshness(d.articleId)).needs_review_reason).toBe('release');
  for (const id of [foreign.articleId, unpublished.articleId, archived.articleId]) expect((await freshness(id)).needs_review_reason).toBeNull();
});

test('an author who is not the owner cannot confirm', async () => {
  const { d, owner, publisher } = await published();
  await expire(d.articleId);
  await freshnessSweep(SYSTEM);
  const stranger = await member('agent_l1');
  await expect(confirmVerified(staffCtx(stranger), { number: d.number })).rejects.toMatchObject({ code: 'forbidden' });
  // И база: автор не владелец не продлевает срок запросом.
  await expect(asActor(pools.app, stranger.actor, (c) => c.query(`update hdk_articles set verified_until = current_date + 365, needs_review_reason = null, needs_review_since = null where article_id = $1`, [d.articleId]))).rejects.toThrow(
    /владелец или публикующий/,
  );
  // Чужой автор владельца не меняет; публикующий и сам владелец меняют только на автора (массовое действие решения 0215).
  await expect(setOwner(staffCtx(stranger), { number: d.number, ownerId: stranger.userId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(asActor(pools.app, stranger.actor, (c) => c.query(`update hdk_articles set owner_id = $2 where article_id = $1`, [d.articleId, stranger.userId]))).rejects.toThrow(/владельца меняет/);
  // Читатель пространства статьи: с K2 product в "Для клиентов" рецензент (ТЗ 18.5), читатель задаётся личным уровнем 1.
  const reader = await member('product', 1, ['clients']);
  await expect(setOwner(staffCtx(publisher), { number: d.number, ownerId: reader.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await setOwner(staffCtx(publisher), { number: d.number, ownerId: stranger.userId });
  expect((await audit('kb.owner_changed')).map((r) => r.diff)).toEqual([{ number: d.number, from: owner.userId, to: stranger.userId }]);
  expect(await confirmVerified(staffCtx(stranger), { number: d.number })).toMatchObject({ verifiedUntil: await plusDays(180) });
  // Публикующий отправляет на проверку вручную.
  expect(await sendToVerification(staffCtx(publisher), { number: d.number })).toEqual({ marked: true });
  expect((await freshness(d.articleId)).needs_review_reason).toBe('manual');
  await expect(sendToVerification(staffCtx(stranger), { number: d.number })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await today()).toBeTruthy();
});

// Свой предел: под нагрузкой полного прогона 23 с при пределе набора 30 с (план AU2, И3-4).
test('existing published articles get the migration date plus the period', async () => {
  const upTo = async (prefix: string): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
    for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
    await migrate({ dir });
  };
  await dropMigratedObjects();
  await upTo('0165');
  const article = async (status: string, withCopy: boolean) => {
    const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale, status) values ('clients', 'ru', $1) returning article_id, number`, [status])).rows[0];
    if (!withCopy) return a.article_id as string;
    const v = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Старая', '{"version":1,"blocks":[]}', 'published') returning version_id`, [a.article_id]))
      .rows[0].version_id;
    await pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
       values ($1, $2, 'ru', $3, 'clients', 'Старая', '{"version":1,"blocks":[]}', 'Старая', 'staraya', 'ru')`,
      [a.article_id, a.number, v],
    );
    return a.article_id as string;
  };
  const live = await article('active', true);
  const draftOnly = await article('active', false);
  await migrate();
  // Дата выкладки плюс 180 суток (0165) и сдвиг 0..30 суток по номеру статьи (0178; W15, строка A2.4).
  const number = Number((await pools.root.query(`select number from hdk_articles where article_id = $1`, [live])).rows[0].number);
  expect((await freshness(live)).verified_until).toBe(await plusDays(180 + (number % 31)));
  expect((await freshness(draftOnly)).verified_until).toBeNull();
}, 120_000);

// Свой предел: под нагрузкой полного прогона 30 с при пределе набора 30 с (план AU2, И3-4).
test('articles published before K2 get their term spread over 30 days by the article number', async () => {
  // W15, строка A2.4 (долг K2 B12): 0165 дала всем статьям пилота один срок, и в один день все они стали бы "требует
  // проверки". Миграция 0178 сдвигает этот срок вперёд на остаток номера статьи от деления на 31 (0..30 суток).
  const upTo = async (prefix: string): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
    for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
    await migrate({ dir });
  };
  await dropMigratedObjects();
  await upTo('0165');
  const pilot: { article_id: string; number: string }[] = [];
  for (let i = 0; i < 40; i++) {
    const a = (await pools.root.query(`insert into hdk_articles (audience, original_locale, status) values ('clients', 'ru', 'active') returning article_id, number`)).rows[0];
    const v = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Старая', '{"version":1,"blocks":[]}', 'published') returning version_id`, [a.article_id]))
      .rows[0].version_id;
    await pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale)
       values ($1, $2, 'ru', $3, 'clients', 'Старая', '{"version":1,"blocks":[]}', 'Старая', $4, 'ru')`,
      [a.article_id, a.number, v, `staraya-${a.number}`],
    );
    pilot.push(a);
  }
  await upTo('0178');
  const base = await plusDays(180);
  // После 0165 срок у всех один; статья, опубликованная уже после K2 (свой срок), и статья без срока.
  const later = (await pools.root.query(`insert into hdk_articles (audience, original_locale, status, verified_until) values ('clients', 'ru', 'active', $1::date + 7) returning article_id`, [base])).rows[0].article_id as string;
  const none = (await pools.root.query(`insert into hdk_articles (audience, original_locale, status) values ('clients', 'ru', 'active') returning article_id`)).rows[0].article_id as string;
  const before = (await pools.root.query(`select article_id, verified_until::text as d, modified_on::text as m from hdk_articles order by number`)).rows;
  expect(new Set(before.filter((r) => pilot.some((a) => a.article_id === r.article_id)).map((r) => r.d))).toEqual(new Set([base]));
  await migrate();
  const after = new Map((await pools.root.query(`select article_id, (verified_until - $1::date) as shift, verified_until::text as d, modified_on::text as m from hdk_articles`, [base])).rows.map((r) => [r.article_id as string, r]));
  for (const a of pilot) expect(after.get(a.article_id)!.shift, `статья ${a.number}`).toBe(Number(a.number) % 31);
  // Сорок статей подряд дают все сдвиги от 0 до 30: в один день истекает не больше двух.
  const perDay = new Map<number, number>();
  for (const a of pilot) perDay.set(after.get(a.article_id)!.shift, (perDay.get(after.get(a.article_id)!.shift) ?? 0) + 1);
  expect(perDay.size).toBe(31);
  expect(Math.max(...perDay.values())).toBe(2);
  // Срок, поставленный публикацией после K2, и пустой срок не тронуты; дата изменения строк прежняя.
  expect(after.get(later)!.shift).toBe(7);
  expect(after.get(none)!.d).toBeNull();
  for (const row of before) expect(after.get(row.article_id)!.m).toBe(row.m);
}, 120_000);

test('the daily sweep marks expired articles in batches, each batch in its own transaction', async () => {
  // W15, строка A2.4 (долг K2 B12): пометка просроченных не идёт одной транзакцией на все статьи.
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const { d } = await published(`Статья ${i}`);
    await expire(d.articleId);
    ids.push(d.articleId);
  }
  expect(await freshnessSweep(SYSTEM, new Date(), { batch: 2 })).toEqual({ marked: 5, escalated: 0, reminded: 0 });
  const rows = (await pools.root.query(`select needs_review_reason, xmin::text as tx from hdk_articles where article_id = any($1)`, [ids])).rows;
  expect(rows.map((r) => r.needs_review_reason)).toEqual(Array(5).fill('expired'));
  expect(new Set(rows.map((r) => r.tx)).size).toBe(3);
  expect((await notices('kb_verify_due')).length).toBe(5);
  expect((await audit('kb.needs_review_marked')).length).toBe(5);
});

test('bulk verification marks published articles and my tasks show the verification group', async () => {
  const { d, owner, publisher } = await published('Массово на проверку');
  const draftOnly = await draft(owner, moduleId, 'clients', 'Только черновик');
  // Автор не публикующий: отказ по каждой статье.
  const refused = await bulkSendToVerification(staffCtx(owner), { numbers: [d.number] });
  expect(refused.refused).toEqual([{ number: d.number, reason: 'forbidden' }]);
  const result = await bulkSendToVerification(staffCtx(publisher), { numbers: [d.number, draftOnly.number] });
  expect(result).toEqual({ done: [d.number, draftOnly.number], refused: [] });
  expect((await freshness(d.articleId)).needs_review_reason).toBe('manual');
  expect((await freshness(draftOnly.articleId)).needs_review_reason).toBeNull();
  expect((await audit('kb.bulk_action')).map((r) => r.diff)).toEqual([
    expect.objectContaining({ action: 'verify', done: 0, refused: 1 }),
    expect.objectContaining({ action: 'verify', done: 2, refused: 0 }),
  ]);
  // Владелец видит задачу; управляющий только после передачи.
  expect((await myTasks(staffCtx(owner))).verification).toEqual([expect.objectContaining({ number: d.number, reason: 'manual', escalated: false })]);
  const manager = await member('admin');
  expect((await myTasks(staffCtx(manager))).verification).toEqual([]);
  await freshnessSweep(SYSTEM, new Date(Date.now() + 15 * DAY));
  expect((await myTasks(staffCtx(manager))).verification).toEqual([expect.objectContaining({ number: d.number, escalated: true })]);
});
