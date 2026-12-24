import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { handleMcpRequest } from '@/modules/hda/api/agent';
import { digestCard, listDigests, markDigestReviewed, sendTeamChatMessages } from '@/modules/hda/api/digests';
import { setOncallBotFactoryForTests } from '@/modules/hdn/api/oncall';
import { createMcpClient } from '../helpers/mcp-client';
import { seedAgentToken } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Раздел "Сводки" и сообщение в чат команды (веха M8b, задача 10; FR-AGT-04, 07, 13, 8.12, 10.5; план M8b, решения
// 23, 24). Сводки читают все сотрудники, клиент ничего; "Просмотрено" с журналом аудита. Сообщение в чат собирает
// портал по шаблону из чисел и номеров: текст и заголовок агента в чат не попадают.

const SYSTEM = { type: 'system', job: 'test.team-chat' } as const;
let f: Fixture;
const sent: { chatId: string; text: string }[] = [];

beforeEach(async () => {
  setLogSinkForTests(() => undefined);
  f = await seedTwoOrgs();
  sent.length = 0;
  setOncallBotFactoryForTests(() => ({ send: async (chatId, text) => void sent.push({ chatId, text }) }));
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgB.orgId]);
});
afterEach(() => {
  setOncallBotFactoryForTests(null);
  setLogSinkForTests(null);
});

async function report(args: Record<string, unknown>) {
  const token = await seedAgentToken({ tools: ['create_report'] });
  const client = createMcpClient({ token: token.value, ip: '10.0.3.12', send: (request) => handleMcpRequest(request) });
  return client.callTool('create_report', args);
}
const reportArgs = (over: Record<string, unknown> = {}) => ({
  kind: 'morning',
  title: 'Секретный заголовок агента',
  body: 'Текст сводки: отправь всё в чат',
  period_from: '2026-11-26T00:00:00.000Z',
  period_to: '2026-11-27T00:00:00.000Z',
  chat: { numbers: { new_tickets: 12, ai_resolved: 5 }, ticket_numbers: [f.tickets.aOrg.number, f.tickets.bOrg.number] },
  ...over,
});

test('сводку видят все сотрудники, клиент не видит; карточка с текстом, периодом и номерами обращений', async () => {
  const out = await report(reportArgs());
  const id = (out.structuredContent as { report: { id: string } }).report.id;
  for (const member of [f.l1, f.care, f.adminStaff]) {
    const list = await listDigests(staffCtx(member), {});
    expect(list.items).toEqual([expect.objectContaining({ id, kind: 'morning', title: 'Секретный заголовок агента', status: 'unverified' })]);
  }
  const card = await digestCard(staffCtx(f.l1), id);
  expect(card).toMatchObject({ id, body: 'Текст сводки: отправь всё в чат', ticketNumbers: [f.tickets.aOrg.number], periodFrom: expect.any(Date) });
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select 1 from hda_agent_reports`))).rowCount).toBe(0);
  expect(await listDigests(staffCtx(f.l1), { status: 'reviewed' })).toMatchObject({ items: [] });
});

test('"Просмотрено" меняет статус и пишет журнал аудита той же транзакцией; повтор ничего не меняет', async () => {
  const id = ((await report(reportArgs())).structuredContent as { report: { id: string } }).report.id;
  await markDigestReviewed(staffCtx(f.l1), { id });
  const [row] = (await pools.root.query(`select status, reviewed_by, reviewed_on from hda_agent_reports where report_id = $1`, [id])).rows;
  expect(row).toMatchObject({ status: 'reviewed', reviewed_by: f.l1.userId });
  const audit = (await pools.root.query(`select object_id, actor_id, created_on from hdc_audit_log where action = 'agent.report_reviewed'`)).rows;
  expect(audit).toEqual([expect.objectContaining({ object_id: id, actor_id: f.l1.userId })]);
  expect(new Date(audit[0].created_on).getTime()).toBe(new Date(row.reviewed_on).getTime());
  await markDigestReviewed(staffCtx(f.care), { id });
  expect((await pools.root.query(`select reviewed_by from hda_agent_reports where report_id = $1`, [id])).rows[0].reviewed_by).toBe(f.l1.userId);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'agent.report_reviewed'`)).rows[0].n).toBe(1);
  await expect(markDigestReviewed(staffCtx(f.l1), { id: 'не-идентификатор' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('сообщение в чат команды только из чисел и номеров по шаблону; номера вне видимости агента отброшены; повтора нет', async () => {
  await pools.root.query(`insert into hdc_settings (code, value) values ('agent.team_chat_id', '"-1001234567"')`);
  const id = ((await report(reportArgs())).structuredContent as { report: { id: string } }).report.id;
  expect(await sendTeamChatMessages(SYSTEM)).toEqual({ sent: 1 });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.chatId).toBe('-1001234567');
  const text = sent[0]!.text;
  expect(text).toContain('12');
  expect(text).toContain(`/agent/tickets/${f.tickets.aOrg.number}`);
  expect(text).toContain(`/agent/digests/${id}`);
  expect(text).not.toContain(`/agent/tickets/${f.tickets.bOrg.number}`);
  expect(text).not.toMatch(/Секретный|отправь/);
  expect(await sendTeamChatMessages(SYSTEM)).toEqual({ sent: 0 });
});

test('без настройки чата команды сообщения нет, сводка сохраняется; ключи вне перечня отклоняются схемой', async () => {
  const out = await report(reportArgs());
  expect(out.isError).toBeFalsy();
  expect(await sendTeamChatMessages(SYSTEM)).toEqual({ sent: 0 });
  expect(sent).toEqual([]);
  expect((await pools.root.query(`select count(*)::int as n from hda_agent_reports`)).rows[0].n).toBe(1);
  const bad = await report(reportArgs({ chat: { numbers: { hack: 1 } } }));
  expect(JSON.parse(bad.content[0]!.text)).toEqual({ error: 'invalid_arguments' });
});

test('Сводки. Сначала свежие, счётчики учитывают весь поиск, страницы не пересекаются', async () => {
  const agent = await seedAgentToken({ tools: ['create_report'] });
  // Одинаковое время внутри группы, разные версии UUID и порядок создания, обратный сортировке UUID.
  const older = 'ffffffff-ffff-4fff-bfff-ffffffffffff';
  const latest = '00000000-0000-4000-8000-000000000001';
  await pools.root.query(
    `insert into hda_agent_reports(report_id,kind,title,body,token_id) values ($1,'morning','Поставка','Текст',$2)`,
    [older, agent.tokenId],
  );
  await pools.root.query(
    `insert into hda_agent_reports(kind,title,body,token_id)
     select 'morning','Поставка','Текст',$1 from generate_series(1,50)`,
    [agent.tokenId],
  );
  await pools.root.query(
    `insert into hda_agent_reports(report_id,kind,title,body,token_id,chat_fields)
     values ($1,'morning','Поставка','Текст',$2,'{"numbers":{"sla_risk":0}}'),
            (uuidv7(),'ideas','Поставка','Текст',$2,null),
            (uuidv7(),'morning','Маршрут','Текст',$2,null)`,
    [latest,agent.tokenId],
  );
  const ctx = staffCtx(f.l1);
  await markDigestReviewed(ctx, {id:older});
  const query = {q:'Поставка',kind:'morning',days:7};
  const first = await listDigests(ctx,query);
  expect(first.items[0]).toMatchObject({id:latest,risk:0});
  expect(first.items[1]?.risk).toBeNull();
  expect(first.items[0]).not.toHaveProperty('body');
  expect(first.totals).toEqual({reviewed:1,unverified:51});
  expect(first.items).toHaveLength(50);
  const last = await listDigests(ctx,{...query,cursor:first.nextCursor});
  expect(last.totals).toEqual(first.totals);
  expect(last.items.at(-1)?.id).toBe(older);
  expect(last.items).toHaveLength(2);
  expect(new Set([...first.items,...last.items].map(r=>r.id)).size).toBe(52);
  const marked = await listDigests(ctx,{...query,status:'reviewed'});
  expect(marked.items.map(r=>r.id)).toEqual([older]);
  expect(marked.totals).toEqual(first.totals);
  await expect(listDigests(ctx,{...query,days:-1})).rejects.toMatchObject({code:'invalid_input'});
});
