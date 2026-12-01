import { beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { collectGaps, draftFromGap, gapSources, listGaps, setGapStatus } from '@/modules/hdk/api/gaps';
import { logSearch } from '@/modules/hdk/api/search-log';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Пробелы в знаниях: темы из заголовков обращений (веха K4, решение координатора, записано в 0234). Источники ticket и
// ai_handoff это заголовок обращения после маски данных; маска не снимает имена людей и компаний, написанные словами.
// Такие темы видит только сотрудник, который ведёт обращения (app.staff_can_write_tickets: agent_l1, agent_l2, care,
// admin), а не любой с уровнем 2 в базе знаний. Темы поиска видит каждый с уровнем 2, как раньше (0235). Правило
// держит модуль hdk (api/gaps.ts): список, смена состояния и черновик из темы. Политика hdk_gaps его пока не держит:
// миграция после 0206 вне диапазона потока А (решение 0234).

let f: Fixture;
const SYSTEM: SystemActor = { type: 'system', job: 'kb.gaps' };
const doc = { version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'gaptick01' }, content: [{ type: 'text' as const, text: 'Что произошло' }] }] };

beforeEach(async () => {
  f = await seedTwoOrgs();
  const moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса"}') returning module_id`, [`gt-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_suggest_misses`);
  await logSearch({ text: 'печать ценников на полку', locale: 'ru', actorKind: 'public', zone: 'site', resultsCount: 0 });
  // Обращение решено без решения: заголовок с именем человека и компании, которые маска не снимает.
  await pools.root.query(`update hdt_tickets set title = 'Ирина из ООО Ромашка не может закрыть смену', status = 'resolved', resolved_on = now(), resolution_type = 'solved', module_id = $2 where ticket_id = $1`, [f.tickets.aOrg.ticketId, moduleId]);
  // Помощник первой линии передал другое обращение: нет решения.
  await pools.root.query(`update hdt_tickets set title = 'Азиз Каримов не видит остатки' where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, ticket_id, decision, handoff_reason) values ($1, 'first_line', 'stub-model', 'ok', $2, 'handoff', 'no_solution')`, [f.orgA.orgId, f.tickets.aMine.ticketId]);
  expect(await collectGaps(SYSTEM)).toEqual({ search: 1, ticket: 1, aiHandoff: 1 });
});

const sourcesOf = (rows: { source: string }[]) => rows.map((r) => r.source).sort();

test('level 2 without the right to work tickets sees search topics only; ticket topics are not listed, read or changed', async () => {
  // Роль product с уровнем 3 во всех пространствах: читает и меняет состояние тем, но обращения не ведёт.
  const product = await member('product', 3);
  const ctx = staffCtx(product);
  expect(await gapSources(ctx)).toEqual(['search']);
  expect(sourcesOf(await listGaps(ctx, {}))).toEqual(['search']);
  expect(await listGaps(ctx, { source: 'ticket' })).toEqual([]);
  expect(await listGaps(ctx, { source: 'ai_handoff' })).toEqual([]);
  const hidden = (await pools.root.query(`select gap_id, source from hdk_gaps where source <> 'search' order by source`)).rows as { gap_id: string; source: string }[];
  expect(hidden.map((r) => r.source)).toEqual(['ai_handoff', 'ticket']);
  for (const { gap_id: gapId } of hidden) {
    await expect(setGapStatus(ctx, { gapId, status: 'closed' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(draftFromGap(ctx, { gapId, noteLead: 'Запросы без ответа:', doc })).rejects.toMatchObject({ code: 'not_found' });
  }
  expect((await pools.root.query(`select status, article_id from hdk_gaps where source <> 'search'`)).rows).toEqual([{ status: 'open', article_id: null }, { status: 'open', article_id: null }]);
  expect(await audit('kb.gap_status_changed')).toEqual([]);
  // Тема поиска у того же сотрудника меняется как раньше.
  const searchGap = (await pools.root.query(`select gap_id from hdk_gaps where source = 'search'`)).rows[0].gap_id as string;
  await setGapStatus(ctx, { gapId: searchGap, status: 'closed' });
  expect(await audit('kb.gap_status_changed')).toHaveLength(1);
});

test('level 2 staff who works tickets sees all three sources', async () => {
  for (const role of ['agent_l1', 'agent_l2', 'care'] as const) {
    const ctx = staffCtx(await member(role, 2, ['clients']));
    expect(await gapSources(ctx), role).toEqual(['search', 'ticket', 'ai_handoff']);
    expect(sourcesOf(await listGaps(ctx, {})), role).toEqual(['ai_handoff', 'search', 'ticket']);
  }
  // Администратор: уровень 5 везде и ведёт обращения.
  expect(sourcesOf(await listGaps(staffCtx(f.adminStaff), {}))).toEqual(['ai_handoff', 'search', 'ticket']);
  // Без уровня 2 источников нет вовсе.
  expect(await gapSources(staffCtx(await member('agent_l1', 1)))).toEqual([]);
});
