import { beforeEach, expect, test } from 'vitest';
import { buildCsv, exportQueue, getAgentTicket, listQueue, nextInQueue, openQueueExport, queueCsvStream } from '@/modules/hdt/api';
import { queueRowsTx } from '@/modules/hdt/core/agent-queues';
import { localMinute } from '@/modules/hdt/metrics-util';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { namesOf, orgSummaries } from '@/modules/hdu/api';
import { staffCtx } from './helpers/auth';
import { captureQueries, seedBulkTickets } from './helpers/bulk';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDT1, часть В: выгрузка CSV потоком (М2), листание по ключу для сортировок по сроку и nextInQueue по ключу (М4),
// карточка обращения меньшим числом запросов (М8), счётчики статусов при поиске по найденным id (М10).

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  // 130 обращений: у части срока нет (null в конце порядка), у части один срок на группу (ровные значения ключа),
  // у части клиент ждёт: границы пачек и страниц проходят через ровные значения и через переход к пустым.
  await seedBulkTickets(130, 10, f.l1.userId);
  await pools.root.query(`set session_replication_role = replica;
    update hdt_tickets set first_response_due_on = null, resolution_due_on = null where number % 7 = 0;
    update hdt_tickets set first_response_due_on = date_trunc('second', now()) + interval '1 day', resolution_due_on = date_trunc('second', now()) + interval '1 day'
      where number % 5 = 0 and number % 7 <> 0;
    update hdt_tickets set client_waiting_since = date_trunc('second', now()) - interval '1 hour' where number % 3 = 0;
    set session_replication_role = origin;`);
});

const care = () => staffCtx(f.care);

/** Файл выгрузки так, как его собирала прежняя выгрузка: все строки одним запросом очереди, имена одним запросом. */
async function legacyCsv(input: { queue: 'all'; sort: 'sla' | 'client_waiting' | 'updated' }, columns: readonly string[], maxRows: number): Promise<string> {
  const ctx = care();
  const records = await queueRowsTx(ctx.actor, { queue: input.queue, sort: input.sort, filter: {}, offset: 0, limit: maxRows + 1 });
  const truncated = records.length > maxRows;
  const page = records.slice(0, maxRows);
  const [config, orgs, names] = await Promise.all([
    loadSlaConfigForRequest(ctx.actor),
    orgSummaries(ctx, [...new Set(page.map((row) => row.orgId))]),
    namesOf(ctx.actor, [...new Set(page.map((row) => row.assigneeId).filter((id): id is string => id !== null))]),
  ]);
  const zone = config.calendar.timeZone;
  const cell = (row: (typeof page)[number], column: string) => {
    switch (column) {
      case 'number': return row.number;
      case 'priority': return row.priority;
      case 'status': return row.status;
      case 'sla': return localMinute(row.dueOn, zone);
      case 'assignee': return row.assigneeId ? (names.get(row.assigneeId) ?? '') : '';
      case 'org': return orgs.get(row.orgId)?.name ?? '';
      case 'channel': return row.source;
      case 'line': return row.queue;
      case 'created': return localMinute(row.createdOn, zone);
      default: throw new Error(column);
    }
  };
  return buildCsv(columns, page.map((row) => columns.map((column) => cell(row, column))), { notice: truncated ? 'усечено' : undefined });
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  // Метку порядка байтов обычное чтение текста отбрасывает: файл сравнивается побайтно.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await new Response(stream).arrayBuffer());
}

// --- М2. Выгрузка CSV потоком ---

test.each(['sla', 'client_waiting', 'updated'] as const)('выгрузка по сортировке %s пачками по ключу даёт тот же файл, что прежняя', async (sort) => {
  const total = Number((await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n);
  const batchSize = Math.ceil(total / 3);
  const { result, queries } = await captureQueries(async () => {
    const out = await openQueueExport(care(), { queue: 'all', sort }, { batchSize });
    return { out, csv: await readStream(queueCsvStream(out.columns, out.batches(), { notice: out.truncated ? 'усечено' : undefined })) };
  });
  expect(result.out.truncated).toBe(false);
  expect(result.out.rows).toBe(total);
  expect(result.csv).toBe(await legacyCsv({ queue: 'all', sort }, result.out.columns, 50_000));
  // Три пачки и запросы без смещения и без темы обращения.
  const batches = queries.filter((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
  expect(batches.length).toBeGreaterThanOrEqual(3);
  for (const q of batches) {
    expect(q.text).not.toMatch(/offset \$\d+/i);
    expect(q.text).not.toMatch(/"title"/);
  }
});

test('предел строк сохраняется: первая строка об усечении, в журнале аудита число строк файла', async () => {
  const out = await openQueueExport(care(), { queue: 'all', sort: 'sla' }, { batchSize: 7, maxRows: 20 });
  expect(out.truncated).toBe(true);
  expect(out.rows).toBe(20);
  const csv = await readStream(queueCsvStream(out.columns, out.batches(), { notice: 'усечено' }));
  expect(csv).toBe(await legacyCsv({ queue: 'all', sort: 'sla' }, out.columns, 20));
  const audit = (await pools.root.query(`select diff from hdc_audit_log where action = 'queue.exported'`)).rows;
  expect(audit).toHaveLength(1);
  expect(audit[0].diff).toMatchObject({ queue: 'all', rows: 20, truncated: true });
});

test('exportQueue собирает те же строки, что поток; предел по умолчанию 50 000', async () => {
  const collected = await exportQueue(care(), { queue: 'all', sort: 'updated' });
  const total = Number((await pools.root.query(`select count(*)::int as n from hdt_tickets`)).rows[0].n);
  expect(collected.rows).toHaveLength(total);
  expect(buildCsv(collected.columns, collected.rows)).toBe(await legacyCsv({ queue: 'all', sort: 'updated' }, collected.columns, 50_000));
});

// --- М4. Листание по ключу для сортировок по сроку и ожиданию клиента ---

test.each(['sla', 'client_waiting'] as const)('очередь "Все" по сортировке %s: страницы по ключу совпадают со страницами по номеру', async (sort) => {
  const l1 = staffCtx(f.l1);
  const byPage: number[] = [];
  for (let page = 1; page <= 3; page++) byPage.push(...(await listQueue(l1, { queue: 'all', sort, page })).items.map((item) => item.number));
  const byKey: number[] = [];
  let after: string | undefined;
  for (let page = 0; page < 3; page++) {
    const list = await listQueue(l1, { queue: 'all', sort, ...(after ? { after } : {}) });
    byKey.push(...list.items.map((item) => item.number));
    if (page < 2) expect(list.nextCursor, `страница ${page + 1}`).toBeTruthy();
    after = list.nextCursor ?? undefined;
  }
  expect(byKey).toEqual(byPage);
  expect(new Set(byKey).size).toBe(byKey.length);
  // Последняя страница: дальше ничего нет.
  expect(after).toBeUndefined();
});

test('nextInQueue по ключу: следующее в порядке очереди через ровные значения и переход к обращениям без срока', async () => {
  const l1 = staffCtx(f.l1);
  const order: number[] = [];
  for (let page = 1; page <= 3; page++) order.push(...(await listQueue(l1, { queue: 'all', sort: 'sla', page })).items.map((item) => item.number));
  const withoutDue = new Set((await pools.root.query(`select number from hdt_tickets where first_response_due_on is null`)).rows.map((r) => Number(r.number)));
  const boundary = order.findIndex((n) => withoutDue.has(n));
  expect(boundary).toBeGreaterThan(0);
  for (const i of [0, 1, 49, 50, boundary - 1, boundary, order.length - 2]) {
    expect(await nextInQueue(l1, { queue: 'all', sort: 'sla', afterNumber: order[i] }), `после позиции ${i}`).toBe(order[i + 1]);
  }
  expect(await nextInQueue(l1, { queue: 'all', sort: 'sla', afterNumber: order.at(-1) })).toBeNull();
  // Запрос следующего не несёт смещения.
  const { queries } = await captureQueries(() => nextInQueue(l1, { queue: 'all', sort: 'sla', afterNumber: order[10] }));
  for (const q of queries.filter((x) => /from "hdt_tickets"/.test(x.text))) expect(q.text).not.toMatch(/offset \$\d+/i);
});

test('nextInQueue: текущего в очереди нет, берётся первое обращение очереди', async () => {
  const l1 = staffCtx(f.l1);
  const first = (await listQueue(l1, { queue: 'new', sort: 'sla' })).items.map((item) => item.number);
  expect(first.length).toBeGreaterThan(1);
  // Закрытое обращение в "Новых" не стоит.
  const closed = Number((await pools.root.query(`select number from hdt_tickets where status = 'closed' order by number limit 1`)).rows[0].number);
  expect(await nextInQueue(l1, { queue: 'new', sort: 'sla', afterNumber: closed })).toBe(first[0]);
});

// --- М10. Счётчики статусов при поиске по найденным id ---

test('счётчики статусов при поиске: текст ищется одним запросом, числа те же, что прямым подсчётом', async () => {
  const l1 = staffCtx(f.l1);
  const expected = Object.fromEntries(
    (await pools.root.query(`select status, count(*)::int as n from hdt_tickets where title ilike '%нагрузочное%' or description ilike '%нагрузочное%' group by status`)).rows.map((r) => [r.status, r.n]),
  );
  const { result, queries } = await captureQueries(() => listQueue(l1, { queue: 'all', sort: 'sla', q: 'нагрузочное', status: 'closed' }, { statusCounts: true }));
  expect(result.statusCounts).toEqual(expected);
  expect(result.items.length).toBe(Math.min(50, expected.closed));
  for (const item of result.items) expect(item.status).toBe('closed');
  // Тот же порядок, что без счётчиков.
  const plain = await listQueue(l1, { queue: 'all', sort: 'sla', q: 'нагрузочное', status: 'closed' });
  expect(result.items.map((item) => item.number)).toEqual(plain.items.map((item) => item.number));
  const searching = queries.filter((q) => /from "hdt_tickets"/.test(q.text) && /ilike/i.test(q.text));
  expect(searching).toHaveLength(1);
});

// --- М8. Карточка обращения: памятка, канал последнего сообщения клиента и смены режима одним запросом ---

test('карточка: памятка, канал последнего сообщения клиента и смены режима читаются одним запросом', async () => {
  const t = f.tickets.aOrg;
  // Время записей задаётся явно: обычная вставка ставит время базы триггером, поэтому вставка без триггеров.
  // Сообщение из Telegram новее сообщений набора: оно последнее от клиента.
  const root = await pools.root.connect();
  try {
    await root.query(`set session_replication_role = replica`);
    await root.query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, source, agent_note_kind, is_internal, created_on) values
         ($1, $2, null, 'agent', 'Новая записка', 'portal', 'handoff_memo', true, now() - interval '2 hours'),
         ($1, $2, null, 'agent', 'Старая записка', 'portal', 'handoff_memo', true, now() - interval '3 hours'),
         ($1, $2, $3, 'client', 'Сообщение в чате', 'portal', null, false, now() - interval '50 minutes'),
         ($1, $2, $3, 'client', 'Из Telegram', 'telegram', null, false, now() + interval '1 minute')`,
      [f.orgA.orgId, t.ticketId, f.aUser.userId],
    );
    await root.query(
      `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, payload, is_internal, created_on) values
         ($1, $2, 'mode', 'system', '{"from": "async", "to": "live"}', true, now() - interval '1 hour'),
         ($1, $2, 'mode', 'system', '{"from": "live", "to": "async"}', true, now() - interval '30 minutes')`,
      [f.orgA.orgId, t.ticketId],
    );
  } finally {
    await root.query(`set session_replication_role = origin`).catch(() => undefined);
    root.release();
  }
  const { result, queries } = await captureQueries(() => getAgentTicket(staffCtx(f.l1), t.number));
  expect(result?.agentMemo?.body).toBe('Новая записка');
  expect(result?.lastClientFromChannel).toBe(true);
  const icons = Object.fromEntries((result?.timeline ?? []).filter((e) => e.type === 'message').map((e) => [e.type === 'message' ? e.body : '', e.type === 'message' ? e.channel : null]));
  expect(icons['Сообщение в чате']).toBe('chat');
  expect(icons['Из Telegram']).toBe('telegram');
  const combined = queries.filter((q) => /handoff_memo/.test(q.text));
  expect(combined).toHaveLength(1);
  expect(combined[0]!.text).toMatch(/'mode'/);
  expect(combined[0]!.text).toMatch(/author_type = 'client'/);
});

test('карточка без записки и без сообщений клиента: канал берётся у обращения, смен режима нет', async () => {
  const t = f.tickets.aOrg;
  const root = await pools.root.connect();
  try {
    await root.query(`set session_replication_role = replica`);
    await root.query(`delete from hdt_ticket_messages where ticket_id = $1 and author_type = 'client'`, [t.ticketId]);
    await root.query(`update hdt_tickets set source = 'telegram' where ticket_id = $1`, [t.ticketId]);
  } finally {
    await root.query(`set session_replication_role = origin`).catch(() => undefined);
    root.release();
  }
  const view = await getAgentTicket(staffCtx(f.l1), t.number);
  expect(view?.agentMemo).toBeNull();
  expect(view?.lastClientFromChannel).toBe(true);
  expect(view?.timeline.every((e) => e.type !== 'message' || e.channel !== 'chat')).toBe(true);
});
