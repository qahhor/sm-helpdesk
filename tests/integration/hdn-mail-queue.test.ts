import { beforeEach, expect, test } from 'vitest';
import type { StaffContext } from '@/modules/hdc/api';
import { withActor } from '@/db/with-actor';
import { listInboundReview, listOutbox, mailQueueCounts, retryOutbox, retryOutboxTx } from '@/modules/hdn/api/mail-queue';
import { dispatchOutbox, recordDelivery } from '@/modules/hdn/api/outbox';
import { createMemoryEmailProvider } from '@/modules/hdn/testing';
import { ticketNumbersForStaff } from '@/modules/hdt/api/ticket-numbers';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Очередь писем (FR-ADM-08, ТЗ 13 "Почта"; план W9, задача 1, решения 1-3): три вкладки только для администратора
// портала, чтение под актором сотрудника, без текста писем, заголовков и ссылок на исходное письмо.

const WEBHOOK = { type: 'system', job: 'email.webhook' } as const;
const SECRET = 'Текст переписки клиента: пароль от кассы 1234';
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  // Строки набора изоляции не мешают подсчётам этого файла.
  await pools.root.query(`delete from hdn_outbox`);
  await pools.root.query(`delete from hdn_email_inbound`);
});

const admin = () => staffCtx(f.adminStaff);

/** Время строки в прошлом: триггер отметок ставит created_on сам, поэтому правка мимо триггеров. */
async function backdate(table: 'hdn_outbox' | 'hdn_email_inbound', id: string, ago: string): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    const key = table === 'hdn_outbox' ? 'outbox_id' : 'inbound_id';
    const extra = table === 'hdn_email_inbound' ? ', received_on = now() - $2::interval' : '';
    await client.query(`update ${table} set created_on = now() - $2::interval${extra} where ${key} = $1`, [id, ago]);
    await client.query('commit');
  } finally {
    client.release();
  }
}

type Out = { status: string; channel?: string; lastError?: string | null; externalId?: string; ago?: string; kind?: 'user' | 'oncall'; attempts?: number };

async function outbox(row: Out): Promise<string> {
  const oncall = row.kind === 'oncall';
  const r = await pools.root.query(
    `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient_user_id, recipient, template, payload, status, attempts, external_id, last_error)
     values ($1, $2, $3, $4, $5, 'ticket_reply', $6, $7, $8, $9, $10) returning outbox_id`,
    [
      oncall ? null : f.tickets.aOrg.ticketId,
      row.channel ?? 'email',
      oncall ? 'oncall' : 'user',
      oncall ? null : f.aUser.userId,
      oncall ? 'duty@smartup24.com' : 'a-user@example.uz',
      JSON.stringify({ template: 'ticket_reply', body: SECRET }),
      row.status,
      row.attempts ?? 1,
      row.externalId ?? null,
      row.lastError ?? null,
    ],
  );
  const id = r.rows[0].outbox_id as string;
  if (row.ago) await backdate('hdn_outbox', id, row.ago);
  return id;
}

async function inbound(classification: string | null, opts: { ago?: string; subject?: string; processed?: boolean; ticket?: boolean } = {}): Promise<string> {
  const r = await pools.root.query(
    `insert into hdn_email_inbound (ticket_id, provider_id, from_address, subject, headers, raw_ref, received_on, processed_on, classification)
     values ($1, gen_random_uuid()::text, 'sender@client.example', $2, $3, 'raw/secret-ref', now(),
             case when $4 then now() else null end, $5) returning inbound_id`,
    [
      opts.ticket ? f.tickets.aOrg.ticketId : null,
      opts.subject ?? 'Не печатается накладная',
      JSON.stringify([['X-Secret-Header', SECRET]]),
      opts.processed ?? classification !== null,
      classification,
    ],
  );
  const id = r.rows[0].inbound_id as string;
  if (opts.ago) await backdate('hdn_email_inbound', id, opts.ago);
  return id;
}

test('sent tab lists sent, delivered and skipped rows newest first', async () => {
  const old = await outbox({ status: 'sent', ago: '3 hours' });
  const delivered = await outbox({ status: 'delivered', ago: '2 hours' });
  const skipped = await outbox({ status: 'skipped', ago: '1 hour' });
  await outbox({ status: 'failed', lastError: 'bounced' });
  await outbox({ status: 'queued' });
  await outbox({ status: 'sent', channel: 'telegram' });
  const page = await listOutbox(admin(), { tab: 'sent' });
  expect(page.rows.map((row) => [row.outboxId, row.status])).toEqual([
    [skipped, 'skipped'],
    [delivered, 'delivered'],
    [old, 'sent'],
  ]);
  expect(page.next).toBeNull();
  expect(page.rows[0]).toMatchObject({ channel: 'email', template: 'ticket_reply', recipientKind: 'user', recipientUserId: f.aUser.userId, recipient: null, ticketId: f.tickets.aOrg.ticketId, attempts: 1, reason: null });
  // Фильтр канала: Telegram отдельно.
  expect((await listOutbox(admin(), { tab: 'sent', channel: 'telegram' })).rows).toHaveLength(1);
});

test('failed tab shows bounce and complaint reasons from delivery events', async () => {
  const bounced = await outbox({ status: 'sent', externalId: 'resend-bounce', ago: '2 minutes' });
  const complained = await outbox({ status: 'delivered', externalId: 'resend-complaint', ago: '1 minute' });
  const retrying = await outbox({ status: 'queued', lastError: 'код 503', ago: '3 minutes' });
  await outbox({ status: 'queued' });
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: 'resend-bounce', status: 'bounced', reason: 'Mailbox does not exist' });
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: 'resend-complaint', status: 'complained', reason: null });
  const page = await listOutbox(admin(), { tab: 'failed' });
  expect(page.rows.map((row) => [row.outboxId, row.status, row.reason])).toEqual([
    [complained, 'failed', { code: 'complained', detail: '' }],
    [bounced, 'failed', { code: 'bounced', detail: 'Mailbox does not exist' }],
    [retrying, 'queued', { code: 'http', detail: '', status: 503 }],
  ]);
  // Отказ и жалоба пришли на письмо, которое сервис принял (sent_on есть): отправить снова нельзя (решение 0186).
  await pools.root.query(`update hdn_outbox set sent_on = now() where outbox_id in ($1, $2)`, [bounced, complained]);
  const never = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503' });
  expect((await listOutbox(admin(), { tab: 'failed' })).rows.map((row) => [row.outboxId, row.retryable])).toEqual([
    [never, true],
    [complained, false],
    [bounced, false],
    [retrying, false],
  ]);
});

test('delayed sent row appears among delivery problems', async () => {
  const id = await outbox({ status: 'sent', externalId: 'resend-delayed' });
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: 'resend-delayed', status: 'delayed', reason: null });
  expect((await listOutbox(admin(), { tab: 'failed' })).rows.map((row) => [row.outboxId, row.reason])).toEqual([[id, { code: 'delayed', detail: '' }]]);
  // В отправленных задержанное письмо не повторяется.
  expect((await listOutbox(admin(), { tab: 'sent' })).rows).toEqual([]);
});

test('oncall row shows its address, user row shows no address', async () => {
  await outbox({ status: 'sent', kind: 'oncall' });
  await outbox({ status: 'sent', ago: '1 minute' });
  const rows = (await listOutbox(admin(), { tab: 'sent' })).rows;
  expect(rows.map((row) => [row.recipientKind, row.recipient])).toEqual([
    ['oncall', 'duty@smartup24.com'],
    ['user', null],
  ]);
});

test('inbound review tab lists review, rate_limited, spam and stale rows, not new or reply', async () => {
  const review = await inbound('review', { ago: '1 minute', ticket: true });
  const limited = await inbound('rate_limited', { ago: '2 minutes' });
  const spam = await inbound('spam', { ago: '3 minutes' });
  const stale = await inbound(null, { ago: '20 minutes' });
  await inbound(null, { ago: '5 minutes' });
  await inbound('new');
  await inbound('reply');
  await inbound('auto');
  await inbound('bounce');
  const page = await listInboundReview(admin(), {});
  expect(page.rows.map((row) => [row.inboundId, row.kind])).toEqual([
    [review, 'review'],
    [limited, 'rate_limited'],
    [spam, 'spam'],
    [stale, 'stale'],
  ]);
  expect(page.rows[0]).toMatchObject({ fromAddress: 'sender@client.example', subject: 'Не печатается накладная', ticketId: f.tickets.aOrg.ticketId });
  expect(page.rows[1]?.ticketId).toBeNull();
});

test('long subject is cut to 200 characters', async () => {
  await inbound('review', { subject: `<b>${'я'.repeat(400)}</b>` });
  const [row] = (await listInboundReview(admin(), {})).rows;
  expect(row?.subject).toHaveLength(200);
  expect(row?.subject.startsWith('<b>')).toBe(true);
});

test('keyset paging returns each row once across pages', async () => {
  // 120 строк в пределах нескольких миллисекунд: у части одно и то же время, у части разные микросекунды одной
  // миллисекунды. Ключ держит время до микросекунды и идентификатор.
  await pools.root.query(
    `insert into hdn_outbox (ticket_id, channel, recipient_kind, recipient_user_id, template, payload, status, attempts)
     select $1, 'email', 'user', $2, 'ticket_reply', $3, 'sent', 1 from generate_series(1, 120) g`,
    [f.tickets.aOrg.ticketId, f.aUser.userId, JSON.stringify({ template: 'ticket_reply', body: SECRET })],
  );
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `update hdn_outbox o set created_on = date_trunc('milliseconds', o.created_on) - (n.i / 40) * interval '1 millisecond' + (n.i % 3) * interval '1 microsecond'
         from (select outbox_id, row_number() over (order by outbox_id) as i from hdn_outbox) n where n.outbox_id = o.outbox_id`,
    );
    await client.query('commit');
  } finally {
    client.release();
  }
  const seen: string[] = [];
  let before: string | undefined;
  for (let i = 0; i < 5; i++) {
    const page = await listOutbox(admin(), { tab: 'sent', before });
    seen.push(...page.rows.map((row) => row.outboxId));
    if (!page.next) break;
    expect(page.rows).toHaveLength(50);
    before = page.next;
  }
  expect(seen).toHaveLength(120);
  expect(new Set(seen).size).toBe(120);
  const all = (await pools.root.query(`select outbox_id from hdn_outbox order by created_on desc, outbox_id desc`)).rows.map((row) => row.outbox_id);
  expect(seen).toEqual(all);

  for (let g = 0; g < 60; g++) await inbound('spam', { ago: `${Math.floor(g / 4)} seconds` });
  const first = await listInboundReview(admin(), {});
  expect(first.rows).toHaveLength(50);
  const second = await listInboundReview(admin(), { before: first.next ?? undefined });
  expect(second.next).toBeNull();
  expect(new Set([...first.rows, ...second.rows].map((row) => row.inboundId)).size).toBe(60);
});

test('wrong paging key, tab or channel: first page or invalid_input', async () => {
  const id = await outbox({ status: 'sent' });
  expect((await listOutbox(admin(), { tab: 'sent', before: 'garbage' })).rows.map((row) => row.outboxId)).toEqual([id]);
  await expect(listOutbox(admin(), { tab: 'inbound' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listOutbox(admin(), { tab: 'sent', channel: 'sms' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listOutbox(admin(), { tab: 'sent', extra: 1 })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('payload, headers and raw_ref are never returned', async () => {
  await outbox({ status: 'sent' });
  await outbox({ status: 'failed', lastError: 'bounced: x' });
  await inbound('review');
  const out = [...(await listOutbox(admin(), { tab: 'sent' })).rows, ...(await listOutbox(admin(), { tab: 'failed' })).rows];
  const inb = (await listInboundReview(admin(), {})).rows;
  for (const row of out) expect(Object.keys(row).sort()).toEqual(['attempts', 'channel', 'createdOn', 'outboxId', 'reason', 'recipient', 'recipientKind', 'recipientUserId', 'retryable', 'status', 'template', 'ticketId']);
  for (const row of inb) expect(Object.keys(row).sort()).toEqual(['fromAddress', 'inboundId', 'kind', 'receivedOn', 'subject', 'ticketId']);
  const text = JSON.stringify([out, inb]);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain('raw/secret-ref');
  expect(text).not.toContain('X-Secret-Header');
});

test('client, guest and non-admin staff are refused', async () => {
  const client = (await clientCtx(f.aAdmin)) as unknown as StaffContext;
  const bot = staffCtx(await staffWithRole('agent_bot' as never));
  // Посетитель без входа: контекста нет вовсе, у него нет и актора сотрудника.
  const guest = { actor: { type: 'system', job: 'guest' } } as unknown as StaffContext;
  for (const ctx of [client, guest, bot, staffCtx(f.l1), staffCtx(f.care), staffCtx(await staffWithRole('agent_l2')), staffCtx(await staffWithRole('product'))]) {
    await expect(listOutbox(ctx, { tab: 'sent' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(listInboundReview(ctx, {})).rejects.toMatchObject({ code: 'forbidden' });
    await expect(mailQueueCounts(ctx, {})).rejects.toMatchObject({ code: 'forbidden' });
  }
});

test('counts for the last 7 days match the rows', async () => {
  await outbox({ status: 'sent' });
  await outbox({ status: 'delivered', ago: '6 days' });
  await outbox({ status: 'sent', ago: '8 days' });
  await outbox({ status: 'failed', lastError: 'bounced' });
  await outbox({ status: 'sent', lastError: 'delayed', ago: '2 days' });
  await outbox({ status: 'failed', lastError: 'bounced', ago: '9 days' });
  await outbox({ status: 'failed', channel: 'telegram', lastError: 'код 400' });
  await inbound('review');
  await inbound('spam', { ago: '3 days' });
  await inbound('rate_limited', { ago: '10 days' });
  await inbound(null, { ago: '1 hour' });
  await inbound('new');
  expect(await mailQueueCounts(admin(), {})).toEqual({ sent: 2, failed: 2, inbound: 3 });
  expect(await mailQueueCounts(admin(), { channel: 'telegram' })).toEqual({ sent: 0, failed: 1, inbound: 3 });
  // Строки старше 7 суток в списке есть, в счётчике нет.
  expect((await listOutbox(admin(), { tab: 'sent' })).rows).toHaveLength(2 + 1);
});

test('ticket numbers for queue rows: staff only, ids of the rows only', async () => {
  const numbers = await ticketNumbersForStaff(admin(), [f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId, f.tickets.aOrg.ticketId]);
  expect(numbers).toEqual(new Map([[f.tickets.aOrg.ticketId, f.tickets.aOrg.number], [f.tickets.bOrg.ticketId, f.tickets.bOrg.number]]));
  expect(await ticketNumbersForStaff(admin(), [])).toEqual(new Map());
  await expect(ticketNumbersForStaff((await clientCtx(f.aUser)) as unknown as StaffContext, [f.tickets.aOrg.ticketId])).rejects.toMatchObject({ code: 'forbidden' });
  await expect(ticketNumbersForStaff(admin(), ['not-a-uuid'])).rejects.toMatchObject({ code: 'invalid_input' });
});

// --- Повтор отправки (план W9, задача 1b; решение 0186) ---

const DISPATCH = { type: 'system', job: 'outbox.dispatch' } as const;
const stale = (): StaffContext => ({ ...admin(), freshAuthAt: new Date(Date.now() - 16 * 60_000) });
const stateOf = (id: string) => pools.root.query(`select status, attempts, last_error from hdn_outbox where outbox_id = $1`, [id]).then((r) => r.rows[0]);
const retriedAudit = () => pools.root.query(`select object_type, object_id, diff from hdc_audit_log where action = 'outbox.retried' order by object_id`).then((r) => r.rows);

test('admin with fresh sign-in requeues a failed row and the worker sends it', async () => {
  await pools.root.query(`update auth."user" set email = 'a-user@example.uz', "emailVerified" = true where id = $1`, [f.aUser.userId]);
  const id = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503' });
  // Данные настоящего письма об ответе: по ним отправка соберёт письмо.
  const t = f.tickets.aOrg;
  await pools.root.query(`update hdn_outbox set payload = $2 where outbox_id = $1`, [id, JSON.stringify({ template: 'ticket_reply', number: t.number, title: t.title, url: `/tickets/${t.number}`, body: 'Проверьте настройки печати.' })]);
  expect(await retryOutbox(admin(), { ids: [id] })).toEqual({ retried: 1 });
  expect(await stateOf(id)).toEqual({ status: 'queued', attempts: 0, last_error: 'код 503' });
  const provider = createMemoryEmailProvider();
  expect(await dispatchOutbox(DISPATCH, new Date(), provider)).toMatchObject({ sent: 1 });
  expect(provider.sent.map((s) => s.message.to)).toEqual(['a-user@example.uz']);
  expect(await stateOf(id)).toMatchObject({ status: 'sent', attempts: 1, last_error: null });
});

test('stale session, non-admin, client are refused', async () => {
  const id = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503' });
  await expect(retryOutbox(stale(), { ids: [id] })).rejects.toMatchObject({ code: 'stale_session' });
  const client = (await clientCtx(f.aAdmin)) as unknown as StaffContext;
  for (const ctx of [client, staffCtx(f.l1), staffCtx(f.care), staffCtx(await staffWithRole('agent_l2')), staffCtx(await staffWithRole('product'))])
    await expect(retryOutbox(ctx, { ids: [id] })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await stateOf(id)).toMatchObject({ status: 'failed', attempts: 6 });
  expect(await retriedAudit()).toEqual([]);
});

test('a sent, queued or bounced row cannot be changed by admin', async () => {
  const sent = await outbox({ status: 'sent' });
  const queued = await outbox({ status: 'queued', lastError: 'код 503', attempts: 2 });
  const bounced = await outbox({ status: 'sent', externalId: 'resend-retry-bounce' });
  await recordDelivery(WEBHOOK, { kind: 'delivery', emailId: 'resend-retry-bounce', status: 'bounced', reason: 'Mailbox does not exist' });
  // Отказ сервера получателя: письмо принято сервисом, повтор не делается (решение 0186).
  await pools.root.query(`update hdn_outbox set sent_on = now() where outbox_id = $1`, [bounced]);
  expect(await retryOutbox(admin(), { ids: [sent, queued, bounced] })).toEqual({ retried: 0 });
  expect(await stateOf(sent)).toMatchObject({ status: 'sent' });
  expect(await stateOf(queued)).toMatchObject({ status: 'queued', attempts: 2 });
  expect(await stateOf(bounced)).toMatchObject({ status: 'failed' });
  expect(await retriedAudit()).toEqual([]);
});

test('audit row is written in the same transaction', async () => {
  const a = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503' });
  const b = await outbox({ status: 'failed', attempts: 6, lastError: 'нет ответа' });
  // Откат действия откатывает и строки, и записи журнала.
  await expect(
    withActor(f.adminStaff.actor, async (tx) => {
      await retryOutboxTx(tx, [a, b]);
      throw new Error('откат');
    }),
  ).rejects.toThrow('откат');
  expect(await stateOf(a)).toMatchObject({ status: 'failed' });
  expect(await retriedAudit()).toEqual([]);
  expect(await retryOutbox(admin(), { ids: [a, b, a] })).toEqual({ retried: 2 });
  expect(await retriedAudit()).toEqual(
    [a, b].sort().map((id) => ({ object_type: 'outbox', object_id: id, diff: { from: 'failed', to: 'queued', attempts: 6 } })),
  );
});

test('retry input: 1 to 50 uuids, otherwise invalid_input', async () => {
  for (const input of [{}, { ids: [] }, { ids: ['x'] }, { ids: Array.from({ length: 51 }, () => crypto.randomUUID()) }, { ids: [crypto.randomUUID()], extra: 1 }, null])
    await expect(retryOutbox(admin(), input)).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await retryOutbox(admin(), { ids: Array.from({ length: 50 }, () => crypto.randomUUID()) })).toEqual({ retried: 0 });
});

/** Строка Telegram и её запасное письмо в заданном статусе (fallback_for, миграция 0040). */
async function telegramWithFallback(fallbackStatus: 'queued' | 'sent' | 'delivered' | 'skipped'): Promise<{ telegram: string; email: string }> {
  const telegram = await outbox({ status: 'failed', channel: 'telegram', attempts: 6, lastError: 'код 502' });
  const email = await outbox({ status: fallbackStatus });
  await pools.root.query(`update hdn_outbox set fallback_for = $1, sent_on = case when $3 in ('sent', 'delivered') then now() end where outbox_id = $2`, [telegram, email, fallbackStatus]);
  return { telegram, email };
}

test('retry is refused for a row older than 7 days and for Telegram whose fallback email went out (decision 0186)', async () => {
  const old = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503', ago: '8 days' });
  const recent = await outbox({ status: 'failed', attempts: 6, lastError: 'код 503', ago: '6 days' });
  const covered = await telegramWithFallback('sent');
  const pending = await telegramWithFallback('queued');
  const flags = async (channel: 'email' | 'telegram') => new Map((await listOutbox(admin(), { tab: 'failed', channel })).rows.map((row) => [row.outboxId, row.retryable]));
  const email = await flags('email');
  expect([email.get(old), email.get(recent)]).toEqual([false, true]);
  const telegram = await flags('telegram');
  expect([telegram.get(covered.telegram), telegram.get(pending.telegram)]).toEqual([false, true]);

  await expect(retryOutbox(admin(), { ids: [old] })).rejects.toMatchObject({ code: 'retry_expired' });
  await expect(retryOutbox(admin(), { ids: [covered.telegram] })).rejects.toMatchObject({ code: 'retry_fallback_sent' });
  // Отказ отменяет всё действие: годная строка того же действия тоже не вернулась.
  await expect(retryOutbox(admin(), { ids: [recent, old] })).rejects.toMatchObject({ code: 'retry_expired' });
  for (const id of [old, recent, covered.telegram]) expect(await stateOf(id)).toMatchObject({ status: 'failed', attempts: 6 });
  expect(await retriedAudit()).toEqual([]);
  // Годные строки возвращаются: письмо моложе 7 суток и Telegram, запасное письмо которого ещё не ушло.
  expect(await retryOutbox(admin(), { ids: [recent, pending.telegram] })).toEqual({ retried: 2 });
});

// План HDN1, часть Д (У2): поиск по адресу или по получателю и отбор по шаблону. Адрес пользователя по-прежнему не
// показывается: поиск находит строку, а не раскрывает адрес.
test('search by address part, by recipient ids and by template', async () => {
  const sent = await outbox({ status: 'sent' });
  const failed = await outbox({ status: 'failed', lastError: 'bounced' });
  const duty = await outbox({ status: 'sent', kind: 'oncall' });
  await pools.root.query(`update hdn_outbox set template = 'staff_mention', payload = payload || '{"template": "staff_mention"}' where outbox_id = $1`, [duty]);
  // Письмо пользователю, которое ещё не уходило: адреса в строке нет, находит его только поиск по получателю.
  const unsent = await outbox({ status: 'failed', lastError: 'http' });
  await pools.root.query(`update hdn_outbox set recipient = null where outbox_id = $1`, [unsent]);

  const ids = (page: { rows: { outboxId: string }[] }) => page.rows.map((r) => r.outboxId).sort();
  expect(ids(await listOutbox(admin(), { tab: 'sent', q: 'A-USER@example' }))).toEqual([sent]);
  expect(ids(await listOutbox(admin(), { tab: 'failed', q: 'a-user' }))).toEqual([failed]);
  expect(ids(await listOutbox(admin(), { tab: 'failed', q: 'a-user', userIds: [f.aUser.userId] }))).toEqual([failed, unsent].sort());
  expect(ids(await listOutbox(admin(), { tab: 'sent', template: 'staff_mention' }))).toEqual([duty]);
  expect(ids(await listOutbox(admin(), { tab: 'sent', q: 'duty@', template: 'ticket_reply' }))).toEqual([]);
  // Знаки шаблона LIKE ищутся как текст, а не как подстановка.
  expect(ids(await listOutbox(admin(), { tab: 'sent', q: '%' }))).toEqual([]);
  // Неизвестный шаблон и слишком длинный запрос: invalid_input.
  await expect(listOutbox(admin(), { tab: 'sent', template: 'нет такого' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listOutbox(admin(), { tab: 'sent', q: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('search keeps keyset paging', async () => {
  const made: string[] = [];
  for (let i = 0; i < 55; i++) made.push(await outbox({ status: 'sent' }));
  for (let i = 0; i < 5; i++) await outbox({ status: 'sent', kind: 'oncall' });
  const seen: string[] = [];
  let before: string | undefined;
  for (let n = 0; n < 3; n++) {
    const page = await listOutbox(admin(), { tab: 'sent', q: 'a-user@', ...(before ? { before } : {}) });
    seen.push(...page.rows.map((r) => r.outboxId));
    if (!page.next) break;
    before = page.next;
  }
  expect(seen.sort()).toEqual(made.sort());
});
