import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { openEventStream, STREAMS_PER_USER } from '@/modules/hdc/api';
import { setListenFactoryForTests } from '@/modules/hdc/testing';
import { getTicket } from '@/modules/hdt/api';
import { liveChangedSince, liveTicketId, liveTicketVisible } from '@/modules/hdt/api/live';
import { rootWithoutTriggers } from './helpers/agent';
import { appUrl, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C0, поток Б: поток событий (ТЗ 19.9, 19.15; C-T12, C-T13; строка изоляции C-I1). Уведомления идут из настоящей
// базы через NOTIFY hub_tickets (миграция 0263), поток читается так, как его читает браузер.

beforeEach(() => setListenFactoryForTests(() => new Client({ connectionString: appUrl })));
afterEach(() => setListenFactoryForTests(null));

type Reader = { events: string[]; next(kind: string, ms?: number): Promise<void>; abort(): void; closed: Promise<void> };

/** Открывает поток и копит имена событий. */
function read(opts: Partial<Parameters<typeof openEventStream>[0]> & { userId: string; ticketId: string | null }): Reader {
  const controller = new AbortController();
  const response = openEventStream({ signal: controller.signal, staff: false, queue: false, resumed: false, recheck: async () => true, ...opts });
  const events: string[] = [];
  const cursor = { at: 0 };
  const waiters: { kind: string; done: () => void }[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  const closed = (async () => {
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const kind = /^event: (.+)$/m.exec(block)?.[1];
        if (!kind) continue;
        events.push(kind);
        for (const w of waiters.filter((x) => x.kind === kind)) w.done();
      }
    }
  })();
  return {
    events,
    abort: () => controller.abort(),
    closed,
    // Ждёт событие после уже разобранных: пришедшее раньше вызова тоже засчитывается.
    next: (kind, ms = 2000) =>
      new Promise<void>((resolve, reject) => {
        const at = events.indexOf(kind, cursor.at);
        if (at >= 0) {
          cursor.at = at + 1;
          return resolve();
        }
        const timer = setTimeout(() => reject(new Error(`нет события ${kind} за ${ms} мс, пришли: ${events.join(', ')}`)), ms);
        waiters.push({ kind, done: () => (clearTimeout(timer), (cursor.at = events.length), resolve()) });
      }),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

test('сотрудник получает сигнал о новом сообщении и заметке своего обращения не позже 2 секунд (19.9)', async () => {
  const f = await seedTwoOrgs();
  const stream = read({ userId: f.l1.userId, staff: true, ticketId: f.tickets.aOrg.ticketId });
  await stream.next('ready');
  await settle();
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Заметка', true)`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  await stream.next('changed');
  stream.abort();
  await stream.closed;
});

test('клиент не получает событий чужой организации и внутренних заметок своего обращения (C-I1, C-T12)', async () => {
  const f = await seedTwoOrgs();
  const stream = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId });
  await stream.next('ready');
  await settle();
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body) values ($1, $2, $3, 'client', 'Чужое')`, [f.orgB.orgId, f.tickets.bOrg.ticketId, f.bUser.userId]);
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Внутреннее', true)`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  await settle();
  expect(stream.events).toEqual(['ready']);
  // Публичный ответ сотрудника клиент получает.
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body) values ($1, $2, $3, 'staff', 'Ответ')`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  await stream.next('changed');
  stream.abort();
});

test('подписаться можно только на видимое обращение: чужое и личное коллеги не находится (C-I1)', async () => {
  const f = await seedTwoOrgs();
  expect(await liveTicketId(f.aUser.actor, String(f.tickets.aOrg.number))).toBe(f.tickets.aOrg.ticketId);
  expect(await liveTicketId(f.aUser.actor, `SUP-${f.tickets.bOrg.number}`)).toBeNull();
  expect(await liveTicketId(f.aUser.actor, String(f.tickets.aPrivate.number))).toBeNull();
  expect(await liveTicketVisible(f.bUser.actor, f.tickets.aOrg.ticketId)).toBe(false);
  expect(await liveTicketId(f.l1.actor, String(f.tickets.bOrg.number))).toBe(f.tickets.bOrg.ticketId);
});

test('плашка очереди: сотрудник получает сигнал о новом обращении, клиент такой подписки не имеет', async () => {
  const f = await seedTwoOrgs();
  const stream = read({ userId: f.l1.userId, staff: true, ticketId: null, queue: true });
  await stream.next('ready');
  await settle();
  await pools.root.query(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
     values ($1, $2, 'question', 'minor', 'p3', 'org', 'Новое', 'Текст', 'ru', 'portal')`,
    [f.orgA.orgId, f.aUser.userId],
  );
  await stream.next('created');
  stream.abort();
});

test('не больше трёх потоков на пользователя, четвёртый получает отказ (C-T13)', async () => {
  const f = await seedTwoOrgs();
  const open = Array.from({ length: STREAMS_PER_USER }, () => read({ userId: f.l1.userId, staff: true, ticketId: f.tickets.aOrg.ticketId }));
  await Promise.all(open.map((s) => s.next('ready')));
  const extra = read({ userId: f.l1.userId, staff: true, ticketId: f.tickets.aOrg.ticketId });
  await extra.next('limit');
  await extra.closed;
  for (const s of open) s.abort();
});

test('переподключение с Last-Event-ID получает resync, перепроверка права закрывает поток, служебная строка идёт (C-T12)', async () => {
  const f = await seedTwoOrgs();
  const resumed = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId, resumed: true });
  await resumed.next('resync');
  resumed.abort();
  let allowed = true;
  const checked = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId, recheck: async () => allowed, timers: { recheckMs: 100 } });
  await checked.next('ready');
  allowed = false;
  await checked.closed;
  const limited = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId, timers: { maxMs: 150 } });
  await limited.closed;
  expect(limited.events).toEqual(['ready']);
});

test('смена исполнителя приходит сотруднику, но не клиенту; изменение до открытия потока приходит первым сигналом (проверка C0)', async () => {
  const f = await seedTwoOrgs();
  const client = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId });
  const staff = read({ userId: f.l1.userId, staff: true, ticketId: f.tickets.aOrg.ticketId });
  await Promise.all([client.next('ready'), staff.next('ready')]);
  await settle();
  await pools.root.query(`update hdt_tickets set assignee_id = $2 where ticket_id = $1`, [f.tickets.aOrg.ticketId, f.care.userId]);
  await staff.next('changed');
  await settle();
  expect(client.events).toEqual(['ready']);
  client.abort();
  staff.abort();
  const late = read({ userId: f.aUser.userId, ticketId: f.tickets.aOrg.ticketId, initial: 'changed' });
  await late.next('changed');
  late.abort();
});

test('клиентский поток не повторяет показанную запись и видит ответ на микросекунду позже', async () => {
  const f = await seedTwoOrgs();
  const ticket = f.tickets.aOrg;
  const first = new Date(Date.now() + 60_000).toISOString().replace(/\.\d{3}Z$/, '.123456Z');
  async function reply(at: string) {
    const { rows } = await pools.root.query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body)
        values ($1, $2, $3, 'staff', 'Уточнение') returning message_id`,
      [f.orgA.orgId, ticket.ticketId, f.l1.userId],
    );
    await rootWithoutTriggers('update hdt_ticket_messages set created_on = $1 where message_id = $2', [at, rows[0].message_id]);
  }
  await reply(first);
  const view = await getTicket(f.aUser, ticket.number);
  expect(view?.liveSince).toBe(first);
  expect(await liveChangedSince(f.aUser.actor, ticket.ticketId, view!.liveSince)).toBe(false);
  await reply(first.replace('456Z', '457Z'));
  expect(await liveChangedSince(f.aUser.actor, ticket.ticketId, view!.liveSince)).toBe(true);
});

test('проверка запасного опроса: изменение после времени показа видит сотрудник, внутреннюю заметку клиент не видит (П1, C-I1)', async () => {
  const f = await seedTwoOrgs();
  const since = new Date(Date.now() + 1000);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  expect(await liveChangedSince(f.l1.actor, f.tickets.aOrg.ticketId, since)).toBe(false);
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Заметка', true)`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  expect(await liveChangedSince(f.l1.actor, f.tickets.aOrg.ticketId, since)).toBe(true);
  expect(await liveChangedSince(f.aUser.actor, f.tickets.aOrg.ticketId, since)).toBe(false);
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Ответ', false)`, [
    f.orgA.orgId,
    f.tickets.aOrg.ticketId,
    f.l1.userId,
  ]);
  expect(await liveChangedSince(f.aUser.actor, f.tickets.aOrg.ticketId, since)).toBe(true);
});
