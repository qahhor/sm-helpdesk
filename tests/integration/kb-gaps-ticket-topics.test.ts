import { beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { collectGaps, gapSources, listGaps, setGapStatus } from '@/modules/hdk/api/gaps';
import { logSearch } from '@/modules/hdk/api/search-log';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Пробелы в знаниях: темы из заголовков обращений (веха K4, решение 0234, п. 22). Источники ticket и ai_handoff это
// заголовок обращения после маски данных; маска не снимает имена людей и компаний, написанные словами. Такие темы видит
// только сотрудник, которому открыто чтение обращений (app.is_internal(), как политика hdt_tickets_internal_select),
// а не любой с уровнем 2 в базе знаний. По ТЗ (раздел ролей) обращения читает каждая роль сотрудника, включая product,
// поэтому каждая видит все три источника. Без уровня 2 источников нет.

let f: Fixture;
const SYSTEM: SystemActor = { type: 'system', job: 'kb.gaps' };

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

test('product reads tickets and therefore sees ticket topics; changes are audited', async () => {
  // Роль product с уровнем 3 во всех пространствах: обращения читает (ТЗ, роли), поэтому темы из них видит и меняет.
  const ctx = staffCtx(await member('product', 3));
  expect(await gapSources(ctx)).toEqual(['search', 'ticket', 'ai_handoff']);
  expect(sourcesOf(await listGaps(ctx, {}))).toEqual(['ai_handoff', 'search', 'ticket']);
  const ticketGap = (await pools.root.query(`select gap_id from hdk_gaps where source = 'ticket'`)).rows[0].gap_id as string;
  await setGapStatus(ctx, { gapId: ticketGap, status: 'closed' });
  expect(await audit('kb.gap_status_changed')).toHaveLength(1);
});

test('level 2 staff of the support lines sees all three sources', async () => {
  for (const role of ['agent_l1', 'agent_l2', 'care'] as const) {
    const ctx = staffCtx(await member(role, 2, ['clients']));
    expect(await gapSources(ctx), role).toEqual(['search', 'ticket', 'ai_handoff']);
    expect(sourcesOf(await listGaps(ctx, {})), role).toEqual(['ai_handoff', 'search', 'ticket']);
  }
  // Администратор: уровень 5 везде.
  expect(sourcesOf(await listGaps(staffCtx(f.adminStaff), {}))).toEqual(['ai_handoff', 'search', 'ticket']);
  // Без уровня 2 источников нет вовсе.
  expect(await gapSources(staffCtx(await member('agent_l1', 1)))).toEqual([]);
});
