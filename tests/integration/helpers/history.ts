import { randomBytes, randomUUID } from 'node:crypto';
import { webhookKeyHash } from '@/modules/hdh/testing';
import { rootWithoutTriggers } from './agent';
import { pools } from './db';

// Данные для карточки клиента и вкладки "Все каналы" (веха C7, поток Б): аккаунты каналов, звонки, группы и
// обращения из каналов строками в базе под суперпользователем.

export async function channelAccount(kind: 'pbx' | 'telegram_bot'): Promise<string> {
  const r = await pools.root.query(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config) values ($1, $2, $3, $4, '{}') returning account_id`, [
    kind,
    kind === 'pbx' ? 'АТС' : 'Бот',
    webhookKeyHash(randomBytes(32).toString('base64url')),
    kind === 'pbx' ? 'ONLINEPBX_API_KEY' : 'TELEGRAM_BOT_TOKEN',
  ]);
  return r.rows[0].account_id as string;
}

export type SeedCall = {
  accountId: string;
  number: string | null;
  userId?: string | null;
  orgId?: string | null;
  ticketId?: string | null;
  status?: 'missed' | 'ended';
  minutesAgo?: number;
};

/** Завершённый или пропущенный входящий звонок. */
export async function seedCall(input: SeedCall): Promise<string> {
  const status = input.status ?? 'ended';
  const r = await pools.root.query(
    `insert into hdh_calls (account_id, external_call_id, direction, client_number, user_id, org_id, ticket_id, status, started_on, answered_on, ended_on, duration_s)
     values ($1, $2, 'in', $3, $4, $5, $6, $7, now() - make_interval(mins => $8), case when $7 = 'ended' then now() - make_interval(mins => $8) end, now() - make_interval(mins => $8), case when $7 = 'ended' then 65 else 0 end)
     returning call_id`,
    [input.accountId, `call-${randomUUID()}`, input.number, input.userId ?? null, input.orgId ?? null, input.ticketId ?? null, status, input.minutesAgo ?? 5],
  );
  return r.rows[0].call_id as string;
}

/** Группа Telegram, привязанная к организации. */
export async function seedGroup(accountId: string, orgId: string | null, title: string): Promise<string> {
  const r = await pools.root.query(`insert into hdh_threads (account_id, kind, external_id, org_id, settings) values ($1, 'group', $2, $3, $4) returning thread_id`, [
    accountId,
    `-100${Math.floor(Math.random() * 1e9)}`,
    orgId,
    JSON.stringify({ title }),
  ]);
  return r.rows[0].thread_id as string;
}

/** Обращение из канала. daysAgo сдвигает дату создания назад. */
export async function seedChannelTicket(input: { orgId: string; authorId: string; source: string; title: string; daysAgo?: number }): Promise<{ ticketId: string; number: number }> {
  const r = await pools.root.query(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, visibility, title, description, locale, source)
     values ($1, $2, 'question', 'minor', 'p3', 'private', $3, $3, 'ru', $4) returning ticket_id, number`,
    [input.orgId, input.authorId, input.title, input.source],
  );
  // Дату создания заполняет база (триггер служебных колонок): назад она сдвигается без триггеров.
  if (input.daysAgo) await rootWithoutTriggers(`update hdt_tickets set created_on = now() - make_interval(days => $2) where ticket_id = $1`, [r.rows[0].ticket_id, input.daysAgo]);
  return { ticketId: r.rows[0].ticket_id as string, number: Number(r.rows[0].number) };
}

export async function seedIdentity(userId: string, kind: 'telegram' | 'whatsapp' | 'phone', externalId: string, displayName: string | null = null): Promise<void> {
  await pools.root.query(
    `insert into hdu_contact_identities (user_id, kind, external_id, display_name, verified, verified_on, source) values ($1, $2, $3, $4, 'linked', now(), $5)`,
    [userId, kind, externalId, displayName, kind === 'phone' ? 'staff' : 'messenger'],
  );
}
