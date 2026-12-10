import { beforeEach, describe, expect, test } from 'vitest';
import { getAgentTicket, getTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import type { Actor } from '@/db/with-actor';
import { type Captured, captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// История обращения частями (аудит 23.11.2026, находка P11; план W2, задача 6): страница читает последние 50
// записей, остальные по ссылке "Показать раньше". Раньше читалась вся переписка, сколько бы её ни было.

let f: Fixture;
let ticketId: string;
let number: number;

/** 300 сообщений клиента и сотрудника, каждое пятое внутренняя заметка, и 30 событий. Времена идут подряд, часть совпадает. */
beforeEach(async () => {
  f = await seedTwoOrgs();
  ticketId = f.tickets.aOrg.ticketId;
  number = f.tickets.aOrg.number;
  const root = await pools.root.connect();
  try {
    await root.query('begin');
    await root.query(`set local session_replication_role = replica`);
    await root.query(
      `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, created_on)
       select $1, $2, case when g % 2 = 0 then $3::uuid else $4::uuid end, case when g % 2 = 0 then 'client' else 'staff' end,
              'Сообщение ' || g, g % 5 = 1, now() + interval '1 minute' + ((g / 3) || ' seconds')::interval
         from generate_series(1, 300) g`,
      [f.orgA.orgId, ticketId, f.aUser.userId, f.l1.userId],
    );
    await root.query(
      `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, actor_id, payload, is_internal, created_on)
       select $1, $2, 'priority', 'staff', $3, jsonb_build_object('from', 'p3', 'to', 'p2', 'n', g), true, now() + interval '1 minute' + ((g * 3) || ' seconds')::interval
         from generate_series(1, 30) g`,
      [f.orgA.orgId, ticketId, f.l1.userId],
    );
    await root.query('commit');
  } finally {
    root.release();
  }
});

const idsOf = (view: NonNullable<Awaited<ReturnType<typeof getAgentTicket>>>) => view.timeline.map((entry) => `${entry.type}:${entry.id}`);

test('страница обращения сотрудника показывает последние 50 записей и говорит, что есть раньше', async () => {
  const { result: view, queries } = await captureQueries(() => getAgentTicket(staffCtx(f.l1), number));
  expect(view?.timeline).toHaveLength(50);
  expect(view?.hasEarlier).toBe(true);
  expect(view?.shown).toBe(50);
  const last = view?.timeline.at(-1);
  expect(last?.type === 'message' ? last.body : null).toBe('Сообщение 300');
  // Вся переписка из базы не читается: каждый запрос к сообщениям и событиям ограничен.
  const unbounded = queries.filter((q) => /from "?hdt_ticket_(messages|events)"?/.test(q.text) && !/limit|in \(/i.test(q.text) && !/max\(/i.test(q.text));
  expect(unbounded.map((q) => q.text.slice(0, 120))).toEqual([]);
});

test('"показать раньше" добавляет следующие 50 без пропусков и повторов, даже при одинаковом времени записей', async () => {
  const l1 = staffCtx(f.l1);
  const page1 = idsOf((await getAgentTicket(l1, number))!);
  const page2 = idsOf((await getAgentTicket(l1, number, { shown: 100 }))!);
  const page3 = idsOf((await getAgentTicket(l1, number, { shown: 150 }))!);
  expect(page2).toHaveLength(100);
  expect(new Set(page2).size).toBe(100);
  expect(page2.slice(50)).toEqual(page1);
  expect(page3.slice(50)).toEqual(page2);
  // Вся история: 300 сообщений, 30 событий и записи заготовки, ни одной не потеряно.
  const all = (await getAgentTicket(l1, number, { shown: 1000 }))!;
  expect(all.hasEarlier).toBe(false);
  const total = (await pools.root.query(`select (select count(*) from hdt_ticket_messages where ticket_id = $1)::int + (select count(*) from hdt_ticket_events where ticket_id = $1 and kind <> 'created')::int as n`, [ticketId])).rows[0].n;
  expect(all.timeline).toHaveLength(total);
  expect(idsOf(all).slice(-150)).toEqual(page3);
});

test('версия страницы и граница "новое" считаются по всей истории, а не по показанной части', async () => {
  const l1 = staffCtx(f.l1);
  const short = (await getAgentTicket(l1, number))!;
  const full = (await getAgentTicket(l1, number, { shown: 1000 }))!;
  expect(short.version).toBe(full.version);
  // Негодное значение параметра не ломает страницу: показываются последние 50.
  for (const bad of ['abc', -5, 0, 1e9, null]) expect((await getAgentTicket(l1, number, { shown: bad }))?.timeline.length).toBeGreaterThanOrEqual(50);
  expect((await getAgentTicket(l1, number, { shown: 1e9 }))?.shown).toBe(1000);
});

test('клиент видит последние 50 своих записей, внутренних нет ни на одной странице', async () => {
  const ctx = await clientCtx(f.aUser);
  const first = (await getTicket(ctx, number))!;
  expect(first.messages.length + first.events.length).toBe(50);
  expect(first.hasEarlier).toBe(true);
  expect(first.messages.at(-1)?.body).toBe('Сообщение 300');
  const all = (await getTicket(ctx, number, { shown: 1000 }))!;
  expect(all.hasEarlier).toBe(false);
  const visible = (await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and not is_internal`, [ticketId])).rows[0].n;
  expect(all.messages).toHaveLength(visible);
  expect(all.messages.some((m) => /^Сообщение (1|6|11|296)$/.test(m.body))).toBe(false);
  expect(all.events.every((e) => e.kind !== 'priority')).toBe(true);
  // Страницы вложены: вторая страница заканчивается первой.
  const second = (await getTicket(ctx, number, { shown: 100 }))!;
  expect(second.messages.slice(-first.messages.length).map((m) => m.messageId)).toEqual(first.messages.map((m) => m.messageId));
});

// Вложения окна (аудит удобства 06.12.2026, П7; план UX7, решение 10): страница читает файлы только показанных
// сообщений и файлы без сообщения, а не все файлы обращения.
describe('вложения окна истории', () => {
  /** По чистому файлу на каждое из 300 сообщений: имя файла повторяет текст сообщения. */
  beforeEach(async () => {
    await pools.root.query(
      `insert into hdt_attachments (org_id, ticket_id, message_id, uploader_id, storage_key, file_name, mime, size, scan_status, is_internal)
       select m.org_id, m.ticket_id, m.message_id, m.author_id, 'files/' || m.org_id || '/' || m.message_id, m.body || '.png', 'image/png', 10, 'clean', false
         from hdt_ticket_messages m where m.ticket_id = $1 and m.body like 'Сообщение %'`,
      [ticketId],
    );
  });

  /** Сколько строк вложений вернул запрос страницы под актором: так же, как его выполнил портал. */
  const attachmentRows = async (actor: Actor, queries: Captured[]) => {
    const found = queries.filter((q) => /from "hdt_attachments"/.test(q.text));
    expect(found).toHaveLength(1);
    return asActor(pools.app, actor, async (client) => (await client.query({ text: found[0]!.text, values: found[0]!.values })).rowCount ?? 0);
  };
  /**
   * Файлы обращения без сообщения, которые видит читатель. Сотрудник видит все. Клиент по политике
   * hdt_attachments_client_select (миграция 0017) только не внутренние и только чистые или загруженные им самим:
   * непроверенный файл администратора клиента (набор seedTwoOrgs) ему не виден.
   */
  const looseCount = async (clientId: string | null) =>
    (
      await pools.root.query(
        `select count(*)::int as n from hdt_attachments
          where ticket_id = $1 and message_id is null and ($2::uuid is null or (not is_internal and (scan_status = 'clean' or uploader_id = $2::uuid)))`,
        [ticketId, clientId],
      )
    ).rows[0].n as number;

  test('сотрудник: читаются файлы показанных сообщений и файлы без сообщения, у каждого сообщения свой файл', async () => {
    const { result: view, queries } = await captureQueries(() => getAgentTicket(staffCtx(f.l1), number));
    const messages = view!.timeline.filter((entry) => entry.type === 'message');
    expect(messages.length).toBeGreaterThan(0);
    for (const m of messages) expect(m.attachments.map((a) => a.fileName)).toEqual([`${m.body}.png`]);
    const loose = await looseCount(null);
    expect(loose).toBeGreaterThan(0);
    expect(view!.attachments).toHaveLength(loose);
    // 300 файлов у обращения, но прочитаны только файлы окна (не больше 50 сообщений) и файлы без сообщения.
    expect(await attachmentRows(f.l1.actor, queries)).toBe(messages.length + loose);
  });

  test('клиент: то же для своей страницы, файлы внутренних заметок не видны', async () => {
    const ctx = await clientCtx(f.aUser);
    const { result: view, queries } = await captureQueries(() => getTicket(ctx, number));
    expect(view!.messages.length).toBeGreaterThan(0);
    for (const m of view!.messages) expect(m.attachments.map((a) => a.fileName)).toEqual([`${m.body}.png`]);
    const loose = await looseCount(f.aUser.userId);
    expect(loose).toBeGreaterThan(0);
    expect(view!.attachments).toHaveLength(loose);
    expect(await attachmentRows(f.aUser.actor, queries)).toBe(view!.messages.length + loose);
  });

  test('без сообщений в окне читаются только файлы без сообщения', async () => {
    await pools.root.query(`delete from hdt_attachments where ticket_id = $1 and message_id is not null`, [ticketId]);
    const view = (await getAgentTicket(staffCtx(f.l1), number))!;
    expect(view.attachments).toHaveLength(await looseCount(null));
    expect(view.timeline.filter((entry) => entry.type === 'message').every((m) => m.type === 'message' && m.attachments.length === 0)).toBe(true);
  });
});
