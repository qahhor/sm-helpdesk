import { beforeEach, expect, test } from 'vitest';
import { listQueue, listTickets, nextInQueue, queueCounts } from '@/modules/hdt/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { clientCtx, staffCtx } from './helpers/auth';
import { requeueStaleInbound } from '@/modules/hdn/api/inbound';
import { undeliveredMessages } from '@/modules/hdn/api/outbox';
import { PAUSED_STATUSES } from '@/modules/hdt/core/sla';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { ticketsMinute } from '@/modules/hdt/api/jobs';
import { captureQueries, planOf, plansFor, seedBulkInbound, seedBulkTickets } from './helpers/bulk';
import { analyzeAll, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Планы горячих запросов на 50 тысячах обращений (аудит 23.11.2026, находки P1-P3, O7; план W1, задачи 1-3).
// Тест падает, если запрос списка или очереди снова делает полный просмотр таблицы обращений.

const SEQ_SCAN = /Seq Scan on hdt_tickets/;
let f: Fixture;

// Таблицы очищаются перед каждым тестом (setup/each.ts): набор заливается заново, это несколько секунд.
beforeEach(async () => {
  f = await seedTwoOrgs();
  await seedBulkTickets(50_000, 200, f.l1.userId);
}, 120_000);

test('набор залит: 50 тысяч обращений, большинство закрыты', async () => {
  const rows = (await pools.root.query(`select count(*)::int as n, count(*) filter (where status not in ('resolved', 'closed'))::int as open from hdt_tickets`)).rows[0];
  expect(rows.n).toBeGreaterThanOrEqual(50_000);
  expect(rows.open).toBeLessThan(rows.n / 3);
});

test('список обращений клиента идёт по индексу организации, а не просмотром всей таблицы (P1)', async () => {
  const ctx = await clientCtx(f.aUser);
  const { result, queries } = await captureQueries(() => listTickets(ctx, {}));
  expect(result.items.length).toBeGreaterThan(0);
  const plans = await plansFor(f.aUser.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan).not.toMatch(SEQ_SCAN);
});

test('счётчики очередей сотрудника не просматривают всю таблицу (P2)', async () => {
  const { queries } = await captureQueries(() => queueCounts(staffCtx(f.l1)));
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan).not.toMatch(SEQ_SCAN);
});

// Свой предел: под нагрузкой полного прогона до 20 с при пределе набора 30 с (план AU2, И3-4).
test.each(['new', 'mine', 'l2', 'waiting', 'development', 'breached'] as const)('первая страница очереди %s идёт по индексу (P2)', async (queue) => {
  const { queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue }));
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
}, 120_000);

// Очередь "После AI" (разбор модуля hdt, план MR1, пункт З): условие "помощник молчит после клиента" берёт последнее
// сообщение помощника подзапросом по сообщениям. Ни обращения, ни сообщения не просматриваются целиком.
// Свой предел: под нагрузкой полного прогона 25 с при пределе набора 30 с (план AU2, И3-4).
test('первая страница очереди after_ai не просматривает обращения и сообщения целиком (MR1, пункт З)', async () => {
  // Переписка набора: по два сообщения на обращение (100 тысяч строк) и треть открытых ведёт помощник, клиент писал
  // 10 минут назад. Без строк сообщений планировщик честно читал бы пустую таблицу целиком.
  await pools.root.query(`set session_replication_role = replica;
    insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, created_on)
      select org_id, ticket_id, author_id, case when n = 1 then 'client' else 'staff' end, 'Нагрузочное сообщение', created_on + n * interval '1 minute'
        from hdt_tickets, generate_series(1, 2) n;
    update hdt_tickets set ai_state = 'active', last_client_message_on = now() - interval '10 minutes'
      where status not in ('resolved', 'closed') and number % 3 = 0;
    set session_replication_role = origin;
    analyze hdt_ticket_messages;
    analyze hdt_tickets;`);
  const { queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue: 'after_ai' }));
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) {
    expect(plan, plan).not.toMatch(SEQ_SCAN);
    expect(plan, plan).not.toMatch(/Seq Scan on hdt_ticket_messages/);
  }
}, 120_000);

test('очередь "Все" по последнему изменению идёт по индексу (P2)', async () => {
  const { result, queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated' }));
  expect(result.items.length).toBeGreaterThan(0);
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('счётчики считают открытые и "Мои", у очереди "Все" счётчика нет (P2)', async () => {
  const counts = await queueCounts(staffCtx(f.l1));
  expect(counts.all).toBeNull();
  const expected = (
    await pools.root.query(
      `select count(*) filter (where status = 'waiting_customer' and (snoozed_until is null or snoozed_until < now()))::int as waiting,
              count(*) filter (where status = 'in_development' and (snoozed_until is null or snoozed_until < now()))::int as development,
              count(*) filter (where assignee_id = $1 and status <> 'closed')::int as mine,
              count(*) filter (where status = 'new' and queue = 'l1' and org_id <> $2 and (snoozed_until is null or snoozed_until < now()))::int as new,
              count(*) filter (where queue = 'l2' and status not in ('resolved', 'closed') and (snoozed_until is null or snoozed_until < now()))::int as l2
         from hdt_tickets`,
      [f.l1.userId, SERVICE_ORG_ID],
    )
  ).rows[0];
  expect(counts.new).toBe(expected.new);
  expect(counts.new).toBeGreaterThan(0);
  expect(counts.l2).toBe(expected.l2);
  expect(counts.l2).toBeGreaterThan(0);
  expect(counts.waiting).toBe(expected.waiting);
  expect(counts.development).toBe(expected.development);
  expect(counts.mine).toBe(expected.mine);
  expect(counts.mine).toBeGreaterThan(0);
});

test('задача раз в минуту и возврат неразобранных писем не просматривают таблицы целиком (P3)', async () => {
  setJobQueueForTests(new MemoryJobQueue());
  await seedBulkInbound(20_000);
  const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
  try {
    const minute = await captureQueries(() => ticketsMinute(SYSTEM));
    const minutePlans = await plansFor(SYSTEM, minute.queries, 'hdt_tickets');
    expect(minutePlans.length).toBeGreaterThan(3);
    for (const plan of minutePlans) expect(plan, plan).not.toMatch(SEQ_SCAN);
    const inbound = await captureQueries(() => requeueStaleInbound({ type: 'system', job: 'email.sweep' }));
    const plans = await plansFor(SYSTEM, inbound.queries, 'hdn_email_inbound');
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) expect(plan, plan).not.toMatch(/Seq Scan on hdn_email_inbound/);
  } finally {
    setJobQueueForTests(null);
  }
}, 120_000);

// Свой предел: под нагрузкой полного прогона 21 с при пределе набора 30 с (план AU2, И3-4).
test('отметка "Письмо не доставлено" ищет по индексу сообщения, а не по всей очереди (P6)', async () => {
  await pools.root.query(
    `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient_user_id, template, payload, status, attempts, sent_on, external_id)
     select $1, 'email', 'user', $2, 'ticket_resolved', $3, 'sent', 1, now(), 'bulk-' || g from generate_series(1, 20000) g`,
    [f.tickets.aOrg.ticketId, f.aUser.userId, JSON.stringify({ template: 'ticket_resolved', number: 1, title: 'x', url: '/tickets' })],
  );
  await analyzeAll();
  const ids = (await pools.root.query(`select message_id from hdt_ticket_messages limit 3`)).rows.map((row) => row.message_id as string);
  const { queries } = await captureQueries(() => undeliveredMessages(f.l1.actor, ids));
  const plans = await plansFor(f.l1.actor, queries, 'hdn_outbox');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(/Seq Scan on hdn_outbox/);
}, 120_000);

test('список статусов с паузой срока совпадает с условием индекса hdt_tickets_i17 и запроса сверки', () => {
  expect([...PAUSED_STATUSES]).toEqual(['waiting_customer', 'resolved', 'closed']);
});

// --- Листание по ключу (решение 0038, пункт 3; план W3, задача 5) ---

test('очередь "Все": следующая страница берётся по ключу последней строки, без смещения и без повторов', async () => {
  const l1 = staffCtx(f.l1);
  const seen = new Set<number>();
  let after: string | undefined;
  for (let page = 0; page < 4; page++) {
    const list = await listQueue(l1, { queue: 'all', sort: 'updated', ...(after ? { after } : {}) });
    expect(list.items).toHaveLength(50);
    for (const item of list.items) {
      expect(seen.has(item.number), `повтор SUP-${item.number} на странице ${page + 1}`).toBe(false);
      seen.add(item.number);
    }
    expect(list.nextCursor).toBeTruthy();
    after = list.nextCursor ?? undefined;
  }
  // Тот же порядок, что у листания номером страницы: по последнему изменению.
  const byPage = await listQueue(l1, { queue: 'all', sort: 'updated', page: 4 });
  const byKey = [...seen].slice(150, 200);
  expect(byKey).toEqual(byPage.items.map((item) => item.number));
  // Запрос страницы по ключу не несёт смещения и идёт по индексу сортировки с условием на ключ.
  const { queries } = await captureQueries(() => listQueue(l1, { queue: 'all', sort: 'updated', after }));
  const ticketQuery = queries.find((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
  expect(ticketQuery?.text).not.toMatch(/offset \$\d+/i);
  const plan = await planOf(f.l1.actor, ticketQuery!);
  expect(plan, plan).toMatch(/Index Cond: .*modified_on/);
  expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('негодный ключ листания отклоняется; у сортировки по сроку ключ тоже есть (план HDT1, М4)', async () => {
  const l1 = staffCtx(f.l1);
  await expect(listQueue(l1, { queue: 'all', sort: 'updated', after: 'мусор' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listQueue(l1, { queue: 'all', sort: 'sla', after: '+_00000000-0000-0000-0000-000000000000' })).rejects.toMatchObject({ code: 'invalid_input' });
  const bySla = await listQueue(l1, { queue: 'all', sort: 'sla' });
  expect(bySla.nextCursor).toBeTruthy();
  expect(bySla.hasMore).toBe(true);
});

// Глубокая страница по сроку и по ожиданию клиента (план HDT1, М4): ключ листания становится границей индекса i33 или
// i34, смещения нет, таблица не сортируется. Строки без значения (ожидание клиента у большинства пусто) добираются
// вторым запросом по тому же индексу.
test.each([
  ['sla', 'hdt_tickets_i33'],
  ['client_waiting', 'hdt_tickets_i34'],
] as const)('глубокая страница очереди "Все" по сортировке %s идёт по ключу через %s', async (sort, index) => {
  const l1 = staffCtx(f.l1);
  let after: string | undefined;
  for (let page = 0; page < 3; page++) after = (await listQueue(l1, { queue: 'all', sort, ...(after ? { after } : {}) })).nextCursor ?? undefined;
  expect(after).toBeTruthy();
  const { result, queries } = await captureQueries(() => listQueue(l1, { queue: 'all', sort, after }));
  expect(result.items).toHaveLength(50);
  const keyed = queries.filter((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
  expect(keyed.length).toBeGreaterThan(0);
  for (const q of keyed) {
    expect(q.text).not.toMatch(/offset \$\d+/i);
    const plan = await planOf(f.l1.actor, q);
    expect(plan, plan).toContain(index);
    expect(plan, plan).toMatch(/Index Cond/);
    expect(plan, plan).not.toMatch(SEQ_SCAN);
    // Строк с ожиданием клиента мало: после границы индекса планировщик может досортировать их сам (Bitmap и Sort по
    // нескольким строкам). Таблица целиком при этом не читается, граница ключа стоит в Index Cond.
    if (sort === 'sla') expect(plan, plan).not.toMatch(/Sort/);
  }
});

test('следующее обращение по ключу: запросы без смещения и без полного просмотра (план HDT1, М4)', async () => {
  const l1 = staffCtx(f.l1);
  const list = await listQueue(l1, { queue: 'all', sort: 'sla', page: 20 });
  const { result, queries } = await captureQueries(() => nextInQueue(l1, { queue: 'all', sort: 'sla', afterNumber: list.items[10]!.number }));
  expect(result).toBe(list.items[11]!.number);
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const q of queries.filter((x) => /from "hdt_tickets"/.test(x.text))) expect(q.text).not.toMatch(/offset \$\d+/i);
  for (const plan of plans) {
    expect(plan, plan).not.toMatch(SEQ_SCAN);
    expect(plan, plan).not.toMatch(/Sort/);
  }
});

test('выгрузка очереди "Все" пачками по ключу: пачки идут по индексу сортировки, без сортировки таблицы (план HDT1, М2)', async () => {
  const { openQueueExport } = await import('@/modules/hdt/api');
  const { result, queries } = await captureQueries(async () => {
    const out = await openQueueExport(staffCtx(f.care), { queue: 'all', sort: 'updated' }, { batchSize: 500, maxRows: 1500 });
    let rows = 0;
    for await (const batch of out.batches()) rows += batch.length;
    return { out, rows };
  });
  expect(result.out.truncated).toBe(true);
  expect(result.rows).toBe(1500);
  const batches = queries.filter((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
  expect(batches).toHaveLength(3);
  for (const q of batches) {
    const plan = await planOf(f.care.actor, q);
    expect(plan, plan).not.toMatch(SEQ_SCAN);
    expect(plan, plan).not.toMatch(/Sort/);
  }
  // Подсчёт до первой строки файла останавливается на пределе + 1, а не считает всю таблицу.
  const probe = queries.find((q) => /count\(\*\)/.test(q.text) && /"capped"/.test(q.text));
  expect(probe, 'подсчёт с пределом не найден').toBeTruthy();
  expect(await planOf(f.care.actor, probe!)).toMatch(/Limit/);
});

test('счётчики статусов при поиске считаются по найденным id: страница берёт строки по ключу обращения (план HDT1, М10)', async () => {
  const l1 = staffCtx(f.l1);
  const { result, queries } = await captureQueries(() => listQueue(l1, { queue: 'all', sort: 'updated', q: 'SUP-4242' }, { statusCounts: true }));
  expect(result.items.map((item) => item.number)).toEqual([4242]);
  expect(Object.values(result.statusCounts ?? {}).reduce((sum, n) => sum + n, 0)).toBe(1);
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('ключ листания с негодной датой отклоняется как неверные данные, а не ошибкой базы (проверка волны 3)', async () => {
  const bad = '2026-13-45T99:99:99.000000Z_00000000-0000-0000-0000-000000000000';
  await expect(listQueue(staffCtx(f.l1), { queue: 'all', sort: 'updated', after: bad })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('строки с одним временем изменения на границе страниц не теряются и не повторяются (проверка волны 3)', async () => {
  // Пакетная задача пишет сотни строк одной транзакцией: время изменения у них одно.
  const root = await pools.root.connect();
  try {
    await root.query('begin');
    await root.query(`set local session_replication_role = replica`);
    await root.query(`update hdt_tickets set modified_on = date_trunc('second', now()) + interval '1 hour' where ticket_id in (select ticket_id from hdt_tickets order by ticket_id limit 130)`);
    await root.query('commit');
  } finally {
    root.release();
  }
  const l1 = staffCtx(f.l1);
  const seen: number[] = [];
  let after: string | undefined;
  for (let page = 0; page < 3; page++) {
    const list = await listQueue(l1, { queue: 'all', sort: 'updated', ...(after ? { after } : {}) });
    seen.push(...list.items.map((item) => item.number));
    after = list.nextCursor ?? undefined;
  }
  expect(new Set(seen).size).toBe(150);
  const same = (await pools.root.query(`select number from hdt_tickets where modified_on = (select max(modified_on) from hdt_tickets)`)).rows.map((r) => Number(r.number));
  expect(same).toHaveLength(130);
  for (const number of same) expect(seen, `SUP-${number}`).toContain(number);
});

// --- Поиск по тексту идёт по индексу (вопрос 19, решение владельца 24.11.2026; план W4, задача 2) ---

test('поиск сотрудника по тексту в очереди "Все" не просматривает таблицу обращений целиком', async () => {
  const l1 = staffCtx(f.l1);
  const { result, queries } = await captureQueries(() => listQueue(l1, { queue: 'all', sort: 'updated', q: 'обращение 4242' }));
  expect(result.items.length).toBeGreaterThan(0);
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('поиск клиента по тексту в своей организации не просматривает таблицу обращений целиком', async () => {
  const ctx = await clientCtx(f.aUser);
  const { queries } = await captureQueries(() => listTickets(ctx, { q: 'нагрузочное' }));
  const plans = await plansFor(f.aUser.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('событие "нет активности": просмотр молчащих обращений не читает таблицу обращений целиком (проверка M8, I5)', async () => {
  const { runNoActivityRules } = await import('@/modules/hdw/api/engine');
  const { saveRule, setRuleEnabled } = await import('@/modules/hdw/api/rules');
  const admin = staffCtx(f.adminStaff);
  const { ruleId } = await saveRule(admin, { name: 'Молчание', event: 'no_activity', hours: 24, conditions: { match: 'all', items: [{ field: 'priority', op: 'is', values: ['p1'] }] }, actions: [{ action: 'add_note', text: 'Молчание' }], isStop: false });
  await setRuleEnabled(admin, { ruleId, enabled: true });
  // Правило включено давно: граница включения не отсекает набор, просмотр идёт по всем открытым обращениям.
  await pools.root.query(`update hdw_rules set enabled_on = now() - interval '60 days' where rule_id = $1`, [ruleId]);
  const SYSTEM = { type: 'system', job: 'automation.process' } as const;
  const scan = await captureQueries(() => runNoActivityRules(SYSTEM));
  expect(scan.result.checked).toBeGreaterThan(1000);
  const plans = await plansFor(SYSTEM, scan.queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(3);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
}, 120_000);

// --- Гибридный поиск подсказки и похожих идей (замер подготовки M9, задача 4) ---

test('гибридный поиск соединяет со списками только найденные документы, а не каждый документ индекса', async () => {
  const { setEmbedderForTests } = await import('@/modules/hdk/embeddings');
  const { createStubEmbedder, stubVector } = await import('@/modules/hdk/embeddings/stub');
  const { suggestForClient } = await import('@/modules/hdk/api/suggest');
  const { seedBulkSolutions } = await import('./helpers/bulk');
  setEmbedderForTests(createStubEmbedder());
  try {
    await seedBulkSolutions(300, stubVector);
    const ctx = await clientCtx(f.aUser);
    const { result, queries } = await captureQueries(() => suggestForClient(ctx, { text: 'накладная печатается пустым листом', sessionId: crypto.randomUUID(), locale: 'ru' }));
    expect(result.items.length).toBeGreaterThan(0);
    const hybrid = queries.find((q) => /from hdk_search_documents d, q/.test(q.text));
    expect(hybrid, 'запрос гибридного поиска не найден').toBeTruthy();
    const plan = await planOf(f.aUser.actor, hybrid!);
    // Выдача строится от объединения трёх списков (до 60 строк); вектор читается только смысловым списком.
    expect(plan, plan).toMatch(/Append\s*\n\s*->\s*CTE Scan on fts/);
    expect(hybrid!.text).not.toMatch(/d\.embedding,/);
  } finally {
    setEmbedderForTests(null);
  }
});

// Очередь "Все" по сроку и по ожиданию клиента и похожие обращения (аудит удобства 06.12.2026, П8; план UX7,
// решение 11; миграция 0304): первая страница берётся по индексу в порядке показа, без сортировки всей таблицы.
test.each([
  ['sla', 'hdt_tickets_i33'],
  ['client_waiting', 'hdt_tickets_i34'],
] as const)('очередь "Все" по сортировке %s идёт по индексу %s, без сортировки таблицы', async (sort, index) => {
  const { result, queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue: 'all', sort }));
  expect(result.items.length).toBeGreaterThan(0);
  const ticketQuery = queries.find((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
  const plan = await planOf(f.l1.actor, ticketQuery!);
  expect(plan, plan).toContain(index);
  expect(plan, plan).not.toMatch(SEQ_SCAN);
  expect(plan, plan).not.toMatch(/Sort/);
});

// Свой предел: под нагрузкой полного прогона 37 с при пределе набора 30 с (план AU2, И3-4).
test('похожие обращения по подписи ошибки и по модулю идут по индексам в порядке показа, без сортировки', async () => {
  const { getAgentTicket, similarTicketsFor } = await import('@/modules/hdt/api');
  // 20 модулей на 50 тысяч обращений (по 2500 на модуль), у каждого десятого обращения одна из двух подписей ошибки
  // (по 2500 на подпись): при 100 строках на подпись планировщику дешевле прочитать их все и отсортировать, порядок
  // индекса выгоден, когда строк значения много, а показать нужно первые пять.
  await pools.root.query(`insert into hdr_product_modules (code, name) select 'plan-m' || g, '{"ru": "Модуль"}' from generate_series(1, 20) g`);
  // Без триггеров, как заливка набора: 50 тысяч строк обновляются одной командой.
  const root = await pools.root.connect();
  try {
    await root.query(`set session_replication_role = replica`);
    await root.query(
      `update hdt_tickets t set module_id = m.module_id, error_signature = case when t.number % 10 = 3 then 'sig-' || (t.number / 10 % 2) end
         from (select module_id, row_number() over (order by code) - 1 as n from hdr_product_modules where code like 'plan-m%') m
        where m.n = t.number % 20`,
    );
  } finally {
    await root.query(`set session_replication_role = origin`).catch(() => undefined);
    root.release();
  }
  // Обращение с подписью: похожие ищутся по подписи. Обращение без подписи: сразу по модулю.
  const moduleOf = `(select module_id from hdr_product_modules where code = 'plan-m1')`;
  await pools.root.query(`update hdt_tickets set module_id = ${moduleOf}, error_signature = 'sig-1' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  await pools.root.query(`update hdt_tickets set module_id = ${moduleOf}, error_signature = null where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await analyzeAll();
  const l1 = staffCtx(f.l1);
  const planFor = async (number: number) => {
    const page = (await getAgentTicket(l1, number))!;
    const { result, queries } = await captureQueries(() => similarTicketsFor(l1, page.facts));
    expect(result.length).toBeGreaterThan(0);
    const first = queries.find((q) => /from "hdt_tickets"/.test(q.text) && /order by/i.test(q.text));
    return planOf(f.l1.actor, first!);
  };
  const bySignature = await planFor(f.tickets.aOrg.number);
  expect(bySignature, bySignature).toContain('hdt_tickets_i32');
  expect(bySignature, bySignature).not.toMatch(/Sort|Seq Scan/);
  // По модулю берутся 200 новых из 2500: планировщик вправе прочитать строки модуля по индексу выборкой и отсортировать
  // их (Bitmap Index Scan по hdt_tickets_i31 и Sort). Главное: индекс модуля используется, полного просмотра нет.
  const byModule = await planFor(f.tickets.aMine.number);
  expect(byModule, byModule).toContain('hdt_tickets_i31');
  expect(byModule, byModule).not.toMatch(/Seq Scan/);
}, 120_000);

// --- Отборы очереди, очереди продаж и ожидания AI, выгрузка (план HDT1, пункт М3) ---

test.each([
  ['priority', { priority: 'p1' }],
  ['status', { status: 'in_progress' }],
  ['assignee', { assignee: 'none' }],
  ['channel', { channel: 'email' }],
] as const)('очередь "Все" с отбором %s не просматривает таблицу обращений целиком', async (_name, filter) => {
  const { queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue: 'all', ...filter }));
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('очередь "Все" с отбором организации идёт по индексу организации', async () => {
  const { queries } = await captureQueries(() => listQueue(staffCtx(f.l1), { queue: 'all', org: f.orgA.orgId }));
  const plans = await plansFor(f.l1.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test.each(['sales', 'ai_waiting'] as const)('первая страница очереди %s идёт по индексу', async (queue) => {
  const { queries } = await captureQueries(() => listQueue(staffCtx(f.care), { queue }));
  const plans = await plansFor(f.care.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});

test('выгрузка очереди "Новые" в CSV не просматривает таблицу обращений целиком', async () => {
  const { exportQueue } = await import('@/modules/hdt/api');
  const { result, queries } = await captureQueries(() => exportQueue(staffCtx(f.care), { queue: 'new' }));
  expect(result.rows.length).toBeGreaterThan(0);
  const plans = await plansFor(f.care.actor, queries, 'hdt_tickets');
  expect(plans.length).toBeGreaterThan(0);
  for (const plan of plans) expect(plan, plan).not.toMatch(SEQ_SCAN);
});
