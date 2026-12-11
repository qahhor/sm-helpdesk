import { beforeEach, expect, test } from 'vitest';
import { staffActivityResponse, staffPresenceResponse, staffSeenResponse, staffUnreadResponse } from '@/modules/hdt/api/workspace-http';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Служебные запросы страницы обращения обычными запросами к обработчикам маршрутов, а не действиями сервера (план
// IMP2, решение 3): Next выполняет действия одного клиента по одному, и отметка присутствия задерживала "Взять себе".
// Каждая точка входа: сессия сотрудника, запрос со своей страницы, тело по схеме Zod, права проверяют модуль и база.

const HUB = process.env.HUB_URL as string;
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
});

const post = (path: string, body: unknown, opts: { origin?: string; site?: string; type?: string } = {}) =>
  new Request(`${HUB}${path}`, {
    method: 'POST',
    headers: { 'content-type': opts.type ?? 'application/json', origin: opts.origin ?? HUB, 'sec-fetch-site': opts.site ?? 'same-origin' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const get = (path: string, site = 'same-origin') => new Request(`${HUB}${path}`, { headers: { 'sec-fetch-site': site } });

test('присутствие: без сессии 401, с чужого сайта 403, неверные данные 400', async () => {
  const number = f.tickets.aOrg.number;
  expect((await staffPresenceResponse(null, post('/api/agent/presence', { number, mode: 'viewing' }))).status).toBe(401);
  const l1 = staffCtx(f.l1);
  expect((await staffPresenceResponse(l1, post('/api/agent/presence', { number, mode: 'viewing' }, { origin: 'https://evil.example', site: 'cross-site' }))).status).toBe(403);
  expect((await staffPresenceResponse(l1, post('/api/agent/presence', { number, mode: 'viewing' }, { type: 'text/plain' }))).status).toBe(403);
  expect((await staffPresenceResponse(l1, get(`/api/agent/presence?number=${number}`, 'cross-site'))).status).toBe(403);
  for (const body of [{ number, mode: 'dancing' }, { number: -1, mode: 'viewing' }, { mode: 'viewing' }, '{not json'])
    expect((await staffPresenceResponse(l1, post('/api/agent/presence', body))).status, JSON.stringify(body)).toBe(400);
  expect((await staffPresenceResponse(l1, get('/api/agent/presence?number=abc'))).status).toBe(400);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_presence`)).rows[0].n).toBe(0);
});

test('присутствие под сессией: отметка и список коллег; GET отдаёт список без своей отметки', async () => {
  const number = f.tickets.aOrg.number;
  const care = await staffPresenceResponse(staffCtx(f.care), post('/api/agent/presence', { number, mode: 'typing' }));
  expect(care.status).toBe(200);
  expect(care.headers.get('cache-control')).toContain('no-store');
  expect(await care.json()).toEqual([]);
  const l1 = await staffPresenceResponse(staffCtx(f.l1), post('/api/agent/presence', { number, mode: 'viewing' }));
  expect(await l1.json()).toEqual([{ userId: f.care.userId, name: 'Камила', mode: 'typing' }]);
  const list = await staffPresenceResponse(staffCtx(f.care), get(`/api/agent/presence?number=${number}`));
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual([{ userId: f.l1.userId, name: 'Азиз', mode: 'viewing' }]);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_presence`)).rows[0].n).toBe(2);
});

test('отметка просмотра: без сессии 401, неверный идентификатор 400, под сессией 204 и строка прочтения', async () => {
  const ticketId = f.tickets.aOrg.ticketId;
  expect((await staffSeenResponse(null, post('/api/agent/seen', { ticketId }))).status).toBe(401);
  const l1 = staffCtx(f.l1);
  expect((await staffSeenResponse(l1, post('/api/agent/seen', { ticketId }, { origin: 'https://evil.example', site: 'cross-site' }))).status).toBe(403);
  for (const body of [{ ticketId: 'x' }, {}, '[]'])
    expect((await staffSeenResponse(l1, post('/api/agent/seen', body))).status, JSON.stringify(body)).toBe(400);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_reads where user_id = $1`, [f.l1.userId])).rows[0].n).toBe(0);
  const ok = await staffSeenResponse(l1, post('/api/agent/seen', { ticketId }));
  expect(ok.status).toBe(204);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_reads where user_id = $1 and ticket_id = $2`, [f.l1.userId, ticketId])).rows[0].n).toBe(1);
});

test('отметка активности: только JSON со своей страницы и пустое тело; ответ - действует ли сессия', async () => {
  const calls: string[] = [];
  const touch = (alive: boolean) => async () => {
    calls.push('touch');
    return alive;
  };
  expect((await staffActivityResponse(post('/api/agent/activity', {}, { origin: 'https://evil.example', site: 'cross-site' }), touch(true))).status).toBe(403);
  expect((await staffActivityResponse(post('/api/agent/activity', {}, { type: 'text/plain' }), touch(true))).status).toBe(403);
  expect((await staffActivityResponse(post('/api/agent/activity', { extra: 1 }), touch(true))).status).toBe(400);
  expect(calls).toEqual([]);
  const alive = await staffActivityResponse(post('/api/agent/activity', {}), touch(true));
  expect(alive.status).toBe(200);
  expect(await alive.json()).toEqual({ alive: true });
  // Сессии нет или она истекла: страница перезагрузится и поведёт на вход.
  expect(await (await staffActivityResponse(post('/api/agent/activity', {}), touch(false))).json()).toEqual({ alive: false });
  expect(calls).toEqual(['touch', 'touch']);
});

test('непрочитанные уведомления: без сессии 401, с чужого сайта 403, под сессией только свои', async () => {
  expect((await staffUnreadResponse(null, get('/api/agent/unread'))).status).toBe(401);
  expect((await staffUnreadResponse(staffCtx(f.l1), get('/api/agent/unread', 'cross-site'))).status).toBe(403);
  await pools.root.query(`insert into hdn_notifications (user_id, kind, payload) values ($1, 'ticket_reply', '{}'), ($1, 'ticket_reply', '{}'), ($2, 'ticket_reply', '{}')`, [
    f.l1.userId,
    f.care.userId,
  ]);
  const mine = await staffUnreadResponse(staffCtx(f.l1), get('/api/agent/unread'));
  expect(mine.status).toBe(200);
  expect(mine.headers.get('cache-control')).toContain('no-store');
  expect(await mine.json()).toEqual({ count: 2 });
  expect(await (await staffUnreadResponse(staffCtx(f.care), get('/api/agent/unread'))).json()).toEqual({ count: 1 });
});
