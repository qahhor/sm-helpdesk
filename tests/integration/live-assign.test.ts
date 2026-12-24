import { beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { aiHandoff } from '@/modules/hdt/api/ai';
import { assignLiveChat, availabilityTick, distributeWaitingChats, listAvailability, setAvailability, setMaxLiveChats, signOutAvailability } from '@/modules/hdt/api/availability';
import { chatMinute, sendChatMessage } from '@/modules/hdt/api/chat';
import { chatsBoard } from '@/modules/hdt/api/chats-board';
import { editShift } from '@/modules/hdt/api/shift';
import { createTicket, getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, enableChat, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C3, поток А (ТЗ 19.9, CH-38, CH-39; план C3, решения 4-6; решение 0268, ответ 1): доступность сотрудников и
// распределение живых чатов. Понедельник 07.12.2026, 11:00 по Ташкенту: рабочее время календаря по умолчанию.

const SYSTEM: SystemActor = { type: 'system', job: 'chat.assign' };
const NOW = new Date('2026-12-07T06:00:00.000Z');
const NIGHT = new Date('2026-12-07T18:00:00.000Z');
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Чат с поддержкой по умолчанию выключен (решение 0304): организациям набора его включают.
  await enableChat(f.orgA.orgId, f.orgB.orgId);
});

/** Живой чат клиента, где помощник уже передал обращение (ждёт сотрудника). */
async function waitingChat(body: string, member = f.aUser): Promise<string> {
  const { ticketId } = await sendChatMessage(await clientCtx(member), { body });
  await pools.root.query(`update hdt_tickets set ai_state = 'handed_off', assignee_id = null where ticket_id = $1`, [ticketId]);
  return ticketId;
}
test('чат за первыми 200 доступен по тексту, в итоговом отборе нет ложного ограничения', async () => {
  const id = await waitingChat('Первый вопрос');
  await pools.root.query(`insert into hdt_tickets
    (org_id,author_id,type,impact,priority,title,description,locale,source,mode,queue,status,ai_state)
    select org_id,author_id,type,impact,priority,'Другой вопрос','Другой вопрос',locale,source,mode,queue,status,ai_state
    from hdt_tickets cross join generate_series(1,200) where ticket_id=$1`,[id]);
  const ctx = staffCtx(f.l1);
  const last = await pools.root.query(`update hdt_tickets set title='Накладная не печатается'
    where ticket_id=(select ticket_id from hdt_tickets where mode='live' and title='Другой вопрос'
      order by created_on desc,number desc limit 1) returning number`);
  const number = Number(last.rows[0].number);
  const first = await chatsBoard(ctx);
  expect(first.limited).toBe(true);
  expect(first.waiting.map(row => row.number)).not.toContain(number);
  const found = await chatsBoard(ctx, 'yfrkflyfz');
  expect(found.waiting.map(row => row.number)).toEqual([number]);
  expect(found.limited).toBe(false);
});

test('поиск чата по номеру и последней открытой реплике учитывает раскладку', async () => {
  const id = await waitingChat('Оплата не проходит в кассе');
  const ctx = staffCtx(f.l1);
  const number = (await pools.root.query('select number from hdt_tickets where ticket_id = $1',[id])).rows[0].number;
  expect((await chatsBoard(ctx,'jgkfnf')).waiting.map(row=>row.number)).toContain(Number(number));
  expect((await chatsBoard(ctx,'#'+number)).waiting).toHaveLength(1);
  expect((await chatsBoard(ctx,'#99999999')).waiting).toHaveLength(0);
});
const assigneeOf = (ticketId: string) => pools.root.query(`select assignee_id from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0].assignee_id as string | null);
/** На линии без распределения ждущих чатов: строка напрямую (выход на линию через сервис проверяет отдельный тест). */
const online = (member: { userId: string }, now = NOW) =>
  pools.root.query(
    `insert into hdt_agent_availability (user_id, status, seen_on) values ($1, 'online', $2) on conflict (user_id) do update set status = 'online', seen_on = $2`,
    [member.userId, now],
  );

test('состояние: сотрудник линии выходит на линию, роль без чатов получает отказ, предел меняет только администратор', async () => {
  await setAvailability(staffCtx(f.l1), { status: 'online' }, NOW);
  const row = (await pools.root.query(`select status, max_live_chats, seen_on from hdt_agent_availability where user_id = $1`, [f.l1.userId])).rows[0];
  expect(row).toMatchObject({ status: 'online', max_live_chats: 4 });
  expect(new Date(row.seen_on).getTime()).toBe(NOW.getTime());
  const product = await staffWithRole('product');
  await expect(setAvailability(staffCtx(product), { status: 'online' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setMaxLiveChats(staffCtx(f.l1), { userId: f.l1.userId, max: 6 })).rejects.toMatchObject({ code: 'forbidden' });
  await setMaxLiveChats(staffCtx(f.adminStaff), { userId: f.l1.userId, max: 6 });
  // Смена предела в журнале аудита (проверка C3, находка 9).
  expect((await pools.root.query(`select diff from hdc_audit_log where action = 'staff.max_live_chats_changed' and object_id = $1`, [f.l1.userId])).rows).toEqual([{ diff: { from: 4, to: 6 } }]);
  expect((await listAvailability(staffCtx(f.care))).find((r) => r.userId === f.l1.userId)).toMatchObject({ status: 'online', maxLiveChats: 6, liveChats: 0 });
  // Сотрудник не задаёт чужое состояние даже запросом мимо сервиса: защитный триггер базы.
  await expect(asActor(pools.app, f.adminStaff.actor, (c) => c.query(`update hdt_agent_availability set status = 'offline' where user_id = $1`, [f.l1.userId]))).rejects.toThrow(/только себе/);
});

test('чат получает сотрудник линии с наименьшей загрузкой, при равенстве тот, кому чат назначали раньше', async () => {
  const second = await staffWithRole('agent_l1');
  const c1 = await waitingChat('Первый');
  const c2 = await waitingChat('Второй', f.aAdmin);
  const c3 = await waitingChat('Третий', f.bUser);
  await online(f.l1);
  await online(second);
  const first = await assignLiveChat(SYSTEM, c1, NOW);
  expect(first).toHaveProperty('assignedTo');
  const firstId = (first as { assignedTo: string }).assignedTo;
  // У одного уже есть чат: следующий уходит второму.
  await assignLiveChat(SYSTEM, c2, NOW);
  expect(await assigneeOf(c2)).not.toBe(firstId);
  // Нагрузка равна (по одному): тот, кому назначали раньше всех.
  await assignLiveChat(SYSTEM, c3, NOW);
  expect(await assigneeOf(c3)).toBe(firstId);
  const event = (await pools.root.query(`select payload, is_internal, actor_type from hdt_ticket_events where ticket_id = $1 and kind = 'assignee'`, [c1])).rows[0];
  expect(event).toMatchObject({ is_internal: true, actor_type: 'system', payload: { from: null, to: firstId, live: true } });
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = $1 and action = 'ticket.assigned'`, [c1])).rows[0].n).toBe(1);
});

test('предел не превышается: лишний чат ждёт и достаётся вышедшему на линию', async () => {
  const c1 = await waitingChat('Первый');
  const c2 = await waitingChat('Второй', f.aAdmin);
  await online(f.l1);
  await setMaxLiveChats(staffCtx(f.adminStaff), { userId: f.l1.userId, max: 1 });
  expect(await assignLiveChat(SYSTEM, c1, NOW)).toEqual({ assignedTo: f.l1.userId });
  expect(await assignLiveChat(SYSTEM, c2, NOW)).toEqual({ skipped: 'nobody' });
  const second = await staffWithRole('agent_l1');
  await setAvailability(staffCtx(second), { status: 'online' }, NOW);
  // Выход на линию сам распределяет ждущие чаты; повтор ничего не меняет.
  expect(await assigneeOf(c2)).toBe(second.userId);
  expect(await distributeWaitingChats(SYSTEM, NOW)).toBe(0);
});

test('одновременные передачи при пределе 1 не назначают двух чатов одному сотруднику', async () => {
  const ids = [await waitingChat('Первый'), await waitingChat('Второй', f.aAdmin), await waitingChat('Третий', f.bUser)];
  await online(f.l1);
  await setMaxLiveChats(staffCtx(f.adminStaff), { userId: f.l1.userId, max: 1 });
  const results = await Promise.all(ids.map((id) => assignLiveChat(SYSTEM, id, NOW)));
  expect(results.filter((r) => 'assignedTo' in r)).toHaveLength(1);
});

test('ZC4. При двух передачах лимит источника действует вместе с общим пределом чатов', async () => {
  const ids = [await waitingChat('Первый'), await waitingChat('Второй', f.aAdmin)];
  await online(f.l1);
  const admin = staffCtx(f.adminStaff);
  const config = { kind: 'limit', source: 'chat', userId: f.l1.userId, capacity: 1 };
  await editShift(admin, config);
  const results = await Promise.all(ids.map((id) => assignLiveChat(SYSTEM, id, NOW)));
  expect(results.filter((r) => 'assignedTo' in r)).toEqual([{ assignedTo: f.l1.userId }]);
  const waiting = ids[results.findIndex((r) => 'skipped' in r && r.skipped === 'nobody')];
  expect(waiting).toBeDefined();
  await editShift(admin, { ...config, capacity: 0 });
  expect(await assignLiveChat(SYSTEM, waiting!, NOW)).toEqual({ assignedTo: f.l1.userId });
});

test('не на линии, отошёл, без рабочего места дольше 10 минут и нерабочее время: чат не назначается', async () => {
  const chat = await waitingChat('Вопрос');
  await setAvailability(staffCtx(f.l1), { status: 'away' }, NOW);
  expect(await assignLiveChat(SYSTEM, chat, NOW)).toEqual({ skipped: 'nobody' });
  await online(f.l1, new Date(NOW.getTime() - 11 * 60_000));
  expect(await assignLiveChat(SYSTEM, chat, NOW)).toEqual({ skipped: 'nobody' });
  // Задача chat.tick переводит такого сотрудника в "Не на линии".
  expect((await availabilityTick(SYSTEM, NOW)).offline).toBeGreaterThanOrEqual(1);
  expect((await pools.root.query(`select status from hdt_agent_availability where user_id = $1`, [f.l1.userId])).rows[0].status).toBe('offline');
  await online(f.l1, NIGHT);
  expect(await assignLiveChat(SYSTEM, chat, NIGHT)).toEqual({ skipped: 'off_hours' });
});

test('передача помощником в живом чате назначает сотрудника; обычное обращение не назначается', async () => {
  const { ticketId } = await sendChatMessage(await clientCtx(f.aUser), { body: 'Нужен сотрудник' });
  await pools.root.query(`update hdt_tickets set ai_state = 'active', assignee_id = null where ticket_id = $1`, [ticketId]);
  await online(f.l1);
  await aiHandoff(SYSTEM, { ticketId, reason: 'customer_request', questionIds: [], now: NOW });
  expect(await assigneeOf(ticketId)).toBe(f.l1.userId);

  const portal = await createTicket(await clientCtx(f.aAdmin), { description: 'Обычное обращение', type: 'bug', impact: 'minor', locale: 'ru' });
  const portalId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [portal.number])).rows[0].ticket_id as string;
  await pools.root.query(`update hdt_tickets set ai_state = 'active', assignee_id = null where ticket_id = $1`, [portalId]);
  await aiHandoff(SYSTEM, { ticketId: portalId, reason: 'customer_request', questionIds: [], now: NOW });
  expect(await assigneeOf(portalId)).toBeNull();
});

const ticketState = (ticketId: string) =>
  pools.root.query(`select mode, live_sla_on, first_response_due_on, assignee_id from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const replyMails = (ticketId: string) =>
  pools.root.query(`select channel from hdn_outbox where ticket_id = $1 and template = 'ticket_reply' order by created_on`, [ticketId]).then((r) => r.rows.map((x) => x.channel as string));

test('срок первого ответа живого чата: 3 рабочие минуты от назначения; переход в обычный режим возвращает срок по приоритету', async () => {
  const chat = await waitingChat('Вопрос');
  await online(f.l1);
  await assignLiveChat(SYSTEM, chat, NOW);
  const live = await ticketState(chat);
  expect(new Date(live.live_sla_on).getTime()).toBe(NOW.getTime());
  expect(new Date(live.first_response_due_on).getTime()).toBe(NOW.getTime() + 3 * 60_000);
  // Сообщение записано настоящим временем: молчание отсчитывается от более позднего из NOW и часов (тест не зависит от
  // того, когда его запускают).
  const silent = new Date(Math.max(NOW.getTime(), Date.now()) + 11 * 60_000);
  expect((await chatMinute(SYSTEM, silent)).silenced).toBe(1);
  const after = await ticketState(chat);
  expect(after).toMatchObject({ mode: 'async', live_sla_on: null, assignee_id: f.l1.userId });
  expect(new Date(after.first_response_due_on).getTime()).toBeGreaterThan(NOW.getTime() + 3 * 60_000);
  expect((await pools.root.query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'mode'`, [chat])).rows).toEqual([{ payload: { from: 'live', to: 'async' } }]);
});

test('ответ сотрудника в живом чате без письма; чат замолчал: письмо с ответом уходит, повтор шага ничего не дублирует', async () => {
  const { ticketId, number } = await sendChatMessage(await clientCtx(f.aUser), { body: 'Помогите с заказом' });
  const care = staffCtx(f.care);
  const view = await getAgentTicket(care, number);
  await postStaffMessage(care, { number, body: 'Смотрю ваш заказ', internal: false, seenVersion: view!.version });
  expect(await replyMails(ticketId)).toEqual([]);
  // Сообщение есть, письма нет: молчание считается от ответа сотрудника.
  const replyAt = (await pools.root.query(`select max(created_on) as at from hdt_ticket_messages where ticket_id = $1 and author_type = 'staff'`, [ticketId])).rows[0].at as Date;
  expect((await chatMinute(SYSTEM, new Date(replyAt.getTime() + 5 * 60_000))).silenced).toBe(0);
  const later = new Date(replyAt.getTime() + 11 * 60_000);
  expect((await chatMinute(SYSTEM, later)).silenced).toBe(1);
  expect(await replyMails(ticketId)).toEqual(['email']);
  expect((await chatMinute(SYSTEM, new Date(later.getTime() + 60_000))).silenced).toBe(0);
  expect(await replyMails(ticketId)).toEqual(['email']);
});

test('превью чата показывает последнюю публичную реплику, заметка не сбрасывает таймер', async () => {
  await waitingChat('Помогите с заказом');
  const ctx = staffCtx(f.l1);
  const [chat] = (await chatsBoard(ctx)).waiting;
  expect(chat).toMatchObject({ preview: 'Помогите с заказом', lastAuthor: 'client', authorName: f.aUser.name });
  expect(chat).not.toHaveProperty('authorId');
  const reply = async (body: string, internal: boolean) => {
    const view = await getAgentTicket(ctx, chat.number);
    const result = await postStaffMessage(ctx, { number: chat.number, body, internal, seenVersion: view!.version });
    expect(result.ok).toBe(true);
  };
  const read = async () => {
    const board = await chatsBoard(ctx);
    return [...board.waiting, ...board.mine].find((row) => row.number === chat.number);
  };
  await reply('Проверяем заказ', false);
  const sent = await read();
  expect(sent).toMatchObject({ preview: 'Проверяем заказ', lastAuthor: 'staff' });
  await reply('Внутренние данные', true);
  expect(await read()).toMatchObject({ preview: 'Проверяем заказ', lastAuthor: 'staff', lastMessageOn: sent!.lastMessageOn });
});

test('раздел "Чаты": ждут ответа, мои с пределом, очередь AI, число на линии; обычные обращения не попадают', async () => {
  const waiting = await waitingChat('Ждёт сотрудника');
  const ai = await sendChatMessage(await clientCtx(f.aAdmin), { body: 'Отвечает помощник' });
  await pools.root.query(`update hdt_tickets set ai_state = 'active', assignee_id = null where ticket_id = $1`, [ai.ticketId]);
  const mine = await waitingChat('Мой чат', f.bUser);
  await online(f.l1);
  await assignLiveChat(SYSTEM, mine, NOW);
  await createTicket(await clientCtx(f.bAdmin), { description: 'Обычное', type: 'bug', impact: 'minor', locale: 'ru' });
  const number = async (id: string) => Number((await pools.root.query(`select number from hdt_tickets where ticket_id = $1`, [id])).rows[0].number);
  const board = await chatsBoard(staffCtx(f.l1));
  expect(board.waiting.map((c) => c.number)).toEqual([await number(waiting)]);
  expect(board.mine.map((c) => c.number)).toEqual([await number(mine)]);
  expect(board.ai.map((c) => c.number)).toEqual([ai.number]);
  expect(board.me).toMatchObject({ status: 'online', maxLiveChats: 4, liveChats: 1, canGoLive: true });
  expect(board.waiting[0]?.orgName).toBeTruthy();
});

test('живой чат: подтверждение передачи без письма; обычное обращение получает письмо', async () => {
  const { ticketId } = await sendChatMessage(await clientCtx(f.aUser), { body: 'Вопрос в чат' });
  await pools.root.query(`update hdt_tickets set ai_state = 'active' where ticket_id = $1`, [ticketId]);
  await aiHandoff(SYSTEM, { ticketId, reason: 'ai_disabled', questionIds: [], now: NOW });
  const portal = await createTicket(await clientCtx(f.aAdmin), { description: 'Обычное обращение', type: 'bug', impact: 'minor', locale: 'ru' });
  await pools.root.query(`update hdt_tickets set ai_state = 'active' where ticket_id = $1`, [portal.ticketId]);
  await aiHandoff(SYSTEM, { ticketId: portal.ticketId, reason: 'ai_disabled', questionIds: [], now: NOW });
  const acks = (id: string) => pools.root.query(`select count(*)::int as n from hdn_outbox where ticket_id = $1 and template = 'tez_ack'`, [id]).then((r) => r.rows[0].n as number);
  expect(await acks(ticketId)).toBe(0);
  expect(await acks(portal.ticketId)).toBeGreaterThan(0);
});

test('проверка C3: решённый живой чат замолкает с письмом о последнем ответе; ждущий чат чужой линии не держит остальные', async () => {
  const { ticketId, number } = await sendChatMessage(await clientCtx(f.aUser), { body: 'Вопрос' });
  const care = staffCtx(f.care);
  await postStaffMessage(care, { number, body: 'Ответ и решение', internal: false, seenVersion: (await getAgentTicket(care, number))!.version });
  await pools.root.query(`update hdt_tickets set status = 'resolved' where ticket_id = $1`, [ticketId]);
  const at = (await pools.root.query(`select max(created_on) as at from hdt_ticket_messages where ticket_id = $1`, [ticketId])).rows[0].at as Date;
  expect((await chatMinute(SYSTEM, new Date(at.getTime() + 11 * 60_000))).silenced).toBe(1);
  expect((await ticketState(ticketId)).mode).toBe('async');
  expect(await replyMails(ticketId)).toEqual(['email']);

  const l2chat = await waitingChat('Вторая линия', f.aAdmin);
  await pools.root.query(`update hdt_tickets set queue = 'l2' where ticket_id = $1`, [l2chat]);
  const l1chat = await waitingChat('Первая линия', f.bUser);
  await online(f.l1);
  expect(await distributeWaitingChats(SYSTEM, NOW)).toBe(1);
  expect(await assigneeOf(l1chat)).toBe(f.l1.userId);
  expect(await assigneeOf(l2chat)).toBeNull();
});

test('проверка C3: возврат в чат к ушедшему исполнителю переназначает его; два одновременных первых сообщения дают один чат', async () => {
  const chat = await waitingChat('Вопрос');
  await online(f.l1);
  await assignLiveChat(SYSTEM, chat, NOW);
  await pools.root.query(`update hdt_tickets set mode = 'async' where ticket_id = $1`, [chat]);
  await pools.root.query(`update hdt_agent_availability set status = 'offline' where user_id = $1`, [f.l1.userId]);
  const other = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdt_agent_availability (user_id, status, seen_on) values ($1, 'online', now())`, [other.userId]);
  await sendChatMessage(await clientCtx(f.aUser), { body: 'Я вернулся' });
  const now = (await pools.root.query(`select assignee_id from hdt_tickets where ticket_id = $1`, [chat])).rows[0].assignee_id as string | null;
  expect(now).not.toBe(f.l1.userId);

  const ctx = await clientCtx(f.bAdmin);
  const [a, b] = await Promise.all([sendChatMessage(ctx, { body: 'Первое' }), sendChatMessage(ctx, { body: 'Второе' })]);
  expect(a.ticketId).toBe(b.ticketId);
  expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
});

const assigneeEvents = (ticketId: string) =>
  pools.root.query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'assignee' order by created_on, event_id`, [ticketId]).then((r) => r.rows.map((x) => [x.payload.from, x.payload.to] as [string | null, string | null]));
const assignAudits = (ticketId: string) =>
  pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = $1 and action = 'ticket.assigned'`, [ticketId]).then((r) => r.rows[0].n as number);

test('проверка 07.12: сотрудник ушёл с линии вручную или по устаревшему рабочему месту, его живые чаты переходят тому, кто на линии', async () => {
  const other = await staffWithRole('agent_l1');
  const chat = await waitingChat('Вопрос');
  await online(f.l1);
  expect(await assignLiveChat(SYSTEM, chat, NOW)).toEqual({ assignedTo: f.l1.userId });
  await online(other);
  // Вручную: "Не на линии".
  await setAvailability(staffCtx(f.l1), { status: 'offline' }, NOW);
  expect(await assigneeOf(chat)).toBe(other.userId);
  expect(await assigneeEvents(chat)).toEqual([[null, f.l1.userId], [f.l1.userId, null], [null, other.userId]]);
  expect(await assignAudits(chat)).toBe(3);

  // Минутный шаг: рабочее место закрыто дольше 10 минут.
  const second = await waitingChat('Второй', f.aAdmin);
  await online(f.l1);
  expect(await assignLiveChat(SYSTEM, second, NOW)).toEqual({ assignedTo: f.l1.userId });
  await online(f.l1, new Date(NOW.getTime() - 11 * 60_000));
  expect((await availabilityTick(SYSTEM, NOW)).offline).toBe(1);
  expect(await assigneeOf(second)).toBe(other.userId);
  expect(await assigneeEvents(second)).toEqual([[null, f.l1.userId], [f.l1.userId, null], [null, other.userId]]);
  expect(await assignAudits(second)).toBe(3);
});

test('проверка 07.12: никого больше на линии, чат ушедшего ждёт без исполнителя; сотрудника нет в справочнике чата, его чат освобождается', async () => {
  const chat = await waitingChat('Вопрос');
  await online(f.l1);
  await assignLiveChat(SYSTEM, chat, NOW);
  await setAvailability(staffCtx(f.l1), { status: 'away' }, NOW);
  expect(await assigneeOf(chat)).toBeNull();
  expect(await assigneeEvents(chat)).toEqual([[null, f.l1.userId], [f.l1.userId, null]]);
  // Вернулся на линию: ждущий чат снова его.
  await setAvailability(staffCtx(f.l1), { status: 'online' }, NOW);
  expect(await assigneeOf(chat)).toBe(f.l1.userId);
  // Роль без чатов: минутный шаг переводит в "Не на линии" и освобождает чат.
  await pools.root.query(`update hdu_staff set role = 'product' where user_id = $1`, [f.l1.userId]);
  await availabilityTick(SYSTEM, NOW);
  expect((await pools.root.query(`select status from hdt_agent_availability where user_id = $1`, [f.l1.userId])).rows[0].status).toBe('offline');
  expect(await assigneeOf(chat)).toBeNull();
});

test('проверка 07.12: выход из портала переводит в "Не на линии" (план C3, решение 4), чат ему не назначается, роль без чатов выходит без ошибки', async () => {
  const chat = await waitingChat('Вопрос');
  await setAvailability(staffCtx(f.l1), { status: 'online' }, NOW);
  expect(await assigneeOf(chat)).toBe(f.l1.userId);
  await signOutAvailability(staffCtx(f.l1), NOW);
  expect((await pools.root.query(`select status from hdt_agent_availability where user_id = $1`, [f.l1.userId])).rows[0].status).toBe('offline');
  expect(await assigneeOf(chat)).toBeNull();
  expect(await assignLiveChat(SYSTEM, chat, NOW)).toEqual({ skipped: 'nobody' });
  const product = await staffWithRole('product');
  await expect(signOutAvailability(staffCtx(product), NOW)).resolves.toBeUndefined();
  expect((await pools.root.query(`select count(*)::int as n from hdt_agent_availability where user_id = $1`, [product.userId])).rows[0].n).toBe(0);
});
