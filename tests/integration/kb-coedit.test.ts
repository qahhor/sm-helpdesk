import { afterEach, beforeEach, expect, test } from 'vitest';
import { baseHashes } from '@/modules/hdk/coedit-merge';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { draftPresence, leaveDraft } from '@/modules/hdk/api/coedit';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Правка статьи вдвоём (план EXT1-4, шаг 4c, KX-5; решение 0346). Первый автор держит блокировку статьи, второй
// входит соавтором (сигнал присутствия) и правит другие блоки: оба изменения сохранены. Блок, занятый другим, не
// меняется; один и тот же блок, изменённый обоими, даёт конфликт с его идентификатором, ничего не затирается. Без
// строки соавтора запись по-прежнему отклоняет база (55P03).

let f: Fixture;
let second: Awaited<ReturnType<typeof staffWithRole>>;
const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const doc = (a: string, b: string) => ({ version: 1 as const, blocks: [p('pblocka001', a), p('pblockb001', b)] });
const fields = { summary: 'Ответ в одном предложении.', changeNote: '', productVersion: null };

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  second = await staffWithRole('agent_l1');
});
afterEach(() => setJobQueueForTests(null));

const holder = () => staffCtx(f.l1);
const other = () => staffCtx(second);

async function heldDraft() {
  const created = await createDraftArticle(holder(), { summary: fields.summary, locale: 'ru', title: 'Касса', audience: 'clients', doc: doc('Первый', 'Второй') });
  const s = (await solutionEditorState(holder(), { number: created.number, locale: 'ru' }))!;
  const saved = await saveSolutionDraft(holder(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Касса', doc: doc('Первый', 'Второй') });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  const base = { title: 'Касса', doc: doc('Первый', 'Второй'), fields };
  return { ...created, versionId: s.current.versionId, revision: saved.revision, hashes: baseHashes(base) };
}

test('two authors edit different blocks of one article, both changes are kept', async () => {
  const a = await heldDraft();
  // Без входа соавтором второй по-прежнему видит "занято".
  expect(await saveSolutionDraft(other(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Первый', 'Борис'), baseHashes: a.hashes })).toMatchObject({ status: 'locked' });

  const joined = await draftPresence(other(), { number: a.number, locale: 'ru', blockId: 'pblockb001', knownRevision: a.revision, mode: 'join' });
  expect(joined.claim).toEqual({ status: 'ok' });
  await draftPresence(holder(), { number: a.number, locale: 'ru', blockId: 'pblocka001', knownRevision: a.revision, mode: 'edit' });

  // Первый правит блок A, второй от той же основы блок B: второй сливается, а не получает конфликт.
  const first = await saveSolutionDraft(holder(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Анна', 'Второй'), baseHashes: a.hashes });
  expect(first.status).toBe('saved');
  const merged = await saveSolutionDraft(other(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Первый', 'Борис'), baseHashes: a.hashes });
  expect(merged.status).toBe('saved');
  if (merged.status !== 'saved') return;
  expect(merged.merged?.doc.blocks.map((b) => (b as ReturnType<typeof p>).content[0]!.text)).toEqual(['Анна', 'Борис']);
  const stored = (await solutionEditorState(holder(), { number: a.number, locale: 'ru' }))!;
  expect(stored.current.doc.blocks.map((b) => (b as ReturnType<typeof p>).content[0]!.text)).toEqual(['Анна', 'Борис']);

  // Первый узнаёт о правке второго сигналом: свежий черновик приходит, если его ревизия устарела.
  const seen = await draftPresence(holder(), { number: a.number, locale: 'ru', blockId: 'pblocka001', knownRevision: first.status === 'saved' ? first.revision : null, mode: 'edit' });
  expect(seen.draft?.revision).toBe(merged.revision);
  expect(seen.editors.map((e) => [e.name, e.blockId, e.mine])).toEqual(
    expect.arrayContaining([
      [f.l1.name, 'pblocka001', true],
      [second.name, 'pblockb001', false],
    ]),
  );
});

test('a block held by another author is not changed, a block changed by both is a conflict', async () => {
  const a = await heldDraft();
  await draftPresence(holder(), { number: a.number, locale: 'ru', blockId: 'pblocka001', knownRevision: null, mode: 'edit' });
  // Блок A занят первым: второй его не занимает и не меняет.
  const busy = await draftPresence(other(), { number: a.number, locale: 'ru', blockId: 'pblocka001', knownRevision: null, mode: 'join' });
  expect(busy.claim).toEqual({ status: 'busy', name: f.l1.name });
  expect(await saveSolutionDraft(other(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Борис в чужом', 'Второй'), baseHashes: a.hashes })).toEqual({
    status: 'blockConflict',
    blocks: ['pblocka001'],
  });

  // Один блок изменили оба (первый освободил его, сохранив): конфликт у второго, правка первого цела.
  await draftPresence(holder(), { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'edit' });
  await saveSolutionDraft(holder(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Первый', 'Анна во втором'), baseHashes: a.hashes });
  expect(await saveSolutionDraft(other(), { number: a.number, locale: 'ru', versionId: a.versionId, revision: a.revision, title: 'Касса', doc: doc('Первый', 'Борис во втором'), baseHashes: a.hashes })).toEqual({
    status: 'blockConflict',
    blocks: ['pblockb001'],
  });
  const stored = (await solutionEditorState(holder(), { number: a.number, locale: 'ru' }))!;
  expect((stored.current.doc.blocks[1] as ReturnType<typeof p>).content[0]!.text).toBe('Анна во втором');
});

test('the database lets a live co-author write and refuses after the row expires or is left', async () => {
  const a = await heldDraft();
  const ctx = other();
  await draftPresence(ctx, { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'join' });
  await asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set title = 'Соавтор' where version_id = $1`, [a.versionId]));
  await pools.root.query(`update hdk_draft_editors set expires_at = now() - interval '1 second', seen_on = now() - interval '2 minutes' where user_id = $1`, [second.userId]);
  await expect(asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set title = 'После срока' where version_id = $1`, [a.versionId]))).rejects.toMatchObject({ code: '55P03' });
  await draftPresence(ctx, { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'join' });
  await leaveDraft(ctx, { number: a.number, locale: 'ru' });
  await expect(asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set title = 'После выхода' where version_id = $1`, [a.versionId]))).rejects.toMatchObject({ code: '55P03' });
  // Строка держателя без "Править вместе" права писать не даёт: потерявший блокировку не пишет.
  await draftPresence(ctx, { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'edit' });
  await expect(asActor(pools.app, ctx.actor, (c) => c.query(`update hdk_article_versions set title = 'Без соавторства' where version_id = $1`, [a.versionId]))).rejects.toMatchObject({ code: '55P03' });
  // Чужую строку соавтора не завести и не продлить.
  await expect(
    asActor(pools.app, ctx.actor, (c) => c.query(`insert into hdk_draft_editors (article_id, locale, user_id, expires_at) select article_id, 'ru', $2, now() + interval '1 minute' from hdk_article_versions where version_id = $1`, [a.versionId, f.l1.userId])),
  ).rejects.toMatchObject({ code: '42501' });
});

test('a reader may look who is in the article but may not join', async () => {
  const a = await heldDraft();
  const reader = await staffWithRole('agent_l1');
  await pools.root.query(`update hdk_space_members set level = 1 where user_id = $1`, [reader.userId]);
  const space = (await pools.root.query(`select space_id from hdk_articles where number = $1`, [a.number])).rows[0].space_id;
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 1) on conflict (space_id, user_id) do update set level = 1`, [space, reader.userId]);
  await expect(draftPresence(staffCtx(reader), { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'join' })).rejects.toMatchObject({ code: 'forbidden' });
  const look = await draftPresence(staffCtx(reader), { number: a.number, locale: 'ru', blockId: null, knownRevision: null, mode: 'look' });
  expect(look.claim).toEqual({ status: 'none' });
});

test('HDK2 М17: сигнал с актуальной ревизией не читает документы версий; устаревшая ревизия получает черновик', async () => {
  const a = await heldDraft();
  const reads = (queries: { text: string }[]) => queries.filter((q) => /hdk_article_versions/.test(q.text) && /"doc"/.test(q.text)).length;
  const same = await captureQueries(() => draftPresence(holder(), { number: a.number, locale: 'ru', blockId: null, knownRevision: a.revision, mode: 'edit' }));
  expect(same.result.draft).toBeNull();
  expect(reads(same.queries)).toBe(0);
  const stale = await captureQueries(() => draftPresence(holder(), { number: a.number, locale: 'ru', blockId: null, knownRevision: 'old', mode: 'edit' }));
  expect(stale.result.draft).toMatchObject({ versionId: a.versionId, revision: a.revision, title: 'Касса' });
  expect(reads(stale.queries)).toBe(1);
});
