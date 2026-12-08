import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { setListenFactoryForTests } from '@/modules/hdc/testing';
import { getTicket, replyToTicket } from '@/modules/hdt/api';
import { chatMinute, sendChatMessage } from '@/modules/hdt/api/chat';
import { handleChatMessages, handleChatTyping } from '@/modules/hdt/api/chat-http';
import { ensureServiceOrg } from '@/modules/hdu/api/guests';
import { clientChatEnabled, getOrganization, setOrgChat } from '@/modules/hdu/api/orgs';
import { setOrgChatTx } from '@/modules/hdu/core/orgs';
import { provisionFromSmartup } from '@/modules/hdu/core/provision';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { withIdentity } from '@/db/with-identity';
import { clientCtx, newSmartupUser, staffCtx, staffWithRole } from './helpers/auth';
import { appUrl, enableChat, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Настройка "чат включён для организации" (решение владельца 08.12.2026, решение 0304). По умолчанию чат выключен
// всем, и новым, и существующим организациям; служебной "Неопознанные" его не включить. Включают и выключают Customer
// Care и администратор портала со свежим входом, запись org.chat_changed в той же транзакции. Выключенный чат
// отклоняют все точки входа чата клиента в портале и виджете; открытые живые чаты организации минутный шаг переводит в
// обычный режим тем же переходом, что после 10 минут молчания (решение 0268).

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
const NOW = new Date();
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Виджет у сервера включён: иначе токен виджета не действует (как в live-chat-api.test.ts).
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  setListenFactoryForTests(() => new Client({ connectionString: appUrl }));
});
afterEach(() => setListenFactoryForTests(null));

const chatOn = async (orgId: string) => (await pools.root.query(`select is_chat_enabled from hdu_organizations where org_id = $1`, [orgId])).rows[0]?.is_chat_enabled;
const audits = async () => (await pools.root.query(`select actor_id, org_id, object_id, diff from hdc_audit_log where action = 'org.chat_changed' order by created_on`)).rows;
const chatTickets = async (orgId: string) => (await pools.root.query(`select count(*)::int as n from hdt_tickets where org_id = $1 and source = 'chat'`, [orgId])).rows[0].n as number;
const tokenFor = (member: { userId: string }, orgId: string) =>
  signEmbedToken({ userId: member.userId, orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
const widgetRequest = (path: string, token: string, body?: unknown) =>
  new Request(`${HUB}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': 'application/json', origin: HUB, 'sec-fetch-site': 'same-origin' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test('по умолчанию чат выключен: существующие организации, новая из входа через Smartup, служебная; служебной не включить', async () => {
  expect(await chatOn(f.orgA.orgId)).toBe(false);
  expect(await chatOn(f.orgB.orgId)).toBe(false);
  await ensureServiceOrg();
  expect(await chatOn(SERVICE_ORG_ID)).toBe(false);
  const { server, user } = await newSmartupUser();
  const { orgId } = (await provisionFromSmartup(user.id, server.code, { id: '3001', name: 'Камола', companyId: '901', companyName: 'Новая' })) as { orgId: string };
  expect(await chatOn(orgId)).toBe(false);
  expect(await clientChatEnabled(f.aUser.actor)).toBe(false);
  await expect(pools.root.query(`update hdu_organizations set is_chat_enabled = true where org_id = $1`, [SERVICE_ORG_ID])).rejects.toThrow(/hdu_organizations_c10/);
});

test('care включает, admin выключает: колонка, карточка и журнал org.chat_changed; повтор ничего не пишет', async () => {
  await setOrgChat(staffCtx(f.care), { orgId: f.orgA.orgId, enabled: true }, NOW);
  expect(await chatOn(f.orgA.orgId)).toBe(true);
  expect(await chatOn(f.orgB.orgId)).toBe(false);
  expect(await getOrganization(staffCtx(f.care), f.orgA.orgId)).toMatchObject({ isChatEnabled: true });
  expect(await clientChatEnabled(f.aUser.actor)).toBe(true);
  expect(await clientChatEnabled(f.bUser.actor)).toBe(false);
  await setOrgChat(staffCtx(f.care), { orgId: f.orgA.orgId, enabled: true }, NOW);
  await setOrgChat(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, enabled: false }, NOW);
  await setOrgChat(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, enabled: false }, NOW);
  expect(await chatOn(f.orgA.orgId)).toBe(false);
  expect(await audits()).toEqual([
    { actor_id: f.care.userId, org_id: f.orgA.orgId, object_id: f.orgA.orgId, diff: { isEnabled: { from: false, to: true } } },
    { actor_id: f.adminStaff.userId, org_id: f.orgA.orgId, object_id: f.orgA.orgId, diff: { isEnabled: { from: true, to: false } } },
  ]);
});

test('остальные роли и клиент получают отказ; несвежий вход, неизвестная и служебная организация, лишние поля', async () => {
  const input = { orgId: f.orgA.orgId, enabled: true };
  for (const role of ['agent_l1', 'agent_l2', 'product', 'agent_bot'] as const)
    await expect(setOrgChat(staffCtx(await staffWithRole(role)), input, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setOrgChat(f.aAdmin as never, input, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setOrgChat(await clientCtx(f.aAdmin) as never, input, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  const stale = { ...staffCtx(f.care), freshAuthAt: new Date(NOW.getTime() - 60 * 60_000) };
  await expect(setOrgChat(stale, input, NOW)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(setOrgChat(staffCtx(f.care), { ...input, orgId: '00000000-0000-7000-8000-00000000abcd' }, NOW)).rejects.toMatchObject({ code: 'not_found' });
  await expect(setOrgChat(staffCtx(f.care), { ...input, orgId: SERVICE_ORG_ID }, NOW)).rejects.toMatchObject({ code: 'not_found' });
  for (const bad of [{ orgId: f.orgA.orgId }, { orgId: f.orgA.orgId, enabled: 'true' }, { ...input, extra: 1 }, { ...input, orgId: 'x' }])
    await expect(setOrgChat(staffCtx(f.care), bad, NOW)).rejects.toMatchObject({ code: 'invalid_input' });
  // В обход кода база не даёт сотруднику первой линии изменить строку организации (политика RLS care и admin).
  await expect(
    withIdentity(f.l1.actor, async (tx) => {
      if (!(await setOrgChatTx(tx, f.l1.actor, input))) throw new Error('не изменено');
    }),
  ).rejects.toThrow();
  expect(await chatOn(f.orgA.orgId)).toBe(false);
  expect(await audits()).toEqual([]);
});

test('настройка и журнал в одной транзакции: откат не оставляет ни того, ни другого', async () => {
  await expect(
    withIdentity(f.care.actor, async (tx) => {
      await setOrgChatTx(tx, f.care.actor, { orgId: f.orgA.orgId, enabled: true });
      throw new Error('откат');
    }),
  ).rejects.toThrow('откат');
  expect(await chatOn(f.orgA.orgId)).toBe(false);
  expect(await audits()).toEqual([]);
});

test('чат выключен: портал и виджет не создают чат, не отвечают в него, не читают и не шлют "печатает"', async () => {
  const ctx = await clientCtx(f.aUser);
  await expect(sendChatMessage(ctx, { body: 'Из портала' })).rejects.toMatchObject({ code: 'chat_disabled' });
  await expect(sendChatMessage(ctx, { body: 'Из виджета' }, { place: 'widget_web', platform: 'web' })).rejects.toMatchObject({ code: 'chat_disabled' });
  await expect(sendChatMessage(ctx, { body: 'Из приложения', clientKey: '0193f7a0-0000-7000-8000-000000000001' }, { place: 'widget_mobile', platform: 'android' })).rejects.toMatchObject({ code: 'chat_disabled' });
  const token = await tokenFor(f.aUser, f.orgA.orgId);
  for (const response of [
    await handleChatMessages(widgetRequest('/api/chat/messages', token, { body: 'Из виджета' })),
    await handleChatMessages(widgetRequest('/api/chat/messages', token)),
    await handleChatMessages(widgetRequest('/api/chat/messages?state=1', token)),
    await handleChatTyping(widgetRequest('/api/chat/typing', token, {})),
  ]) {
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'chat_disabled' });
  }
  expect(await chatTickets(f.orgA.orgId)).toBe(0);
});

test('чат включён: клиент работает как раньше, соседняя организация с выключенным чатом по-прежнему отклоняется', async () => {
  await enableChat(f.orgA.orgId);
  const sent = await sendChatMessage(await clientCtx(f.aUser), { body: 'Вопрос в чат' });
  expect(sent.created).toBe(true);
  const token = await tokenFor(f.aUser, f.orgA.orgId);
  expect((await handleChatMessages(widgetRequest('/api/chat/messages', token, { body: 'Из виджета' }))).status).toBe(200);
  expect((await handleChatTyping(widgetRequest('/api/chat/typing', token, {}))).status).toBe(204);
  expect((await getTicket(await clientCtx(f.aUser), sent.number))?.chat).toBe(true);
  await expect(sendChatMessage(await clientCtx(f.bUser), { body: 'Чужая организация' })).rejects.toMatchObject({ code: 'chat_disabled' });
});

test('выключение при открытом живом чате: шаг чата переводит его в обычный режим сразу, клиент отвечает в обращении', async () => {
  await enableChat(f.orgA.orgId, f.orgB.orgId);
  const ctx = await clientCtx(f.aUser);
  const a = await sendChatMessage(ctx, { body: 'Живой чат организации А' });
  const b = await sendChatMessage(await clientCtx(f.bUser), { body: 'Живой чат организации Б' });
  await setOrgChat(staffCtx(f.care), { orgId: f.orgA.orgId, enabled: false }, NOW);
  // Ответ в чат по номеру тоже отклоняется: живой чат продолжается только обычным ответом в обращении.
  await expect(sendChatMessage(ctx, { body: 'Ещё в чат', number: a.number })).rejects.toMatchObject({ code: 'chat_disabled' });

  const result = await chatMinute({ type: 'system', job: 'chat.tick' });
  expect(result.silenced).toBe(1);
  const mode = async (ticketId: string) => (await pools.root.query(`select mode from hdt_tickets where ticket_id = $1`, [ticketId])).rows[0].mode;
  expect(await mode(a.ticketId)).toBe('async');
  // Чат организации Б не молчал 10 минут и его настройка включена: остаётся живым.
  expect(await mode(b.ticketId)).toBe('live');
  const audit = await pools.root.query(`select diff from hdc_audit_log where object_id = $1 and action = 'ticket.mode_changed'`, [a.ticketId]);
  expect(audit.rows).toEqual([{ diff: { from: 'live', to: 'async' } }]);

  // Страница обращения без чата: ответ обычной формой, и он режим живого диалога не возвращает.
  expect((await getTicket(ctx, a.number))?.chat).toBe(false);
  await replyToTicket(ctx, { number: a.number, body: 'Отвечаю в обращении', attachmentIds: [] });
  expect(await mode(a.ticketId)).toBe('async');
  // Повторный шаг ничего не меняет.
  expect((await chatMinute({ type: 'system', job: 'chat.tick' })).silenced).toBe(0);
});
