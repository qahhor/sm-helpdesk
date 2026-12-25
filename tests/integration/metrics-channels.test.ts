import { randomBytes } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import { RATE_RULES } from '../helpers/rate-rules';
import { CHANNEL_EXPORT_COLUMNS, exportChannelReport, getChannelReport } from '@/modules/hdh/api/usage-view';
import { webhookKeyHash } from '@/modules/hdh/testing';
import { buildCsv, getMetrics } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Показатели каналов (веха C7, поток В; CH-19; план C7, решение 14, задачи 12-14; решение 0275; проверки C7-I7 и
// C7-I8). Набор с известными ответами: обращения, сообщения, звонки и расходы заданы явно, ожидаемые числа посчитаны
// вручную и записаны рядом с набором.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

// Период набора: неделя со 2 по 8 ноября 2026 по Ташкенту (01.11 19:00 UTC .. 08.11 19:00 UTC). "Сейчас": 20 ноября.
const NOW = new Date('2026-11-20T10:00:00Z');
const WEEK = { period: 'custom', from: '2026-11-02', to: '2026-11-08' };
const at = (time: string) => `2026-11-03T${time}:00Z`;
const BEFORE = '2026-11-01T18:59:59Z';
const END = '2026-11-08T19:00:00Z';

type TicketRow = {
  title: string;
  source: string;
  org?: 'service';
  created?: string;
  responded?: string;
  frDue?: string;
  frBreached?: string;
  ai?: boolean;
  merged?: boolean;
  live?: boolean;
  bound?: string;
  callback?: string;
};
type MessageRow = { title: string; author: 'client' | 'staff' | 'ai' | 'system'; source?: string; internal?: boolean; at?: string };

/**
 * Обращения набора. Все созданы во вторник 03.11 в 05:00 UTC (10:00 по Ташкенту, рабочее время), кроме двух на границах.
 *
 * Портал: C-P1 ответ за 30 минут, решено AI-помощником; C-P2 без ответа, срок нарушен; C-MG дубль (в "обращения" входит,
 *   в сроки и время ответа нет). Итого 3 обращения, AI 1 (33,3%), в срок 1 из 2, среднее 30 минут.
 * Виджет: C-W1 (Web) и C-W2 (приложение), ответ за 10 минут.
 * Почта: C-E1, ответ за 60 минут.
 * Telegram личный: C-TP1 ответ за 20 минут, C-TP2 за 40 и решено AI-помощником. Среднее 30 минут, AI 50%.
 * Telegram группы: C-TG1 (у обращения есть и личный диалог, и группа: считается группой), ответа нет, срок не наступил.
 * Онлайн-чат: C-CO1, ответ за 2 минуты.
 * Чат на сайте: C-CS1 в служебной организации, ответ за 5 минут; C-CS2 привязано к организации клиента (bound_on),
 *   ответ за 30 минут, срок нарушен. В срок 1 из 2, среднее 17,5 минуты.
 * WhatsApp: C-WA1, ответ за 15 минут.
 * Телефон: C-PH1 пропущенный звонок, перезвон за 25 минут в срок; C-PH2 пропущенный, перезвона нет, срок нарушен.
 * Не входят: C-ST1 (создал сотрудник), C-TS1 (заглушка канала), C-OUT1 (Telegram, создано за секунду до периода),
 *   C-OUT2 (WhatsApp, создано ровно в конце периода).
 */
const TICKETS: TicketRow[] = [
  { title: 'C-P1', source: 'portal', responded: at('05:30'), frDue: at('09:00'), ai: true },
  { title: 'C-P2', source: 'portal', frDue: at('09:00'), frBreached: at('09:00') },
  { title: 'C-MG', source: 'portal', responded: at('05:01'), frDue: at('09:00'), merged: true },
  { title: 'C-W1', source: 'widget_web', responded: at('05:10'), frDue: at('09:00') },
  { title: 'C-W2', source: 'widget_mobile', responded: at('05:10'), frDue: at('09:00') },
  { title: 'C-E1', source: 'email', responded: at('06:00'), frDue: at('09:00') },
  { title: 'C-TP1', source: 'telegram', responded: at('05:20'), frDue: at('09:00') },
  { title: 'C-TP2', source: 'telegram', responded: at('05:40'), frDue: at('09:00'), ai: true },
  { title: 'C-TG1', source: 'telegram', frDue: '2026-12-01T05:00:00Z' },
  { title: 'C-CO1', source: 'chat', responded: at('05:02'), frDue: at('05:03'), live: true },
  { title: 'C-CS1', source: 'chat', org: 'service', responded: at('05:05'), frDue: at('09:00'), live: true },
  { title: 'C-CS2', source: 'chat', responded: at('05:30'), frDue: at('05:20'), frBreached: at('05:20'), bound: at('05:10') },
  { title: 'C-WA1', source: 'whatsapp', responded: at('05:15'), frDue: at('09:00') },
  { title: 'C-PH1', source: 'phone', responded: at('05:25'), frDue: at('05:30'), callback: at('05:00') },
  { title: 'C-PH2', source: 'phone', frDue: at('05:30'), frBreached: at('05:30'), callback: at('05:00') },
  { title: 'C-ST1', source: 'staff', responded: at('05:10'), frDue: at('09:00') },
  { title: 'C-TS1', source: 'test', responded: at('05:10'), frDue: at('09:00') },
  { title: 'C-OUT1', source: 'telegram', created: BEFORE, responded: '2026-11-02T05:00:00Z', frDue: '2026-11-02T09:00:00Z' },
  { title: 'C-OUT2', source: 'whatsapp', created: END, responded: '2026-11-09T05:00:00Z', frDue: '2026-11-09T09:00:00Z' },
];

/**
 * Сообщения набора (публичные, если не сказано иное; время 03.11 06:00 UTC, если не задано). Входящие канала: сообщения
 * клиента плюс описания обращений канала, созданных в периоде (первое сообщение клиента хранится описанием).
 *
 * Портал: клиент 1, сотрудник 2, AI-помощник 1, внутренняя заметка (не считается). Входящих 1 + 3 описания = 4, исходящих 3.
 * Виджет: сообщений нет. Входящих 2 (описания). Почта: входящих 1 (описание).
 * Telegram личный: C-TP1 клиент 2 и сотрудник 1; C-OUT1 (создано до периода) клиент 1 и сотрудник 1 в периоде, ещё одно
 *   сообщение клиента до периода. Входящих 2 + 1 + 2 описания = 5, исходящих 2.
 * Telegram группы: клиент 1. Входящих 1 + 1 = 2.
 * Онлайн-чат: клиент пишет из портала (источник сообщения portal, канал остаётся чатом), сотрудник 1. Входящих 2, исходящих 1.
 * Чат на сайте: клиент 1, сотрудник 1, внутреннее резюме системы (не считается). Входящих 1 + 2 = 3, исходящих 1.
 * WhatsApp: клиент 3, сотрудник 2, ещё одно сообщение ровно в конце периода (не входит). Входящих 3 + 1 = 4, исходящих 2.
 * Телефон: внутренний итог звонка (не считается), описание пишет сотрудник. Входящих 0, исходящих 0.
 * Сотрудник и заглушка: сообщения есть, в отчёт не входят.
 */
const MESSAGES: MessageRow[] = [
  { title: 'C-P1', author: 'client' },
  { title: 'C-P1', author: 'staff' },
  { title: 'C-P1', author: 'staff' },
  { title: 'C-P1', author: 'ai' },
  { title: 'C-P1', author: 'staff', internal: true },
  { title: 'C-TP1', author: 'client', source: 'telegram' },
  { title: 'C-TP1', author: 'client', source: 'telegram' },
  { title: 'C-TP1', author: 'staff' },
  { title: 'C-OUT1', author: 'client', source: 'telegram' },
  { title: 'C-OUT1', author: 'staff' },
  { title: 'C-OUT1', author: 'client', source: 'telegram', at: BEFORE },
  { title: 'C-TG1', author: 'client', source: 'telegram' },
  { title: 'C-CO1', author: 'client', source: 'portal' },
  { title: 'C-CO1', author: 'staff' },
  { title: 'C-CS1', author: 'client', source: 'chat' },
  { title: 'C-CS1', author: 'staff' },
  { title: 'C-CS1', author: 'system', source: 'chat', internal: true },
  { title: 'C-WA1', author: 'client', source: 'whatsapp' },
  { title: 'C-WA1', author: 'client', source: 'whatsapp' },
  { title: 'C-WA1', author: 'client', source: 'whatsapp' },
  { title: 'C-WA1', author: 'staff' },
  { title: 'C-WA1', author: 'staff' },
  { title: 'C-WA1', author: 'client', source: 'whatsapp', at: END },
  { title: 'C-PH1', author: 'staff', source: 'phone', internal: true },
  { title: 'C-ST1', author: 'staff' },
  { title: 'C-TS1', author: 'client', source: 'test' },
];

const account = async (kind: string, name: string): Promise<string> =>
  (await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash) values ($1, $2, $3) returning account_id`, [kind, name, webhookKeyHash(randomBytes(32).toString('base64url'))])).rows[0]
    .account_id as string;

/**
 * Заливает набор под суперпользователем без триггеров: даты ставятся как задано. Звонки: в периоде входящий с разговором,
 * два пропущенных и исходящий; пропущенный до периода и входящий ровно в конце не входят. Расходы WhatsApp: октябрь
 * 5 сообщений на 0,5000; ноябрь 10 на 0,0400 и 3 на 0,0180. Секунды расшифровки ноября: 120 (в сумму не входят).
 */
async function seed(): Promise<void> {
  const tickets = TICKETS.map((row) => ({
    title: row.title,
    org_id: row.org === 'service' ? SERVICE_ORG_ID : f.orgA.orgId,
    author_id: f.aUser.userId,
    source: row.source,
    created_on: row.created ?? at('05:00'),
    first_responded_on: row.responded ?? null,
    first_response_due_on: row.frDue ?? null,
    first_response_breached_on: row.frBreached ?? null,
    ai_state: row.ai ? 'resolved_by_ai' : 'none',
    merged_into_id: row.merged ? f.tickets.aOrg.ticketId : null,
    mode: row.live ? 'live' : 'async',
    bound_on: row.bound ?? null,
    callback_sla_on: row.callback ?? null,
  }));
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(
      `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source, status, queue,
                                created_on, modified_on, first_responded_on, first_response_due_on, first_response_breached_on, resolution_due_on,
                                ai_state, merged_into_id, mode, bound_on, callback_sla_on)
       select x.org_id, x.author_id, 'question', 'minor', 'p3', 'org', x.title, 'Тайное описание обращения', 'ru', x.source, 'in_progress', 'l1',
              x.created_on, x.created_on, x.first_responded_on, x.first_response_due_on, x.first_response_breached_on, '2026-12-01T05:00:00Z',
              x.ai_state, x.merged_into_id, x.mode, x.bound_on, x.callback_sla_on
         from jsonb_to_recordset($1::jsonb) as x(title text, org_id uuid, author_id uuid, source text, created_on timestamptz, first_responded_on timestamptz,
              first_response_due_on timestamptz, first_response_breached_on timestamptz, ai_state text, merged_into_id uuid, mode text, bound_on timestamptz,
              callback_sla_on timestamptz)`,
      [JSON.stringify(tickets)],
    );
    await client.query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, source, created_on, modified_on, ai_payload)
       select t.org_id, t.ticket_id, case x.author when 'client' then $2::uuid when 'staff' then $3::uuid end, x.author, 'Тайный текст сообщения', x.internal, x.source, x.at, x.at,
              case when x.author = 'ai' then '{"kind": "answer"}'::jsonb end
         from jsonb_to_recordset($1::jsonb) as x(title text, author text, internal boolean, source text, at timestamptz) join hdt_tickets t on t.title = x.title`,
      [JSON.stringify(MESSAGES.map((m) => ({ title: m.title, author: m.author, internal: m.internal ?? false, source: m.source ?? 'portal', at: m.at ?? at('06:00') }))), f.aUser.userId, f.care.userId],
    );
    const bot = await account('telegram_bot', '@hub_test_bot');
    const thread = async (kind: 'private' | 'group', externalId: string) =>
      (await client.query(`insert into hdh_threads (account_id, kind, external_id) values ($1, $2, $3) returning thread_id`, [bot, kind, externalId])).rows[0].thread_id as string;
    const personal = await thread('private', '1001');
    const group = await thread('group', '-2002');
    const link = (title: string, threadId: string) =>
      client.query(`insert into hdh_ticket_links (ticket_id, thread_id) select ticket_id, $2 from hdt_tickets where title = $1`, [title, threadId]);
    for (const title of ['C-TP1', 'C-TP2', 'C-OUT1', 'C-TG1']) await link(title, personal);
    await link('C-TG1', group);
    const pbx = await account('pbx', 'АТС');
    const call = (id: string, direction: 'in' | 'out', status: string, startedOn: string) =>
      client.query(`insert into hdh_calls (account_id, external_call_id, direction, status, started_on) values ($1, $2, $3, $4, $5)`, [pbx, id, direction, status, startedOn]);
    await call('c-1', 'in', 'ended', at('05:00'));
    await call('c-2', 'in', 'missed', at('05:10'));
    await call('c-3', 'in', 'missed', at('05:20'));
    await call('c-4', 'out', 'ended', at('05:25'));
    await call('c-5', 'in', 'missed', BEFORE);
    await call('c-6', 'in', 'ended', END);
    const wa = await account('whatsapp_number', '+998 71 200 00 00');
    const usage = (accountId: string, month: string, category: string, count: number, cost: string) =>
      client.query(`insert into hdh_channel_usage (account_id, month, category, count, est_cost) values ($1, $2, $3, $4, $5)`, [accountId, month, category, count, cost]);
    await usage(wa, '2026-10-01', 'service', 5, '0.5000');
    await usage(wa, '2026-11-01', 'service', 10, '0.0400');
    await usage(wa, '2026-11-01', 'utility', 3, '0.0180');
    await usage(pbx, '2026-11-01', 'transcription', 120, '0');
  } finally {
    await client.query(`set session_replication_role = origin`).catch(() => undefined);
    client.release();
  }
}

const audit = (action: string) => pools.root.query(`select actor_id, object_type, diff from hdc_audit_log where action = $1 order by created_on, audit_id`, [action]).then((r) => r.rows);
const lead = (member: { userId: string; name: string; actor: StaffContext['actor'] }): StaffContext => ({ ...staffCtx(member), isLead: true });
const share = (ok: number, total: number, percent: number | null) => ({ ok, total, percent });

test('отчёт "Каналы" сходится с ручным пересчётом: сообщения, обращения, доля AI-помощника, первый ответ, звонки', async () => {
  await seed();
  const report = await getChannelReport(staffCtx(f.care), WEEK, NOW);
  expect(report.period).toMatchObject({ fromDay: '2026-11-02', toDay: '2026-11-08', days: 7 });
  expect(report.empty).toBe(false);
  expect(report.capped).toBe(false);
  expect(report.liveSlaMinutes).toBe(3);
  expect(report.rows).toEqual([
    { channel: 'portal', messagesIn: 4, messagesOut: 3, tickets: 3, aiResolved: 1, aiResolvedPercent: 33.3, firstResponse: share(1, 2, 50), firstResponseMinutes: 30, firstResponseCount: 1 },
    { channel: 'widget', messagesIn: 2, messagesOut: 0, tickets: 2, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(2, 2, 100), firstResponseMinutes: 10, firstResponseCount: 2 },
    { channel: 'email', messagesIn: 1, messagesOut: 0, tickets: 1, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(1, 1, 100), firstResponseMinutes: 60, firstResponseCount: 1 },
    { channel: 'telegram_private', messagesIn: 5, messagesOut: 2, tickets: 2, aiResolved: 1, aiResolvedPercent: 50, firstResponse: share(2, 2, 100), firstResponseMinutes: 30, firstResponseCount: 2 },
    { channel: 'telegram_group', messagesIn: 2, messagesOut: 0, tickets: 1, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(0, 0, null), firstResponseMinutes: null, firstResponseCount: 0 },
    { channel: 'chat_online', messagesIn: 2, messagesOut: 1, tickets: 1, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(1, 1, 100), firstResponseMinutes: 2, firstResponseCount: 1 },
    { channel: 'chat_site', messagesIn: 3, messagesOut: 1, tickets: 2, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(1, 2, 50), firstResponseMinutes: 17.5, firstResponseCount: 2 },
    { channel: 'whatsapp', messagesIn: 4, messagesOut: 2, tickets: 1, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(1, 1, 100), firstResponseMinutes: 15, firstResponseCount: 1 },
    { channel: 'phone', messagesIn: 0, messagesOut: 0, tickets: 2, aiResolved: 0, aiResolvedPercent: 0, firstResponse: share(1, 2, 50), firstResponseMinutes: 25, firstResponseCount: 1 },
  ]);
  // Звонки периода: граница начала входит, граница конца нет. Перезвон в срок: одно обращение из двух пропущенных.
  expect(report.calls).toEqual({ total: 4, incoming: 3, outgoing: 1, missed: 2, callback: share(1, 2, 50) });

  // Строки мессенджеров и чата в сумме дают прежнюю строку "мессенджеры" без заглушки канала (её в отчёте нет).
  const old = await getMetrics(staffCtx(f.care), WEEK, NOW);
  const messenger = old.channels.find((row) => row.channel === 'messenger')?.count ?? 0;
  const split = report.rows.filter((row) => ['telegram_private', 'telegram_group', 'chat_online', 'chat_site', 'whatsapp'].includes(row.channel)).reduce((sum, row) => sum + row.tickets, 0);
  expect(messenger).toBe(8);
  expect(split).toBe(messenger - 1);
  for (const channel of ['portal', 'widget', 'email', 'phone'] as const)
    expect(report.rows.find((row) => row.channel === channel)?.tickets, channel).toBe(old.channels.find((row) => row.channel === channel)?.count);
  // Чтение отчёта в журнал не пишется и текста сообщений не несёт.
  expect(JSON.stringify(report)).not.toContain('Тайн');
});

test('расходы видит только администратор: остальным поле не приходит в ответе; только WhatsApp, по месяцам периода', async () => {
  await seed();
  const admin = await getChannelReport(staffCtx(f.adminStaff), WEEK, NOW);
  // Ноябрь: 10 сообщений на 0,0400 и 3 на 0,0180. Октябрь в период не входит, расшифровка в сумму не входит.
  expect(admin.costs).toEqual({ fromMonth: '2026-11', toMonth: '2026-11', whatsapp: { messages: 13, amountUsd: '0.0580', amountShort: '0.06' }, transcriptionSeconds: 120 });
  // Период с 25 октября: месяцы октябрь и ноябрь целиком, хотя период захватывает их частично.
  const two = await getChannelReport(staffCtx(f.adminStaff), { period: 'custom', from: '2026-10-25', to: '2026-11-08' }, NOW);
  expect(two.costs).toEqual({ fromMonth: '2026-10', toMonth: '2026-11', whatsapp: { messages: 18, amountUsd: '0.5580', amountShort: '0.56' }, transcriptionSeconds: 120 });
  // Период без расходов: ноль, а не пусто.
  const none = await getChannelReport(staffCtx(f.adminStaff), { period: 'custom', from: '2026-09-01', to: '2026-09-07' }, NOW);
  expect(none.costs).toEqual({ fromMonth: '2026-09', toMonth: '2026-09', whatsapp: { messages: 0, amountUsd: '0.0000', amountShort: '0.00' }, transcriptionSeconds: 0 });

  // C7-I8: не администратор не получает ни поля, ни суммы нигде в ответе (а не скрытый столбец на странице).
  const product = await staffWithRole('product');
  const l2 = await staffWithRole('agent_l2');
  for (const ctx of [staffCtx(f.care), staffCtx(f.l1), lead(f.l1), staffCtx(product), staffCtx(l2)]) {
    const report = await getChannelReport(ctx, WEEK, NOW);
    expect(report, ctx.actor.staffRole).not.toHaveProperty('costs');
    expect(JSON.stringify(report), ctx.actor.staffRole).not.toMatch(/0\.0580|amountUsd|transcription/);
    // Остальные числа те же, что у администратора.
    expect(report.rows).toEqual(admin.rows);
    expect(report.calls).toEqual(admin.calls);
  }
});

test('период без данных: нули по всем каналам, признак "пусто", деления на ноль нет', async () => {
  await seed();
  const report = await getChannelReport(staffCtx(f.adminStaff), { period: 'custom', from: '2026-09-01', to: '2026-09-07' }, NOW);
  expect(report.empty).toBe(true);
  expect(report.rows.map((row) => row.channel)).toEqual(['portal', 'widget', 'email', 'telegram_private', 'telegram_group', 'chat_online', 'chat_site', 'whatsapp', 'phone']);
  for (const row of report.rows)
    expect(row).toMatchObject({ messagesIn: 0, messagesOut: 0, tickets: 0, aiResolved: 0, aiResolvedPercent: null, firstResponse: share(0, 0, null), firstResponseMinutes: null, firstResponseCount: 0 });
  expect(report.calls).toEqual({ total: 0, incoming: 0, outgoing: 0, missed: 0, callback: share(0, 0, null) });
});

test('негодный период отклоняется: длиннее 366 дней, конец раньше начала, мусор', async () => {
  const care = staffCtx(f.care);
  for (const input of [{ period: 'custom', from: '2025-01-01', to: '2026-11-08' }, { period: 'custom', from: '2026-11-08', to: '2026-11-02' }, { period: 'week' }, { period: 'custom', from: '2026-11-02' }, { period: { $gt: '' } }])
    await expect(getChannelReport(care, input, NOW), JSON.stringify(input)).rejects.toMatchObject({ code: 'invalid_input' });
});

test('C7-I7: клиент, AI-сотрудник и посетитель не получают ни отчёта, ни выгрузки; записи в журнале нет', async () => {
  await seed();
  const client = await clientCtx(f.aUser);
  const clientAdmin = await clientCtx(f.aAdmin);
  const bot = await staffWithRole('agent_bot' as never);
  const agent = { actor: { type: 'agent', tokenId: 'token', userId: bot.userId, tools: [], ticketId: null }, user: { id: bot.userId, name: 'Hermes', email: '' }, isLead: false, freshAuthAt: new Date() };
  const visitor = { actor: { type: 'public' }, user: { id: '', name: '', email: '' }, isLead: false, freshAuthAt: new Date() };
  for (const ctx of [client, clientAdmin, agent, visitor, null, undefined, {}]) {
    await expect(getChannelReport(ctx as never, WEEK, NOW)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(exportChannelReport(ctx as never, WEEK, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  }
  expect(await audit('metrics.exported')).toEqual([]);
});

test('выгрузка CSV: права как у остальных выгрузок, столбцы расходов только у администратора, запись в журнале аудита', async () => {
  await seed();
  const product = await staffWithRole('product');
  // Первая линия без руководства выгрузку не получает, как и срез по организациям (решение 14 плана M8).
  await expect(exportChannelReport(staffCtx(f.l1), WEEK, NOW)).rejects.toMatchObject({ code: 'forbidden' });

  const care = await exportChannelReport(staffCtx(f.care), WEEK, NOW);
  expect(care.report).toBe('channels');
  expect(care.columns).toEqual(CHANNEL_EXPORT_COLUMNS.base);
  expect(care.columns).not.toContain('costUsd');
  // Столбец обращений канала: свой заголовок "Обращения", а не "Создано" других выгрузок (проверка C7, И12).
  expect(care.columns[3]).toBe('tickets');
  expect(care.rows).toEqual([
    ['portal', 4, 3, 3, '33,3', '50', '30'],
    ['widget', 2, 0, 2, '0', '100', '10'],
    ['email', 1, 0, 1, '0', '100', '60'],
    ['telegram_private', 5, 2, 2, '50', '100', '30'],
    ['telegram_group', 2, 0, 1, '0', '', ''],
    ['chat_online', 2, 1, 1, '0', '100', '2'],
    ['chat_site', 3, 1, 2, '0', '50', '17,5'],
    ['whatsapp', 4, 2, 1, '0', '100', '15'],
    ['phone', 0, 0, 2, '0', '50', '25'],
  ]);
  expect(JSON.stringify(care)).not.toMatch(/0[.,]0580/);

  const admin = await exportChannelReport(staffCtx(f.adminStaff), WEEK, NOW);
  expect(admin.columns).toEqual([...CHANNEL_EXPORT_COLUMNS.base, ...CHANNEL_EXPORT_COLUMNS.costs]);
  // Расходы только у WhatsApp, у бесплатных каналов ячейки пустые; сумма строкой из базы, без плавающей точки.
  expect(admin.rows.map((row) => row.slice(-2))).toEqual([['', ''], ['', ''], ['', ''], ['', ''], ['', ''], ['', ''], ['', ''], [13, '0,0580'], ['', '']]);
  expect(admin.rows.map((row) => row.slice(0, -2))).toEqual(care.rows);
  // Файл: ни одна ячейка не начинается со знака формулы.
  const csv = buildCsv(admin.columns, admin.rows);
  for (const line of csv.slice(1).trimEnd().split('\r\n')) for (const cell of line.split(';')) expect(cell.replace(/^"/, ''), cell).not.toMatch(/^[=+\-@\t\r]/);

  await exportChannelReport(lead(f.l1), WEEK, NOW);
  await exportChannelReport(staffCtx(product), WEEK, NOW);
  await expect(exportChannelReport(staffCtx(f.care), { period: 'custom', from: '2025-01-01', to: '2026-11-08' }, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await audit('metrics.exported')).toEqual([
    { actor_id: f.care.userId, object_type: 'metrics', diff: { report: 'channels', from: '2026-11-02', to: '2026-11-08', rows: 9, truncated: false } },
    { actor_id: f.adminStaff.userId, object_type: 'metrics', diff: { report: 'channels', from: '2026-11-02', to: '2026-11-08', rows: 9, truncated: false } },
    { actor_id: f.l1.userId, object_type: 'metrics', diff: { report: 'channels', from: '2026-11-02', to: '2026-11-08', rows: 9, truncated: false } },
    { actor_id: product.userId, object_type: 'metrics', diff: { report: 'channels', from: '2026-11-02', to: '2026-11-08', rows: 9, truncated: false } },
  ]);
});

test('выгрузка каналов делит предел частоты с остальными выгрузками показателей: не больше 20 в час на сотрудника', async () => {
  const care = staffCtx(f.care);
  const limit = RATE_RULES.metricsExportPerUser.limit;
  for (let i = 0; i < limit; i += 1) await exportChannelReport(care, WEEK, NOW);
  await expect(exportChannelReport(care, WEEK, NOW)).rejects.toMatchObject({ code: 'rate_limited' });
  expect(await audit('metrics.exported')).toHaveLength(limit);
  expect((await exportChannelReport(staffCtx(f.adminStaff), WEEK, NOW)).rows).toHaveLength(9);
});

test('запрос сообщений периода идёт по индексу даты создания сообщения (миграция 0287)', async () => {
  const found = await pools.root.query(`select indexdef from pg_indexes where tablename = 'hdt_ticket_messages' and indexname = 'hdt_ticket_messages_i5'`);
  expect(found.rows.map((row) => row.indexdef as string)).toEqual([expect.stringMatching(/\(created_on\)/)]);
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local enable_seqscan = off');
    const plan = await client.query(
      `explain select count(*) from hdt_ticket_messages m
        where m.created_on >= '2026-11-01T19:00:00Z' and m.created_on < '2026-11-08T19:00:00Z' and m.is_internal = false`,
    );
    expect(plan.rows.map((row) => row['QUERY PLAN'] as string).join('\n')).toMatch(/hdt_ticket_messages_i5/);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
});
