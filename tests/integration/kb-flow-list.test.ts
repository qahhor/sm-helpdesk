import { afterEach, beforeEach, expect, test } from 'vitest';
import { submitForReview } from '@/modules/hdk/api/approval';
import { listSolutions } from '@/modules/hdk/api/editor';
import { listKbArticles } from '@/modules/hdk/api/kb-list';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { approve, draft, editPublished, member, publish, revisionOf } from './helpers/kb-flow';

// Веха K2, задача 7, поток Д (ТЗ 18.9 "Список статей", строки 4518-4532: столбцы "Состояние" и "Проверена до", фильтр
// "Требуют проверки"; KB-20, KB-21): состояние согласования версии языка оригинала и срок актуальности в списке
// /agent/kb и в списке решений одним правилом core/flow-list.ts.

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`fl-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

test('lists show the flow state of the original version and verified until', async () => {
  const author = await member('agent_l1');
  const publisher = await member('agent_l2');
  const reviewer = await member('agent_l2');
  const plain = await draft(author, moduleId, 'clients', 'Черновик без проверки');
  const sent = await draft(author, moduleId, 'clients', 'Ушла на проверку');
  const submitted = await submitForReview(staffCtx(author), { number: sent.number, locale: 'ru', versionId: sent.versionId, revision: await revisionOf(sent.versionId), reviewerId: reviewer.userId });
  expect(submitted.status).toBe('in_review');
  const cleared = await draft(author, moduleId, 'clients', 'Утверждена');
  await approve(author, cleared, cleared.versionId, { first: reviewer });
  const live = await draft(author, moduleId, 'clients', 'Опубликована');
  await publish(publisher, live, live.versionId);
  // Черновик поверх опубликованной: состояние остаётся "опубликована", правка видна отдельной меткой.
  const edited = await draft(author, moduleId, 'clients', 'Правится');
  await publish(publisher, edited, edited.versionId);
  await editPublished(author, edited, 'Правится: новые шаги');

  const kb = new Map((await listKbArticles(staffCtx(author))).map((row) => [row.number, row]));
  expect(kb.get(plain.number)).toMatchObject({ flowState: 'draft', hasDraft: true, verifiedUntil: null, verificationReason: null });
  expect(kb.get(sent.number)).toMatchObject({ flowState: 'in_review', title: 'Ушла на проверку', verifiedUntil: null });
  expect(kb.get(cleared.number)).toMatchObject({ flowState: 'approved', title: 'Утверждена' });
  expect(kb.get(live.number)).toMatchObject({ flowState: 'published', hasDraft: false, verificationReason: null });
  expect(kb.get(live.number)!.verifiedUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(kb.get(edited.number)).toMatchObject({ flowState: 'published', hasDraft: true });

  const filtered = async (state: string) => (await listKbArticles(staffCtx(author), { state })).map((r) => r.number);
  expect(await filtered('in_review')).toEqual([sent.number]);
  expect(await filtered('approved')).toEqual([cleared.number]);
  expect(await filtered('draft')).toEqual([plain.number]);
  expect((await filtered('published')).sort()).toEqual([live.number, edited.number].sort());
  expect(await filtered('changes')).toEqual([edited.number]);
  expect(await filtered('archived')).toEqual([]);
  await expect(filtered('bad')).rejects.toMatchObject({ code: 'invalid_input' });
  const solutions = new Map((await listSolutions(staffCtx(author), {})).map((row) => [row.number, row]));
  expect(solutions.get(sent.number)).toMatchObject({ flowState: 'in_review', verifiedUntil: null });
  expect(solutions.get(live.number)).toMatchObject({ flowState: 'published', verifiedUntil: kb.get(live.number)!.verifiedUntil, verificationReason: null });
});

test('needs verification filter shows only marked active articles in both lists', async () => {
  const author = await member('agent_l1');
  const publisher = await member('agent_l2');
  const marked = await draft(author, moduleId, 'clients', 'Срок проверки истёк');
  await publish(publisher, marked, marked.versionId);
  const fresh = await draft(author, moduleId, 'clients', 'Свежая');
  await publish(publisher, fresh, fresh.versionId);
  const archived = await draft(author, moduleId, 'clients', 'В архиве с пометкой');
  await publish(publisher, archived, archived.versionId);
  await pools.root.query(`update hdk_articles set verified_until = current_date - 1, needs_review_reason = 'expired', needs_review_since = now() where article_id = any($1::uuid[])`, [[marked.articleId, archived.articleId]]);
  await archiveSolution(staffCtx(publisher), { number: archived.number });

  const kb = await listKbArticles(staffCtx(author), { needsVerification: true });
  expect(kb.map((row) => row.number)).toEqual([marked.number]);
  expect(kb[0]).toMatchObject({ flowState: 'published', verificationReason: 'expired', verifiedExpired: true });
  const solutions = await listSolutions(staffCtx(author), { verification: true });
  expect(solutions.map((row) => row.number)).toEqual([marked.number]);
  expect(solutions[0]).toMatchObject({ verificationReason: 'expired' });
  expect((await listKbArticles(staffCtx(author))).find((row) => row.number === fresh.number)).toMatchObject({ verificationReason: null });
  // Флаг только логический: строка вместо него отклоняется схемой.
  await expect(listKbArticles(staffCtx(author), { needsVerification: 'yes' })).rejects.toMatchObject({ code: 'invalid_input' });
});
