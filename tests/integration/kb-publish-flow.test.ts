import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { createBlock, publishBlock, saveBlockDraft } from '@/modules/hdk/api/reusable';
import { cancelSchedule, closeFollowUp, scheduleArchive } from '@/modules/hdk/api/publish';
import { archiveDue, publishDue } from '@/modules/hdk/api/publish-jobs';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { setLogSinkForTests } from '@/lib/log';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { approve, audit, copies, READY, draft, editPublished, member, publish, revisionOf, versionState } from './helpers/kb-flow';

// Веха K2, задача 4 (KB-09, KB-24, KB-44; ТЗ 18.7 строки 4327-4342, 18.10; критерий 18.14 "Автор не может опубликовать
// свою статью в публичном пространстве"; решения 10-12 плана K2): публикация сразу, по дате, срочной правкой; архив по
// дате. Права держат и точки входа, и база (триггер версии потока А, задачи kb.publish_due и kb.archive_due от system).

const SYSTEM = { type: 'system', job: 'kb.publish_due' } as const;
const MINUTE = 60_000;
const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const clientTitles = () => asActor(pools.app, clientA, (c) => c.query(`select title from hdk_published order by title`)).then((r) => r.rows.map((row) => row.title as string));
const notices = (kind: string) => pools.root.query(`select user_id, payload from hdn_notifications where kind = $1 order by created_on`, [kind]).then((r) => r.rows);

/** Опубликованная статья "Для клиентов": черновик публикующего сразу, как на этапе 1. */
async function published(title = 'Остаток не списывается') {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients', title);
  expect(await publish(publisher, d, d.versionId)).toMatchObject({ status: 'published' });
  return { d, publisher };
}

test('publisher publishes an approved version now', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const publisher = await member('agent_l2');
  const d = await draft(author, moduleId, 'clients');
  await approve(author, d, d.versionId, { first: reviewer });
  expect(await versionState(d.versionId)).toBe('approved');
  // Автор с уровнем 2 не публикует и утверждённую: нет прав.
  await expect(publish(author, d, d.versionId)).rejects.toMatchObject({ code: 'forbidden' });
  expect(await publish(publisher, d, d.versionId)).toEqual({ status: 'published', versionNumber: 1 });
  expect(await versionState(d.versionId)).toBe('published');
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'clients', title: 'Остаток не списывается' }]);
  expect((await audit('solution.published')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: d.number, version: 1 })]);
});

test('author with publisher level cannot publish own article in Help', async () => {
  // Критерий K2 (18.14, строка 4933): автор с уровнем 4 в Справке не публикует свою статью ни кнопкой, ни датой, ни
  // срочной правкой, ни запросом в базу.
  const author = await member('care');
  const d = await draft(author, moduleId, 'help');
  expect(await publish(author, d, d.versionId)).toEqual({ status: 'not_allowed', reason: 'review' });
  expect(await publish(author, d, d.versionId, { urgent: true, followUpReviewerId: (await member('care')).userId })).toEqual({ status: 'not_allowed', reason: 'urgent_first' });
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [d.versionId]))).rejects.toThrow(/только после проверки/);
  await approve(author, d, d.versionId, { first: await member('agent_l1', 3, ['help']), final: await member('care') });
  expect(await versionState(d.versionId)).toBe('approved');
  expect(await publish(author, d, d.versionId)).toEqual({ status: 'not_allowed', reason: 'four_eyes' });
  expect(await publish(author, d, d.versionId, { mode: 'schedule', scheduledAt: later(30).toISOString() })).toEqual({ status: 'not_allowed', reason: 'four_eyes' });
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [d.versionId]))).rejects.toThrow(/без второго человека/);
  await expect(
    asActor(pools.app, author.actor, (c) => c.query(`update hdk_article_versions set state = 'scheduled', scheduled_at = now() + interval '1 hour' where version_id = $1`, [d.versionId])),
  ).rejects.toThrow(/без второго человека/);
  expect(await versionState(d.versionId)).toBe('approved');
  expect(await copies(d.articleId)).toEqual([]);
});

test('care publishes an article approved by agent_l2 and care in Help', async () => {
  const author = await member('agent_l1');
  const technical = await member('agent_l2', 3, ['help']);
  const care = await member('care');
  const d = await draft(author, moduleId, 'help');
  await approve(author, d, d.versionId, { first: technical, final: care });
  // Утвердивший последний шаг не автор: публикует сам.
  expect(await publish(care, d, d.versionId)).toEqual({ status: 'published', versionNumber: 1 });
  // Статья Справки без решения публикующего остаётся для клиентов (публичной её делает только makePublic).
  expect(await copies(d.articleId)).toEqual([{ locale: 'ru', audience: 'clients', title: 'Остаток не списывается' }]);
});

test('publisher publishes own draft in Clients in one step as in stage 1', async () => {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients');
  expect(await publish(publisher, d, d.versionId)).toEqual({ status: 'published', versionNumber: 1 });
  expect((await pools.root.query(`select kind, state, reviewer_id from hdk_reviews where version_id = $1`, [d.versionId])).rows).toEqual([
    { kind: 'self', state: 'approved', reviewer_id: publisher.userId },
  ]);
  expect((await audit('kb.review_approved')).map((r) => r.diff)).toEqual([expect.objectContaining({ self: true })]);
});

test('K-I15: scheduled version is visible to staff and not to the client until its time', async () => {
  const { d, publisher } = await published('Прежний текст');
  const author = await member('agent_l1');
  const v2 = await editPublished(author, d, 'Новый текст');
  await approve(author, d, v2, { first: await member('agent_l1', 3) });
  // Раньше чем через 5 минут дату не назначить.
  await expect(publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(2).toISOString() })).rejects.toMatchObject({ code: 'invalid_input' });
  // "Сразу" с датой и дата без режима не публикуются сразу: выбор и дата не согласованы (проверка K1-K2, F1).
  await expect(publish(publisher, d, v2, { mode: 'now', scheduledAt: later(30).toISOString() })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(publish(publisher, d, v2, { scheduledAt: later(30).toISOString() })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await versionState(v2)).toBe('approved');
  const at = later(30);
  expect(await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: at.toISOString() })).toEqual({ status: 'scheduled', scheduledAt: at.toISOString() });
  expect(await versionState(v2)).toBe('scheduled');
  expect((await audit('kb.version_scheduled')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: d.number, version: 2 })]);
  // K-I15: сотрудник видит запланированную версию, клиент только прежнюю копию.
  const staffRows = await asActor(pools.app, author.actor, (c) => c.query(`select state from hdk_article_versions where version_id = $1`, [v2]));
  expect(staffRows.rows).toEqual([{ state: 'scheduled' }]);
  expect(await clientTitles()).toEqual(['Прежний текст']);
  expect(await asActor(pools.app, clientA, (c) => c.query(`select 1 from hdk_article_versions`)).then((r) => r.rows)).toEqual([]);
  // До времени задача ничего не публикует.
  expect(await publishDue(SYSTEM, later(10))).toEqual({ published: 0, stale: 0 });
  expect(await clientTitles()).toEqual(['Прежний текст']);
});

test('publish_due publishes at time with the system actor', async () => {
  const { d, publisher } = await published('Прежний текст');
  const v2 = await editPublished(publisher, d, 'Новый текст');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  // Сотрудник запланированную не публикует в обход времени: ни точкой входа, ни запросом в базу.
  expect(await publish(publisher, d, v2)).toEqual({ status: 'conflict' });
  await expect(asActor(pools.app, publisher.actor, (c) => c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [v2]))).rejects.toThrow(/не по уровню/);
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 1, stale: 0 });
  expect(await versionState(v2)).toBe('published');
  expect(await clientTitles()).toEqual(['Новый текст']);
  // Публикует система тем же кодом: журнал от system, повтор задачи ничего не делает.
  const rows = await pools.root.query(`select actor_type, diff from hdc_audit_log where action = 'solution.published' order by created_on`);
  expect(rows.rows.at(-1)).toMatchObject({ actor_type: 'system', diff: expect.objectContaining({ version: 2 }) });
  expect(await publishDue(SYSTEM, later(32))).toEqual({ published: 0, stale: 0 });
});

test('cancelled schedule returns the version to approved', async () => {
  const { d, publisher } = await published('Прежний текст');
  const v2 = await editPublished(publisher, d, 'Новый текст');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  // Отменить дату может только публикующий.
  await expect(cancelSchedule(staffCtx(await member('agent_l1')), { number: d.number, locale: 'ru', versionId: v2 })).rejects.toMatchObject({ code: 'forbidden' });
  await cancelSchedule(staffCtx(publisher), { number: d.number, locale: 'ru', versionId: v2 });
  expect(await versionState(v2)).toBe('approved');
  expect((await pools.root.query(`select scheduled_at from hdk_article_versions where version_id = $1`, [v2])).rows[0].scheduled_at).toBeNull();
  expect(await audit('kb.schedule_cancelled')).toHaveLength(1);
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 0, stale: 0 });
  expect(await clientTitles()).toEqual(['Прежний текст']);
});

test('scheduled version over a changed published version returns to approved and notifies', async () => {
  const { d, publisher } = await published('Прежний текст');
  const author = await member('agent_l1');
  const v2 = await editPublished(author, d, 'Плановый текст');
  await approve(author, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  // Пока версия запланирована, срочная правка действующей публикуется сразу.
  const other = await member('agent_l2');
  const v3 = await editPublished(other, d, 'Срочный текст');
  expect(await publish(other, d, v3, { urgent: true, followUpReviewerId: publisher.userId })).toMatchObject({ status: 'published' });
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 0, stale: 1 });
  expect(await versionState(v2)).toBe('approved');
  expect(await clientTitles()).toEqual(['Срочный текст']);
  expect(await audit('kb.schedule_stale')).toHaveLength(1);
  // Уведомление назначившему дату.
  expect((await notices('kb_schedule_stale')).map((n) => n.user_id)).toEqual([publisher.userId]);
});

test('urgent edit publishes at once and creates a follow-up review for another staff member', async () => {
  const { d, publisher } = await published('Прежний текст');
  const second = await member('agent_l1', 3);
  const v2 = await editPublished(publisher, d, 'Исправленный шаг');
  expect(await publish(publisher, d, v2, { urgent: true, followUpReviewerId: second.userId })).toEqual({ status: 'published', versionNumber: 2 });
  expect(await clientTitles()).toEqual(['Исправленный шаг']);
  expect((await pools.root.query(`select is_urgent from hdk_article_versions where version_id = $1`, [v2])).rows[0].is_urgent).toBe(true);
  expect((await pools.root.query(`select kind, state, reviewer_id, requested_by from hdk_reviews where version_id = $1`, [v2])).rows).toEqual([
    { kind: 'follow_up', state: 'requested', reviewer_id: second.userId, requested_by: publisher.userId },
  ]);
  expect((await audit('kb.urgent_published')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: d.number, version: 2, followUpReviewerId: second.userId })]);
  expect((await notices('kb_follow_up_requested')).map((n) => [n.user_id, n.payload])).toEqual([[second.userId, { number: d.number }]]);
  // Срочная правка не самопубликация: строки self у неё нет.
  expect((await pools.root.query(`select 1 from hdk_reviews where version_id = $1 and kind = 'self'`, [v2])).rows).toEqual([]);
  // Закрывает последующую проверку только назначенный второй сотрудник.
  const reviewId = (await pools.root.query(`select review_id from hdk_reviews where version_id = $1`, [v2])).rows[0].review_id as string;
  await expect(closeFollowUp(staffCtx(publisher), { reviewId })).rejects.toMatchObject({ code: 'forbidden' });
  await closeFollowUp(staffCtx(second), { reviewId });
  expect((await pools.root.query(`select state from hdk_reviews where review_id = $1`, [reviewId])).rows[0].state).toBe('approved');
  expect(await audit('kb.follow_up_closed')).toHaveLength(1);
});

test('urgent edit is refused for the first publication and without a second staff member', async () => {
  const publisher = await member('agent_l2');
  const second = await member('agent_l1', 3);
  const d = await draft(publisher, moduleId, 'clients');
  // Первая публикация срочной не бывает (решение 10 плана K2).
  expect(await publish(publisher, d, d.versionId, { urgent: true, followUpReviewerId: second.userId })).toEqual({ status: 'not_allowed', reason: 'urgent_first' });
  await publish(publisher, d, d.versionId);
  const v2 = await editPublished(publisher, d, 'Исправленный шаг');
  // Без второго сотрудника, сам себе и сотрудник без уровня рецензента: отказ, версия остаётся черновиком.
  await expect(publish(publisher, d, v2, { urgent: true })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(publish(publisher, d, v2, { urgent: true, followUpReviewerId: publisher.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(publish(publisher, d, v2, { urgent: true, followUpReviewerId: (await member('agent_l1')).userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await versionState(v2)).toBe('draft');
  expect((await pools.root.query(`select is_urgent from hdk_article_versions where version_id = $1`, [v2])).rows[0].is_urgent).toBe(false);
});

test('archive_due archives at the date and removes the article from search and suggest', async () => {
  const { d, publisher } = await published('Прежний текст');
  await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: d.articleId });
  expect((await pools.root.query(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [d.articleId])).rows[0].n).toBeGreaterThan(0);
  const replacement = await draft(publisher, moduleId, 'clients', 'Новое решение');
  const at = later(60);
  // Дату архива ставит публикующий; в прошлом нельзя.
  await expect(scheduleArchive(staffCtx(await member('agent_l1')), { number: d.number, archiveAt: at.toISOString() })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(scheduleArchive(staffCtx(publisher), { number: d.number, archiveAt: new Date(Date.now() - MINUTE).toISOString() })).rejects.toMatchObject({ code: 'invalid_input' });
  await scheduleArchive(staffCtx(publisher), { number: d.number, archiveAt: at.toISOString(), replacedBy: replacement.number });
  expect(await audit('kb.archive_scheduled')).toEqual([expect.objectContaining({ diff: expect.objectContaining({ number: d.number, replacedBy: replacement.number }) })]);
  // Автор с уровнем 2 дату в базе не ставит.
  await expect(asActor(pools.app, (await member('agent_l1')).actor, (c) => c.query(`update hdk_articles set archive_at = null where article_id = $1`, [d.articleId]))).rejects.toThrow(/публикующий/);
  expect(await archiveDue({ type: 'system', job: 'kb.archive_due' }, later(30))).toEqual({ archived: 0 });
  expect(await clientTitles()).toEqual(['Прежний текст']);
  expect(await archiveDue({ type: 'system', job: 'kb.archive_due' }, later(61))).toEqual({ archived: 1 });
  const row = (await pools.root.query(`select status, archive_at, replaced_by_id from hdk_articles where article_id = $1`, [d.articleId])).rows[0];
  expect(row).toEqual({ status: 'archived', archive_at: null, replaced_by_id: replacement.articleId });
  expect(await clientTitles()).toEqual([]);
  expect((await pools.root.query(`select count(*)::int as n from hdk_search_documents where ref_id = $1`, [d.articleId])).rows[0].n).toBe(0);
  expect(await audit('kb.archived_by_date')).toHaveLength(1);
  expect(await audit('solution.archived')).toHaveLength(1);
  expect(await revisionOf(d.versionId)).toBeTruthy();
});

test('scheduled publication assembles reusable blocks like publication now', async () => {
  const author = await member('agent_l1');
  const publisher = await member('agent_l2');
  const { blockId } = await createBlock(staffCtx(author), { spaceCode: 'clients', name: 'Блок кассы', audience: 'clients', locale: 'ru' });
  await saveBlockDraft(staffCtx(author), { blockId, locale: 'ru', doc: { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'blockpara01' }, content: [{ type: 'text', text: 'Перезапустите кассу' }] }] } });
  await publishBlock(staffCtx(publisher), { blockId, locale: 'ru' });
  const doc = { version: 1 as const, blocks: [...READY.blocks, { type: 'reusableBlock' as const, attrs: { id: 'reuse00001', blockId } }] };
  const d = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Касса по дате', audience: 'clients', moduleId, doc });
  await approve(author, d, d.versionId, { first: await member('agent_l1', 3) });
  await publish(publisher, d, d.versionId, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 1, stale: 0 });
  const copy = (await pools.root.query(`select body_text, reusable_block_ids from hdk_published where article_id = $1`, [d.articleId])).rows[0];
  expect(copy.body_text).toContain('Перезапустите кассу');
  expect(copy.reusable_block_ids).toEqual([blockId]);
});

/** Статья Справки, согласованная по правилу и опубликованная публичной (решение 13 плана K2). */
async function publicHelp(title = 'Как открыть отчёт') {
  const author = await member('agent_l1');
  const care = await member('care');
  const d = await draft(author, moduleId, 'help', title);
  await approve(author, d, d.versionId, { first: await member('agent_l2', 3, ['help']), final: care });
  expect(await publish(care, d, d.versionId, { makePublic: true })).toEqual({ status: 'published', versionNumber: 1 });
  return { d, author, care };
}
const followUps = (articleId: string) =>
  pools.root.query(`select v.number, r.reviewer_id from hdk_reviews r join hdk_article_versions v on v.version_id = r.version_id where r.article_id = $1 and r.kind = 'follow_up' order by v.number`, [articleId]).then((r) => r.rows);
const publicCopy = (articleId: string) => pools.root.query(`select audience, title from hdk_published where article_id = $1 and locale = 'ru'`, [articleId]).then((r) => r.rows[0]);

test('urgent edit and rollback work in Help and create follow-up reviews', async () => {
  // Находка B4 (решение 0212, п. 5; решение 0216): срочная правка и откат публикуются сразу в любом пространстве, и в
  // Справке, где черновик иначе идёт только через проверку.
  const { d, care } = await publicHelp();
  // Публикующий Справки: agent_l2 с личным уровнем 4 (по умолчанию с K2 он там рецензент, ТЗ 18.5, решение 0211).
  const editor = await member('agent_l2', 4, ['help']);
  const second = await member('agent_l1', 3, ['help']);
  const v2 = await editPublished(editor, d, 'Срочная правка Справки');
  expect(await publish(editor, d, v2, { urgent: true, followUpReviewerId: second.userId })).toEqual({ status: 'published', versionNumber: 2 });
  expect(await publicCopy(d.articleId)).toEqual({ audience: 'public', title: 'Срочная правка Справки' });
  const { rollbackVersion } = await import('@/modules/hdk/api/versions');
  expect(await rollbackVersion(staffCtx(care), { number: d.number, locale: 'ru', versionId: d.versionId, followUpReviewerId: second.userId })).toEqual({ status: 'rolled_back', versionNumber: 3 });
  expect(await publicCopy(d.articleId)).toEqual({ audience: 'public', title: 'Как открыть отчёт' });
  expect(await followUps(d.articleId)).toEqual([
    { number: 2, reviewer_id: second.userId },
    { number: 3, reviewer_id: second.userId },
  ]);
});

test('urgent flag is set only by a publisher and an urgent draft does not publish without follow-up', async () => {
  // Находка B5: автор (уровень 2) срочность своему черновику не ставит; срочная версия без последующей проверки в
  // публичном пространстве не публикуется ни точкой входа, ни запросом в базу.
  const { d } = await published('Прежний текст');
  const author = await member('agent_l1');
  const own = await editPublished(author, d, 'Своя срочная');
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_article_versions set is_urgent = true where version_id = $1`, [own]))).rejects.toMatchObject({ code: '42501' });

  const pub = await publicHelp();
  const attacker = await member('care');
  const v2 = await editPublished(attacker, pub.d, 'Срочно без второго');
  await asActor(pools.app, attacker.actor, (c) => c.query(`update hdk_article_versions set is_urgent = true where version_id = $1`, [v2]));
  expect(await publish(attacker, pub.d, v2)).toEqual({ status: 'not_allowed', reason: 'review' });
  await expect(
    asActor(pools.app, attacker.actor, async (c) => {
      await c.query(`update hdk_article_versions set state = 'superseded' where article_id = $1 and locale = 'ru' and state = 'published'`, [pub.d.articleId]);
      await c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [v2]);
      await c.query(`update hdk_published p set version_id = v.version_id, title = v.title from hdk_article_versions v where v.version_id = $2 and p.article_id = $1 and p.locale = 'ru'`, [pub.d.articleId, v2]);
    }),
  ).rejects.toMatchObject({ code: '42501' });
  expect(await publicCopy(pub.d.articleId)).toEqual({ audience: 'public', title: 'Как открыть отчёт' });
  expect(await versionState(v2)).toBe('draft');
});

test('policy changed after scheduling returns the version to approved and notifies', async () => {
  // Находка B6: правило Справки ужесточили после назначения даты; задача возвращает версию в утверждённые с
  // уведомлением, а не повторяет отказ каждую минуту.
  const { d, author, care } = await publicHelp('Прежний текст');
  const v2 = await editPublished(author, d, 'Плановый текст');
  await approve(author, d, v2, { first: await member('agent_l2', 3, ['help']), final: care });
  expect(await publish(care, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() })).toMatchObject({ status: 'scheduled' });
  await pools.root.query(`update hdk_spaces set approval_policy = jsonb_set(approval_policy, '{steps}', '3') where code = 'help'`);
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 0, stale: 1 });
  expect(await versionState(v2)).toBe('approved');
  expect(await publicCopy(d.articleId)).toEqual({ audience: 'public', title: 'Прежний текст' });
  expect((await audit('kb.schedule_stale')).map((r) => r.diff)).toEqual([expect.objectContaining({ reason: 'not_allowed' })]);
  expect((await notices('kb_schedule_stale')).map((n) => n.user_id)).toEqual([care.userId]);
  expect(await publishDue(SYSTEM, later(32))).toEqual({ published: 0, stale: 0 });
});

test('the publisher of an urgent edit cannot cancel its follow-up review, a manager can with an audit row', async () => {
  // Находка B3 второго прохода (решение 0218): строку follow_up не отменяет ни опубликовавший, ни система; управляющий
  // (уровень 5) отменяет, и база пишет запись в журнал той же транзакцией.
  const { d, publisher } = await published('Прежний текст');
  const second = await member('agent_l1', 3);
  const v2 = await editPublished(publisher, d, 'Исправленный шаг');
  expect(await publish(publisher, d, v2, { urgent: true, followUpReviewerId: second.userId })).toMatchObject({ status: 'published' });
  const cancel = `update hdk_reviews set state = 'cancelled' where version_id = $1 and kind = 'follow_up'`;
  for (const who of [publisher.actor, (await member('agent_l2', 4)).actor, SYSTEM]) {
    await expect(asActor(pools.app, who, (c) => c.query(cancel, [v2]))).rejects.toMatchObject({ code: '42501' });
  }
  expect((await pools.root.query(`select state from hdk_reviews where version_id = $1 and kind = 'follow_up'`, [v2])).rows).toEqual([{ state: 'requested' }]);
  const manager = await member('agent_l2', 5, ['clients']);
  await expect(asActor(pools.app, manager.actor, (c) => c.query(cancel, [v2]))).resolves.toMatchObject({ rowCount: 1 });
  expect((await audit('kb.follow_up_closed')).map((r) => [r.actor_id, r.object_id, r.diff.cancelled])).toEqual([[manager.userId, d.articleId, true]]);
});

test('HDK1 Б1: archive cancels scheduled versions, publish_due does not bring the article back', async () => {
  // Разбор hdk-improve, Б1 (решение 0513): статья в архиве не возвращается системой по дате запланированной версии.
  const { d, publisher } = await published('Прежний текст');
  const v2 = await editPublished(publisher, d, 'Плановый текст');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  const { archiveSolution } = await import('@/modules/hdk/api/publish');
  await archiveSolution(staffCtx(publisher), { number: d.number });
  // Дата снята, а утверждение сброшено (план HDK2, Б13): версия уходит в черновик, прежнее утверждение статью не вернёт.
  expect(await versionState(v2)).toBe('draft');
  expect((await pools.root.query(`select scheduled_at from hdk_article_versions where version_id = $1`, [v2])).rows[0].scheduled_at).toBeNull();
  expect((await audit('kb.schedule_cancelled')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: d.number, version: 2, reason: 'archived' })]);
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 0, stale: 0 });
  expect((await pools.root.query(`select status from hdk_articles where article_id = $1`, [d.articleId])).rows[0].status).toBe('archived');
  expect(await clientTitles()).toEqual([]);
});

test('HDK1 Б1: a scheduled version left on an archived article is not picked by publish_due', async () => {
  // Строка, оставшаяся запланированной до этой правки: задача её пропускает, статья остаётся в архиве.
  const { d, publisher } = await published('Прежний текст');
  const v2 = await editPublished(publisher, d, 'Плановый текст');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  await pools.root.query(`update hdk_articles set status = 'archived', archived_on = now() where article_id = $1`, [d.articleId]);
  await pools.root.query(`delete from hdk_published where article_id = $1`, [d.articleId]);
  expect(await publishDue(SYSTEM, later(31))).toEqual({ published: 0, stale: 0 });
  expect(await versionState(v2)).toBe('scheduled');
  expect(await clientTitles()).toEqual([]);
});

test('HDK1 Б2: manual archive and return clear the archive date, archive_due does not archive again', async () => {
  const { d, publisher } = await published('Прежний текст');
  await scheduleArchive(staffCtx(publisher), { number: d.number, archiveAt: later(60).toISOString() });
  const { archiveSolution } = await import('@/modules/hdk/api/publish');
  await archiveSolution(staffCtx(publisher), { number: d.number });
  expect((await pools.root.query(`select archive_at from hdk_articles where article_id = $1`, [d.articleId])).rows[0].archive_at).toBeNull();
  // Дата, оставшаяся до правки: возврат из архива её снимает.
  await pools.root.query(`update hdk_articles set archive_at = now() + interval '1 hour' where article_id = $1`, [d.articleId]);
  const v2 = await editPublished(publisher, d, 'Вернули');
  expect(await publish(publisher, d, v2)).toMatchObject({ status: 'published' });
  const row = (await pools.root.query(`select status, archive_at, replaced_by_id from hdk_articles where article_id = $1`, [d.articleId])).rows[0];
  expect(row).toEqual({ status: 'active', archive_at: null, replaced_by_id: null });
  expect(await archiveDue({ type: 'system', job: 'kb.archive_due' }, later(61))).toEqual({ archived: 0 });
  expect(await clientTitles()).toEqual(['Вернули']);
});

test('HDK1 К3: сбой публикации по дате пишется событием с кодом без текста, задача завершается ошибкой после пачки', async () => {
  const { d, publisher } = await published('Прежний текст');
  const v2 = await editPublished(publisher, d, 'Новый текст');
  await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
  await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
  const events: { level: string; event: string; fields: Record<string, unknown> }[] = [];
  setLogSinkForTests((level, event, fields) => void events.push({ level, event, fields: (fields ?? {}) as Record<string, unknown> }));
  // Сбой не из списка отказов базы (не 42501, 23xxx, 55P03): исключение в триггере копии с текстом.
  await pools.root.query(`create or replace function public.hdk1_fail() returns trigger language plpgsql as $$ begin raise exception 'секретный текст'; end $$`);
  await pools.root.query(`create trigger hdk1_fail before insert or update on hdk_published for each row execute function public.hdk1_fail()`);
  try {
    await expect(publishDue(SYSTEM, later(31))).rejects.toThrow(/не опубликовано 1 из 1/);
  } finally {
    await pools.root.query(`drop trigger hdk1_fail on hdk_published`);
    await pools.root.query(`drop function public.hdk1_fail()`);
    setLogSinkForTests(null);
  }
  expect(await versionState(v2)).toBe('scheduled');
  expect(events.filter((e) => e.event === 'kb.publish_due_failed')).toEqual([{ level: 'error', event: 'kb.publish_due_failed', fields: { articleNumber: d.number, code: 'P0001' } }]);
  expect(JSON.stringify(events)).not.toContain('секретный');
});

// План HDK2, К19: версия, публикация которой падает не отказом базы, а сбоем, не повторяется ежеминутно без конца.
// Неудачи считает строка версии; на третьей версия возвращается в утверждённые с уведомлением назначившему дату.
const DUE_TRIGGER = 'hdk2_publish_due_fail';
afterEach(async () => {
  await pools.root.query(`drop trigger if exists ${DUE_TRIGGER} on hdk_published`);
  await pools.root.query(`drop function if exists app.${DUE_TRIGGER}()`);
});

test('HDK2 К19: версия падает трижды и уходит в утверждённые с уведомлением, остальные публикуются', async () => {
  setLogSinkForTests(() => undefined);
  try {
    const { d, publisher } = await published('Прежний текст');
    const v2 = await editPublished(publisher, d, 'Падающий текст');
    await approve(publisher, d, v2, { first: await member('agent_l1', 3) });
    await publish(publisher, d, v2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
    const other = await published('Другая статья');
    const o2 = await editPublished(other.publisher, other.d, 'Другая плановая');
    await approve(other.publisher, other.d, o2, { first: await member('agent_l1', 3) });
    await publish(other.publisher, other.d, o2, { mode: 'schedule', scheduledAt: later(30).toISOString() });
    await pools.root.query(
      `create function app.${DUE_TRIGGER}() returns trigger language plpgsql as $$
       begin
         if new.article_id = '${d.articleId}' then raise exception 'hdk2: сбой публикации для теста'; end if;
         return new;
       end $$`,
    );
    await pools.root.query(`create trigger ${DUE_TRIGGER} before insert or update on hdk_published for each row execute function app.${DUE_TRIGGER}()`);
    await expect(publishDue(SYSTEM, later(31))).rejects.toThrow(/не опубликовано 1/);
    expect(await versionState(o2)).toBe('published');
    await expect(publishDue(SYSTEM, later(32))).rejects.toThrow(/не опубликовано 1/);
    expect(await versionState(v2)).toBe('scheduled');
    await expect(publishDue(SYSTEM, later(33))).rejects.toThrow(/не опубликовано 1/);
    expect(await versionState(v2)).toBe('approved');
    expect((await audit('kb.schedule_stale')).map((r) => r.diff)).toEqual([expect.objectContaining({ number: d.number, reason: 'failed' })]);
    expect((await notices('kb_schedule_stale')).map((n) => n.user_id)).toEqual([publisher.userId]);
    expect((await pools.root.query(`select publish_failures from hdk_article_versions where version_id = $1`, [v2])).rows[0].publish_failures).toBe(0);
    // Следующая минута чистая: версии в очереди нет.
    expect(await publishDue(SYSTEM, later(34))).toEqual({ published: 0, stale: 0 });
  } finally {
    setLogSinkForTests(null);
  }
});
