import { beforeEach, expect, test } from 'vitest';
import { rateKey, resetRateLimit } from '@/modules/hdc/api';
import { sendChatMessage } from '@/modules/hdt/api/chat';
import { createTicket, replyToTicket } from '@/modules/hdt/api';
import { clientCtx } from './helpers/auth';
import { enableChat, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха C3, поток А (ТЗ 19.9, CH-36; план C3, решения 1 и 2; решение 0268): чат - это обращение в режиме живого
// диалога. Первое сообщение создаёт обращение live с источником chat, следующие продолжают открытое обращение из
// чата; другие открытые обращения клиента чат не подхватывает.

let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Чат с поддержкой по умолчанию выключен (решение 0304): организациям набора его включают.
  await enableChat(f.orgA.orgId, f.orgB.orgId);
});

const ticketRow = (ticketId: string) =>
  pools.root
    .query(`select number, mode, source, type, impact, visibility, title, description, mode_changed_on from hdt_tickets where ticket_id = $1`, [ticketId])
    .then((r) => r.rows[0]);
const messagesOf = (ticketId: string) =>
  pools.root.query(`select author_type, source, body from hdt_ticket_messages where ticket_id = $1 and author_type = 'client' order by created_on`, [ticketId]).then((r) => r.rows);
const modeEvents = (ticketId: string) =>
  pools.root.query(`select payload, is_internal from hdt_ticket_events where ticket_id = $1 and kind = 'mode' order by created_on`, [ticketId]).then((r) => r.rows);
const modeAudit = (ticketId: string) =>
  pools.root.query(`select diff from hdc_audit_log where object_id = $1 and action = 'ticket.mode_changed' order by created_on`, [ticketId]).then((r) => r.rows);

test('первое сообщение чата создаёт обращение live с источником chat, второе продолжает его', async () => {
  const ctx = await clientCtx(f.aUser);
  const first = await sendChatMessage(ctx, { body: 'Не могу добавить товар в заказ' });
  expect(first.created).toBe(true);
  expect(await ticketRow(first.ticketId)).toMatchObject({
    mode: 'live',
    source: 'chat',
    type: 'question',
    impact: 'minor',
    visibility: 'private',
    title: 'Не могу добавить товар в заказ',
    description: 'Не могу добавить товар в заказ',
  });
  const second = await sendChatMessage(ctx, { body: 'Товар есть в прайс-листе' });
  expect(second).toMatchObject({ created: false, ticketId: first.ticketId, number: first.number });
  expect(await messagesOf(first.ticketId)).toEqual([{ author_type: 'client', source: 'portal', body: 'Товар есть в прайс-листе' }]);
  // Создание в режиме live не пишет события смены режима: режим задан с самого начала.
  expect(await modeEvents(first.ticketId)).toEqual([]);
});

test('чат не подхватывает обращение из портала и не продолжает решённый чат', async () => {
  const ctx = await clientCtx(f.aUser);
  const portal = await createTicket(ctx, { description: 'Не печатается накладная', type: 'bug', impact: 'minor', locale: 'ru' });
  const chat = await sendChatMessage(ctx, { body: 'Вопрос в чат' });
  expect(chat.created).toBe(true);
  expect(chat.number).not.toBe(portal.number);
  await pools.root.query(`update hdt_tickets set status = 'resolved' where ticket_id = $1`, [chat.ticketId]);
  // Защита от двойного создания чата (один раз в 5 секунд) здесь не нужна: прежний чат решён.
  await resetRateLimit(rateKey('chat-create:user', f.aUser.userId));
  const next = await sendChatMessage(ctx, { body: 'Новый вопрос' });
  expect(next.created).toBe(true);
  expect(next.ticketId).not.toBe(chat.ticketId);
});

test('чат другого пользователя той же организации не продолжается', async () => {
  const mine = await sendChatMessage(await clientCtx(f.aUser), { body: 'Мой вопрос' });
  const other = await sendChatMessage(await clientCtx(f.aAdmin), { body: 'Вопрос коллеги' });
  expect(other.created).toBe(true);
  expect(other.ticketId).not.toBe(mine.ticketId);
});

test('сообщение в чат, ставший обычным обращением, возвращает режим live с событием и записью аудита', async () => {
  const ctx = await clientCtx(f.aUser);
  const chat = await sendChatMessage(ctx, { body: 'Вопрос' });
  await pools.root.query(`update hdt_tickets set mode = 'async', mode_changed_on = now() where ticket_id = $1`, [chat.ticketId]);
  await sendChatMessage(ctx, { body: 'Я вернулся' });
  expect((await ticketRow(chat.ticketId)).mode).toBe('live');
  expect(await modeEvents(chat.ticketId)).toEqual([{ payload: { from: 'async', to: 'live' }, is_internal: true }]);
  expect(await modeAudit(chat.ticketId)).toEqual([{ diff: { from: 'async', to: 'live' } }]);
});

test('пустое и слишком длинное сообщение отклоняются', async () => {
  const ctx = await clientCtx(f.aUser);
  await expect(sendChatMessage(ctx, { body: '   ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(sendChatMessage(ctx, { body: 'я'.repeat(20_001) })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('ответ на странице обращения из чата (портал, виджет) возвращает живой режим; обычное обращение не меняется', async () => {
  const ctx = await clientCtx(f.aUser);
  const chat = await sendChatMessage(ctx, { body: 'Вопрос' });
  await pools.root.query(`update hdt_tickets set mode = 'async', mode_changed_on = now() where ticket_id = $1`, [chat.ticketId]);
  await replyToTicket(ctx, { number: chat.number, body: 'Ответ со страницы' });
  expect((await ticketRow(chat.ticketId)).mode).toBe('live');
  const portal = await createTicket(ctx, { description: 'Обычное', type: 'bug', impact: 'minor', locale: 'ru' });
  await replyToTicket(ctx, { number: portal.number, body: 'Ответ' });
  expect((await ticketRow(portal.ticketId)).mode).toBe('async');
});
