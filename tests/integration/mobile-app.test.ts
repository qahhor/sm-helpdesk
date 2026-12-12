import { afterEach, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { notifyTx, unreadCount } from '@/modules/hdn/api/notifications';
import { handleEmbedTicket, handleEmbedUnread } from '@/modules/hdt/api/embed';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Чат в мобильных приложениях Smartup (план MOB1, задача 2): число непрочитанных для значка приложения и отметка
// прочтения уведомлений об обращении, открытом на странице /m/report. Число только своё: из токена виджета.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setStorageForTests(new MemoryStorage());
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  setStorageForTests(null);
  setJobQueueForTests(null);
});

const tokenFor = (member: { userId: string }, orgId: string) =>
  signEmbedToken({ userId: member.userId, orgId, serverId: f.server.serverId, platform: 'android' }, { secret: SECRET, issuer: HUB });

const get = (path: string, token: string | undefined) => new Request(`${HUB}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

const notify = (member: { userId: string }, ticket: { ticketId: string; number: number; title: string }, orgId: string) =>
  withActor(f.l1.actor, (tx) => notifyTx(tx, { userId: member.userId, kind: 'ticket_reply', ticketId: ticket.ticketId, orgId, payload: { number: ticket.number, title: ticket.title } }));

test('число непрочитанных: только свои уведомления, без токена 401', async () => {
  const before = await unreadCount(f.aUser.actor);
  await notify(f.aUser, f.tickets.aOrg, f.orgA.orgId);
  await notify(f.aAdmin, f.tickets.aOrg, f.orgA.orgId);
  const response = await handleEmbedUnread(get('/api/embed/unread', await tokenFor(f.aUser, f.orgA.orgId)));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({ unread: before + 1 });
  expect((await handleEmbedUnread(get('/api/embed/unread', undefined))).status).toBe(401);
});

test('обращение, открытое на странице приложения, отмечает уведомления о нём прочитанными, о других нет', async () => {
  await notify(f.aUser, f.tickets.aOrg, f.orgA.orgId);
  await notify(f.aUser, f.tickets.aMine, f.orgA.orgId);
  const unreadOf = async (number: number) =>
    (await pools.root.query<{ n: number }>(`select count(*)::int as n from hdn_notifications where user_id = $1 and read_on is null and payload ->> 'number' = $2`, [f.aUser.userId, String(number)])).rows[0]!.n;
  const other = await unreadOf(f.tickets.aMine.number);
  expect(await unreadOf(f.tickets.aOrg.number)).toBeGreaterThan(0);
  const number = f.tickets.aOrg.number;
  expect((await handleEmbedTicket(get(`/api/embed/tickets/${number}`, await tokenFor(f.aUser, f.orgA.orgId)), String(number))).status).toBe(200);
  expect(await unreadOf(number)).toBe(0);
  expect(await unreadOf(f.tickets.aMine.number)).toBe(other);
});

test('чужое обращение по номеру не открывается и чужие уведомления не трогает', async () => {
  await notify(f.bUser, f.tickets.bOrg, f.orgB.orgId);
  const before = await unreadCount(f.bUser.actor);
  const token = await tokenFor(f.aUser, f.orgA.orgId);
  const number = f.tickets.bOrg.number;
  expect((await handleEmbedTicket(get(`/api/embed/tickets/${number}`, token), String(number))).status).toBe(404);
  expect(await unreadCount(f.bUser.actor)).toBe(before);
});

test('в виджете Smartup Web открытое обращение уведомления не отмечает: там свой колокольчик портала', async () => {
  await notify(f.aUser, f.tickets.aOrg, f.orgA.orgId);
  const before = await unreadCount(f.aUser.actor);
  const web = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const number = f.tickets.aOrg.number;
  expect((await handleEmbedTicket(get(`/api/embed/tickets/${number}`, web), String(number))).status).toBe(200);
  expect(await unreadCount(f.aUser.actor)).toBe(before);
});
