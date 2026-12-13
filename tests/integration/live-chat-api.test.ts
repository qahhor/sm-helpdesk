import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { openEventStream } from '@/modules/hdc/api';
import { setListenFactoryForTests } from '@/modules/hdc/testing';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { syncPresence } from '@/modules/hdt/api/agent-messages';
import { assignLiveChat, setAvailability } from '@/modules/hdt/api/availability';
import { chatMinute, chatTyping, chatView, sendChatMessage } from '@/modules/hdt/api/chat';
import { handleChatMessages, handleChatTyping } from '@/modules/hdt/api/chat-http';
import { GET as streamGet } from '@/app/api/stream/route';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { clientCtx, staffCtx } from './helpers/auth';
import { appUrl, enableChat, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C3, поток Б (ТЗ 19.9, 19.16, CH-41, CH-42; C-I1, C-T9; план C3, решения 9-11): догрузка сообщений чата,
// "печатает" сигналом потока без записи, точки входа для портала и виджета.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Чат с поддержкой по умолчанию выключен (решение 0304): организациям набора его включают.
  await enableChat(f.orgA.orgId, f.orgB.orgId);
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setListenFactoryForTests(() => new Client({ connectionString: appUrl }));
});
afterEach(() => setListenFactoryForTests(null));

const tokenFor = (member: { userId: string }, orgId: string) =>
  signEmbedToken({ userId: member.userId, orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
const jsonRequest = (path: string, opts: { token?: string; body?: unknown } = {}) =>
  new Request(`${HUB}${path}`, {
    method: opts.body === undefined ? 'GET' : 'POST',
    headers: {
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json', origin: HUB, 'sec-fetch-site': 'same-origin' } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

/** Поток событий одного подписчика: копит имена событий. */
function listen(userId: string, staff: boolean, ticketId: string) {
  const controller = new AbortController();
  const response = openEventStream({ signal: controller.signal, userId, staff, ticketId, queue: false, resumed: false, recheck: async () => true });
  const events: string[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  void (async () => {
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const kind = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
        buffer = buffer.slice(cut + 2);
        if (kind) events.push(kind);
      }
    }
  })();
  return { events, abort: () => controller.abort() };
}
const settle = (ms = 600) => new Promise((resolve) => setTimeout(resolve, ms));

test('догрузка: только публичные сообщения своего чата, после указанного; сотрудник без имени; коллега чужой личный чат не видит', async () => {
  const ctx = await clientCtx(f.aUser);
  expect(await chatView(ctx, {})).toMatchObject({ ticket: null, messages: [] });
  const { number, ticketId } = await sendChatMessage(ctx, { body: 'Вопрос' });
  await sendChatMessage(ctx, { body: 'Уточнение' });
  const care = staffCtx(f.care);
  await postStaffMessage(care, { number, body: 'Внутренняя заметка', internal: true, seenVersion: (await getAgentTicket(care, number))!.version });
  await postStaffMessage(care, { number, body: 'Ответ поддержки', internal: false, seenVersion: (await getAgentTicket(care, number))!.version });
  const all = await chatView(ctx, {});
  expect(all.ticket).toMatchObject({ number, mode: 'live', staffOnline: false });
  const bodies = all.messages.map((m) => [m.authorType, m.body]);
  expect(bodies).toContainEqual(['client', 'Уточнение']);
  expect(bodies).toContainEqual(['staff', 'Ответ поддержки']);
  expect(bodies.map(([, b]) => b)).not.toContain('Внутренняя заметка');
  expect(JSON.stringify(all)).not.toContain(f.care.userId);
  const firstClient = all.messages.find((m) => m.body === 'Уточнение')!;
  expect(firstClient.mine).toBe(true);
  const newer = await chatView(ctx, { after: firstClient.messageId });
  expect(newer.messages.map((m) => m.body)).toEqual(['Ответ поддержки']);
  // Администратор клиента своего чата не имеет: чужой личный чат не продолжается и не показывается.
  expect((await chatView(await clientCtx(f.aAdmin), {})).ticket).toBeNull();
  // Чужой идентификатор сообщения в after не выдаёт ничего лишнего.
  const other = await sendChatMessage(await clientCtx(f.bUser), { body: 'Чужой чат' });
  const otherMessage = (await pools.root.query(`select message_id from hdt_ticket_messages where ticket_id = $1 limit 1`, [other.ticketId])).rows[0]?.message_id as string | undefined;
  if (otherMessage) expect((await chatView(ctx, { after: otherMessage })).messages.every((m) => m.body !== 'Чужой чат')).toBe(true);
  void ticketId;
});

test('"печатает": клиент виден сотруднику, поддержка видна клиенту, заметка клиенту не видна', async () => {
  const ctx = await clientCtx(f.aUser);
  const { number, ticketId } = await sendChatMessage(ctx, { body: 'Вопрос' });
  const staffStream = listen(f.care.userId, true, ticketId);
  const clientStream = listen(f.aUser.userId, false, ticketId);
  await settle();
  await chatTyping(ctx);
  await settle();
  expect(staffStream.events).toContain('typing');
  expect(clientStream.events).not.toContain('typing');
  // Сотрудник печатает заметку: клиент не видит; печатает ответ: видит.
  await syncPresence(staffCtx(f.care), { number, mode: 'typing' });
  await settle();
  expect(clientStream.events).not.toContain('typing');
  await syncPresence(staffCtx(f.care), { number, mode: 'typing', reply: true });
  await settle();
  expect(clientStream.events).toContain('typing');
  expect(staffStream.events.filter((e) => e === 'typing')).toHaveLength(1);
  for (const s of [staffStream, clientStream]) s.abort();
});

test('точки входа: неверный токен виджета 401, токен виджета пишет в свой чат с местом widget_web, чужой источник POST отклоняется', async () => {
  // Без токена читается сессия портала: её проверяет браузерный тест (в интеграционном тесте нет запроса Next.js).
  expect((await handleChatMessages(jsonRequest('/api/chat/messages', { token: 'x.y.z' }))).status).toBe(401);
  const token = await tokenFor(f.aUser, f.orgA.orgId);
  const created = await handleChatMessages(jsonRequest('/api/chat/messages', { token, body: { body: 'Из виджета' } }));
  expect(created.status).toBe(201);
  const again = await handleChatMessages(jsonRequest('/api/chat/messages', { token, body: { body: 'Ещё из виджета' } }));
  expect(again.status).toBe(200);
  const source = (await pools.root.query(`select source from hdt_ticket_messages where body = 'Ещё из виджета'`)).rows[0]?.source;
  expect(source).toBe('widget_web');
  const view = await handleChatMessages(jsonRequest('/api/chat/messages', { token }));
  expect(((await view.json()) as { messages: { body: string }[] }).messages.map((m) => m.body)).toContain('Ещё из виджета');
  const foreign = new Request(`${HUB}/api/chat/messages`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"body":"x"}' });
  expect((await handleChatMessages(foreign)).status).toBe(403);
  expect((await handleChatTyping(jsonRequest('/api/chat/typing', { token, body: {} }))).status).toBe(204);
});

test('поток событий по токену виджета: свой чат открывается, чужое обращение "не найдено" (C-I1), токен в адресе не принимается', async () => {
  const { number } = await sendChatMessage(await clientCtx(f.aUser), { body: 'Вопрос' });
  const own = new AbortController();
  const ok = await streamGet(new Request(`${HUB}/api/stream?topic=ticket&ticket=SUP-${number}`, { headers: { authorization: `Bearer ${await tokenFor(f.aUser, f.orgA.orgId)}` }, signal: own.signal }));
  expect(ok.status).toBe(200);
  expect(ok.headers.get('content-type')).toContain('text/event-stream');
  own.abort();
  const stranger = await streamGet(new Request(`${HUB}/api/stream?topic=ticket&ticket=SUP-${number}`, { headers: { authorization: `Bearer ${await tokenFor(f.bUser, f.orgB.orgId)}` } }));
  expect(stranger.status).toBe(404);
  const inUrl = await streamGet(new Request(`${HUB}/api/stream?topic=ticket&ticket=SUP-${number}&token=${await tokenFor(f.aUser, f.orgA.orgId)}`));
  expect(inUrl.status).toBe(400);
});

test('проверка 07.12: клиент в чате получает сигнал о назначении сотрудника, о снятии исполнителя и о переходе в обычный режим', async () => {
  const SYSTEM = { type: 'system', job: 'chat.assign' } as const;
  const ctx = await clientCtx(f.aUser);
  const { ticketId } = await sendChatMessage(ctx, { body: 'Вопрос' });
  await pools.root.query(`update hdt_tickets set ai_state = 'handed_off', assignee_id = null where ticket_id = $1`, [ticketId]);
  await pools.root.query(`insert into hdt_agent_availability (user_id, status, seen_on) values ($1, 'online', now())`, [f.l1.userId]);
  await settle();
  const clientStream = listen(f.aUser.userId, false, ticketId);
  const strangerStream = listen(f.bUser.userId, false, f.tickets.bOrg.ticketId);
  await settle();
  const changed = () => clientStream.events.filter((e) => e === 'changed').length;
  expect(changed()).toBe(0);
  // Понедельник 07.12.2026, 11:00 по Ташкенту: рабочее время.
  expect(await assignLiveChat(SYSTEM, ticketId, new Date('2026-12-07T06:00:00.000Z'))).toEqual({ assignedTo: f.l1.userId });
  await settle();
  expect(changed()).toBe(1);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ mode: 'live', assigned: true });
  // Сотрудник ушёл с линии, больше никого: исполнитель снят, клиент снова видит ожидание.
  await setAvailability(staffCtx(f.l1), { status: 'offline' });
  await settle();
  expect(changed()).toBe(2);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ mode: 'live', assigned: false });
  // Чат замолчал: обычный режим.
  expect((await chatMinute(SYSTEM, new Date(Date.now() + 11 * 60_000))).silenced).toBe(1);
  await settle();
  expect(changed()).toBe(3);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ mode: 'async' });
  // Чужой организации сигнал не уходит (C-I1).
  expect(strangerStream.events).not.toContain('changed');
  for (const s of [clientStream, strangerStream]) s.abort();
});
