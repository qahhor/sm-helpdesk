import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { MemoryJobQueue, MemoryStorage, setJobQueueForTests, setStorageForTests } from '@/modules/hdc/testing';
import { notifyTx, savePrefs, unreadCount } from '@/modules/hdn/api/notifications';
import { dispatchOutbox } from '@/modules/hdn/api/outbox';
import { appPushSignature } from '@/modules/hdn/app-push';
import { createMemoryEmailProvider, MemoryAppPushSender, setAppPushSenderForTests } from '@/modules/hdn/testing';
import { getAgentTicket, postStaffMessage, setStatus } from '@/modules/hdt/api';
import { handleEmbedTicket, handleEmbedUnread } from '@/modules/hdt/api/embed';
import { createPushSecret, updatePushSettings } from '@/modules/hdu/api';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { setDnsResolverForTests } from '@/modules/hdu/url-safety';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Чат в мобильных приложениях Smartup (план MOB1, задача 2): число непрочитанных для значка приложения и отметка
// прочтения уведомлений об обращении, открытом на странице /m/report. Число только своё: из токена виджета.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
let f: Fixture;
let push: MemoryAppPushSender;

beforeAll(() => setDnsResolverForTests(async () => ['203.0.113.10']));
afterAll(() => setDnsResolverForTests(null));

beforeEach(async () => {
  push = new MemoryAppPushSender();
  setAppPushSenderForTests(push);
  f = await seedTwoOrgs();
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setStorageForTests(new MemoryStorage());
  setJobQueueForTests(new MemoryJobQueue());
});
afterEach(() => {
  setAppPushSenderForTests(null);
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

test('в виджете Smartup Web открытое обращение тоже отмечает свои уведомления: превью ответа у кнопки гаснет (решение 0521)', async () => {
  await notify(f.aUser, f.tickets.aOrg, f.orgA.orgId);
  const before = await unreadCount(f.aUser.actor);
  const web = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const number = f.tickets.aOrg.number;
  expect((await handleEmbedTicket(get(`/api/embed/tickets/${number}`, web), String(number))).status).toBe(200);
  expect(await unreadCount(f.aUser.actor)).toBeLessThan(before);
});

// --- Push через сервер Smartup (план MOB1, задачи 3 и 4; решение 0410) ---

const PUSH_URL = 'https://smartup.example/hub/push';
const OUTBOX = { type: 'system', job: 'outbox.dispatch' } as const;

/** Сервер набора с адресом событий и секретом; возвращает открытый секрет. */
async function enablePush(): Promise<string> {
  await updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: PUSH_URL });
  return (await createPushSecret(staffCtx(f.adminStaff), f.server.code)).secret;
}
/** Учётная запись человека на сервере Smartup набора (вход через Smartup). */
const linkSmartup = (member: { userId: string }, sub: string) =>
  pools.root.query(`insert into auth.account ("accountId", "providerId", "userId", "updatedAt") values ($1, $2, $3, now())`, [sub, f.server.code, member.userId]);
const appRows = (ticketId: string) =>
  pools.root
    .query<{ recipient_user_id: string; template: string; status: string; payload: Record<string, unknown>; last_error: string | null }>(
      `select recipient_user_id, template, status, payload, last_error from hdn_outbox where ticket_id = $1 and channel = 'app' order by created_on, outbox_id`,
      [ticketId],
    )
    .then((r) => r.rows);
const reply = async (number: number, body: string) =>
  postStaffMessage(staffCtx(f.l1), { number, body, internal: false, seenVersion: (await getAgentTicket(staffCtx(f.l1), number))?.version ?? '' });
const dispatch = (at = new Date()) => dispatchOutbox(OUTBOX, at, createMemoryEmailProvider(), null);

test('настройки push сервера: только admin, адрес только внешний, секрет показывается один раз и лежит зашифрованным', async () => {
  await expect(updatePushSettings(staffCtx(f.l1), { code: f.server.code, pushUrl: PUSH_URL })).rejects.toMatchObject({ code: 'forbidden' });
  setDnsResolverForTests(async () => ['10.0.0.5']);
  await expect(updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: 'https://inside.example/push' })).rejects.toMatchObject({ code: 'invalid_input' });
  setDnsResolverForTests(async () => ['203.0.113.10']);
  await expect(updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: 'http://smartup.example/push' })).rejects.toMatchObject({ code: 'invalid_input' });
  const secret = await enablePush();
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const row = (await pools.root.query(`select push_url, push_secret from hdu_servers where server_id = $1`, [f.server.serverId])).rows[0];
  expect(row.push_url).toBe(PUSH_URL);
  expect(row.push_secret).toMatch(/^v1\./);
  expect(row.push_secret).not.toContain(secret);
  const audit = (await pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 and action like 'server.push%' order by created_on`, [f.server.code])).rows;
  expect(audit.map((a) => a.action)).toEqual(['server.push_updated', 'server.push_secret_created']);
  expect(JSON.stringify(audit)).not.toContain('smartup.example');
  expect(JSON.stringify(audit)).not.toContain(secret);
  // Секрет закрыт роли приложения.
  await expect(pools.app.query(`select push_secret from hdu_servers limit 1`)).rejects.toThrow(/permission denied/);
  // Выключение снимает адрес.
  expect(await updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: null })).toEqual({ changed: true });
  expect(await updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: null })).toEqual({ changed: false });
});

test('ответ сотрудника: событие на сервер Smartup с sub, темой, ссылкой и числом непрочитанных, без текста ответа', async () => {
  const secret = await enablePush();
  await linkSmartup(f.aUser, 'smartup-777');
  const t = f.tickets.aOrg;
  await reply(t.number, 'Секретный ответ: перезапустите сервер');
  const rows = await appRows(t.ticketId);
  expect(rows.map((r) => [r.recipient_user_id, r.template, r.status])).toEqual([[f.aUser.userId, 'ticket_reply', 'queued']]);
  expect(JSON.stringify(rows[0]!.payload)).not.toContain('Секретный');
  expect(rows[0]!.payload.orgId).toBe(f.orgA.orgId);
  await dispatch();
  expect(push.sent).toHaveLength(1);
  const { url, secret: used, event } = push.sent[0]!;
  expect(url).toBe(PUSH_URL);
  expect(used).toBe(secret);
  expect(event).toMatchObject({
    event: 'ticket.notice',
    server: f.server.code,
    subject: 'smartup-777',
    kind: 'ticket_reply',
    ticket: { number: t.number, title: t.title.slice(0, 60) },
    locale: 'ru',
    url: `${HUB}/ru/m/report?mode=ticket&n=${t.number}`,
  });
  expect(event.text.title).toContain(`SUP-${t.number}`);
  expect(event.text.body).toBe('Новый ответ поддержки.');
  expect(event.unread).toBe(await unreadCount(f.aUser.actor));
  expect(JSON.stringify(event)).not.toContain('Секретный');
  expect((await appRows(t.ticketId))[0]!.status).toBe('sent');
  // Подпись проверяется тем же секретом.
  expect(appPushSignature(secret, 1, JSON.stringify(event))).toMatch(/^t=1,v1=[0-9a-f]{64}$/);
});

test('нет учётной записи Smartup, выключен канал или у сервера нет адреса: события нет, письмо как раньше', async () => {
  await enablePush();
  const t = f.tickets.aOrg;
  // Без учётной записи на сервере Smartup.
  await reply(t.number, 'Ответ 1');
  expect(await appRows(t.ticketId)).toEqual([]);
  // С учётной записью, но канал выключен.
  await linkSmartup(f.aUser, 'smartup-778');
  await savePrefs(f.aUser.actor, { own: { email: true, telegram: true, app: false }, watched: { email: true, telegram: true, app: true } });
  await reply(t.number, 'Ответ 2');
  expect(await appRows(t.ticketId)).toEqual([]);
  // Канал включён, у сервера снят адрес.
  await savePrefs(f.aUser.actor, { own: { email: true, telegram: true, app: true }, watched: { email: true, telegram: true, app: true } });
  await updatePushSettings(staffCtx(f.adminStaff), { code: f.server.code, pushUrl: null });
  await reply(t.number, 'Ответ 3');
  expect(await appRows(t.ticketId)).toEqual([]);
  const mails = await pools.root.query(`select count(*)::int as n from hdn_outbox where ticket_id = $1 and channel = 'email' and recipient_user_id = $2`, [t.ticketId, f.aUser.userId]);
  expect(mails.rows[0].n).toBeGreaterThanOrEqual(3);
});

test('ответ сервера Smartup: 410 пропуск без повторов, 503 повтор позже', async () => {
  await enablePush();
  await linkSmartup(f.aUser, 'smartup-779');
  const t = f.tickets.aOrg;
  await reply(t.number, 'Ответ');
  push.answerNext({ kind: 'no_device' });
  await dispatch();
  expect((await appRows(t.ticketId))[0]!.status).toBe('skipped');
  await reply(t.number, 'Ещё ответ');
  push.answerNext({ kind: 'retry', status: 503 });
  await dispatch();
  const second = (await appRows(t.ticketId))[1]!;
  expect([second.status, second.last_error]).toEqual(['queued', 'код 503']);
  await dispatch(new Date(Date.now() + 2 * 60_000));
  expect((await appRows(t.ticketId))[1]!.status).toBe('sent');
  expect(push.sent).toHaveLength(1);
});

test('смена статуса тоже даёт событие; коллеге по чужому обращению по его настройке', async () => {
  await enablePush();
  await linkSmartup(f.aUser, 'smartup-780');
  await linkSmartup(f.aAdmin, 'smartup-781');
  await pools.root.query(`insert into hdt_ticket_watchers (org_id, ticket_id, user_id, source) values ($1, $2, $3, 'manual')`, [f.orgA.orgId, f.tickets.aOrg.ticketId, f.aAdmin.userId]);
  await savePrefs(f.aAdmin.actor, { own: { email: true, telegram: true, app: true }, watched: { email: true, telegram: true, app: false } });
  const t = f.tickets.aOrg;
  await setStatus(staffCtx(f.l1), { number: t.number, to: 'waiting_customer', version: (await getAgentTicket(staffCtx(f.l1), t.number))?.version ?? '' });
  expect((await appRows(t.ticketId)).map((r) => [r.recipient_user_id, r.template])).toEqual([[f.aUser.userId, 'ticket_status']]);
  await dispatch();
  expect(push.sent.map((p) => [p.event.subject, p.event.kind])).toEqual([['smartup-780', 'ticket_status']]);
});
