import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { articleByNumberTx } from '@/modules/hdk/core/editor';
import { cancelScheduleTx, closeFollowUpTx, followUpCandidatesTx, followUpReviewerOkTx, scheduleTx } from '@/modules/hdk/core/publish-modes';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { pools } from './helpers/db';
import { draft, editPublished, member, publish, revisionOf, versionState } from './helpers/kb-flow';

// HDK1 К11: ветви отказа режимов публикации (core/publish-modes.ts), которых не касаются сценарии kb-publish-flow:
// отбор второго сотрудника срочной правки, отложенная публикация не утверждённой и устаревшей версии, отмена даты у
// версии без даты, закрытие последующей проверки чужой, не той и уже закрытой задачи.

const later = () => new Date(Date.now() + 60 * 60_000);

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
});
afterEach(() => setJobQueueForTests(null));

const article = (who: { actor: Parameters<typeof withActor>[0] }, number: number) => withActor(who.actor, async (tx) => (await articleByNumberTx(tx, number))!);

test('второй сотрудник срочной правки: уровень рецензента, не сам публикующий, только идентификаторы', async () => {
  const publisher = await member('agent_l2');
  const reviewer = await member('agent_l1', 3);
  const author = await member('agent_l1', 2);
  const d = await draft(publisher, moduleId, 'clients');
  const row = await article(publisher, d.number);
  const picked = await withActor(publisher.actor, (tx) =>
    followUpCandidatesTx(tx, row, { candidates: [publisher.userId, reviewer.userId, reviewer.userId, author.userId, 'не-идентификатор'], userId: publisher.userId }),
  );
  expect([...picked]).toEqual([reviewer.userId]);
  expect(await withActor(publisher.actor, (tx) => followUpCandidatesTx(tx, row, { candidates: [publisher.userId], userId: publisher.userId }))).toEqual(new Set());
  expect(await withActor(publisher.actor, (tx) => followUpReviewerOkTx(tx, row, { followUpReviewerId: reviewer.userId, userId: publisher.userId }))).toBe(true);
  expect(await withActor(publisher.actor, (tx) => followUpReviewerOkTx(tx, row, { followUpReviewerId: author.userId, userId: publisher.userId }))).toBe(false);
  expect(await withActor(publisher.actor, (tx) => followUpReviewerOkTx(tx, row, { followUpReviewerId: publisher.userId, userId: publisher.userId }))).toBe(false);
});

test('отложенная публикация: чужая версия, черновик и устаревшая ревизия не планируются', async () => {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients');
  const row = await article(publisher, d.number);
  const base = { locale: 'ru' as const, scheduledAt: later(), confirmFindings: true, allowedDomains: [] };
  const revision = await revisionOf(d.versionId);
  expect(await withActor(publisher.actor, (tx) => scheduleTx(tx, row, { ...base, versionId: '00000000-0000-4000-8000-000000000000', revision }))).toEqual({ status: 'not_found' });
  // Черновик не утверждён: дату ставить нельзя.
  expect(await withActor(publisher.actor, (tx) => scheduleTx(tx, row, { ...base, versionId: d.versionId, revision }))).toEqual({ status: 'conflict' });
  expect(await withActor(publisher.actor, (tx) => scheduleTx(tx, row, { ...base, versionId: d.versionId, revision: '2000-01-01 00:00:00+00' }))).toEqual({ status: 'conflict' });
  expect(await versionState(d.versionId)).toBe('draft');
});

test('отмена даты у версии без даты: конфликт без записи в журнал', async () => {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients');
  const row = await article(publisher, d.number);
  expect(await withActor(publisher.actor, (tx) => cancelScheduleTx(tx, row, { locale: 'ru', versionId: d.versionId }))).toBe('conflict');
  expect(await withActor(publisher.actor, (tx) => cancelScheduleTx(tx, row, { locale: 'ru', versionId: '00000000-0000-4000-8000-000000000000' }))).toBe('conflict');
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'kb.schedule_cancelled'`)).rows).toEqual([]);
  expect(await versionState(d.versionId)).toBe('draft');
});

test('последующая проверка: нет задачи, не та задача, чужая и уже закрытая', async () => {
  const publisher = await member('agent_l2');
  const second = await member('agent_l1', 3);
  const d = await draft(publisher, moduleId, 'clients');
  expect(await publish(publisher, d, d.versionId)).toMatchObject({ status: 'published' });
  const v2 = await editPublished(publisher, d, 'Исправленный шаг');
  expect(await publish(publisher, d, v2, { urgent: true, followUpReviewerId: second.userId })).toMatchObject({ status: 'published' });
  const reviewId = (await pools.root.query(`select review_id from hdk_reviews where version_id = $1 and kind = 'follow_up'`, [v2])).rows[0].review_id as string;
  const selfReview = (await pools.root.query(`select review_id from hdk_reviews where kind <> 'follow_up' limit 1`)).rows[0]?.review_id as string | undefined;
  const close = (who: typeof second, id: string) => withActor(who.actor, (tx) => closeFollowUpTx(tx, { reviewId: id, userId: who.userId }));
  expect(await close(second, '00000000-0000-4000-8000-000000000000')).toBe('not_found');
  if (selfReview) expect(await close(publisher, selfReview)).toBe('not_found');
  expect(await close(publisher, reviewId)).toBe('not_reviewer');
  expect(await close(second, reviewId)).toBe('closed');
  expect(await close(second, reviewId)).toBe('conflict');
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'kb.follow_up_closed'`)).rows[0].n).toBe(1);
});
