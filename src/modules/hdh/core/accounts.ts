import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, isNull, ne, or, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import type { ChannelAccount } from '../adapter';
import { testChannelEnabled } from '../adapters/test';
import type { AccountKind, AccountStatus } from '../pref';
import { calls, channelAccounts, channelInbound, channelThreads, channelUsage, visitorSessions, waTemplates } from '../schema';
import { TRANSCRIPTION_CATEGORY } from './channel-metrics';

// Модуль hdh, слой core: аккаунты каналов (план C0, решения 4, 5, 17; CH-20). Ключ вебхука случайный, в базе только
// его sha256; полный адрес администратор видит один раз при создании. Включение и выключение пишется в журнал аудита
// в той же транзакции. Вид test создаётся только при включённой заглушке канала.

export const webhookKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

const SELECT = {
  accountId: channelAccounts.accountId,
  kind: channelAccounts.kind,
  name: channelAccounts.name,
  config: channelAccounts.config,
  secretRef: channelAccounts.secretRef,
  status: channelAccounts.status,
  isPrimary: channelAccounts.isPrimary,
};

/** Порядок выбора аккаунта вида: основной, затем самый ранний (план EXT1-2, решение 1). */
const PRIMARY_FIRST = [desc(channelAccounts.isPrimary), asc(channelAccounts.createdOn)] as const;

type Tx = Parameters<Parameters<typeof withActor>[1]>[0];

/** Новый аккаунт вида становится основным, если основного ещё нет (первый аккаунт вида, решение 0340). */
async function noPrimaryYet(tx: Tx, kind: AccountKind): Promise<boolean> {
  const rows = await tx
    .select({ accountId: channelAccounts.accountId })
    .from(channelAccounts)
    .where(and(eq(channelAccounts.kind, kind), eq(channelAccounts.isPrimary, true)))
    .limit(1);
  return rows.length === 0;
}

/** Аккаунт по ключу из адреса вебхука. Ключ не того вида или чужой: null, без различия причин (C-T1). */
export async function accountByWebhookKey(actor: SystemActor, key: string): Promise<ChannelAccount | null> {
  if (!KEY_SHAPE.test(key)) return null;
  const rows = await withActor(actor, (tx) => tx.select(SELECT).from(channelAccounts).where(eq(channelAccounts.webhookKeyHash, webhookKeyHash(key))).limit(1));
  return rows[0] ?? null;
}

export async function accountById(actor: SystemActor, accountId: string): Promise<ChannelAccount | null> {
  const rows = await withActor(actor, (tx) => tx.select(SELECT).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1));
  return rows[0] ?? null;
}

export type CreatedAccount = { accountId: string; webhookKey: string };

/**
 * Новый аккаунт заглушки канала (план C0, решение 2). Делает администратор под своим актором: политика базы
 * пускает только его. Заглушка выключена (production): null.
 */
export async function createTestAccountTx(actor: StaffActor, name: string): Promise<CreatedAccount | null> {
  if (!testChannelEnabled()) return null;
  const webhookKey = newWebhookKey();
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .insert(channelAccounts)
      .values({ kind: 'test' satisfies AccountKind, name, webhookKeyHash: webhookKeyHash(webhookKey), secretRef: 'TEST_CHANNEL_SECRET' })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) throw new Error('hdh: аккаунт не создан');
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'test', name } });
    return { accountId: row.accountId, webhookKey };
  });
}

/** Открытый ключ встраивания чата сайта (план EXT1-3): 16 случайных байт, 32 шестнадцатеричных знака. */
export const newEmbedKey = () => randomBytes(16).toString('hex');

/** Новый случайный ключ вебхука: 32 байта base64url, в базе только его sha256. */
export const newWebhookKey = () => randomBytes(32).toString('base64url');

/**
 * Аккаунт клиентского бота Telegram (план C1, решение 1): создаёт его администратор или меняет ключ вебхука уже
 * подключённого. Без accountId: бот из окружения (TELEGRAM_BOT_TOKEN), основной бот портала до EXT1-2. С accountId:
 * новый ключ вебхука этого бота (решение 0340). Система (команда консоли) только меняет ключ: создавать аккаунты
 * политика базы ей не даёт, и аккаунта нет: null. Переподключение переписывает настройки и снимает пометки проверки.
 */
export async function saveTelegramAccountTx(
  actor: StaffActor | SystemActor,
  input: { username: string; webhookKey: string; accountId?: string },
): Promise<{ accountId: string; created: boolean } | null> {
  const name = `@${input.username}`.slice(0, 100);
  return withActor(actor, async (tx) => {
    await lockKind(tx, 'telegram_bot');
    const where = input.accountId
      ? and(eq(channelAccounts.kind, 'telegram_bot'), eq(channelAccounts.accountId, input.accountId))
      : and(eq(channelAccounts.kind, 'telegram_bot'), eq(channelAccounts.secretRef, 'TELEGRAM_BOT_TOKEN'));
    const current = (await tx.select({ accountId: channelAccounts.accountId }).from(channelAccounts).where(where).orderBy(...PRIMARY_FIRST).limit(1).for('update'))[0];
    const config = input.accountId ? { username: input.username } : { username: input.username, legacyForward: true };
    if (current) {
      await tx.update(channelAccounts).set({ webhookKeyHash: webhookKeyHash(input.webhookKey), name, config }).where(eq(channelAccounts.accountId, current.accountId));
      await writeAudit(tx, { action: 'channel.account_changed', objectType: 'channel_account', objectId: current.accountId, diff: { webhook: 'rotated', name } });
      return { accountId: current.accountId, created: false };
    }
    if (actor.type !== 'staff' || input.accountId) return null;
    const [row] = await tx
      .insert(channelAccounts)
      .values({ kind: 'telegram_bot' satisfies AccountKind, name, webhookKeyHash: webhookKeyHash(input.webhookKey), secretRef: 'TELEGRAM_BOT_TOKEN', config, isPrimary: await noPrimaryYet(tx, 'telegram_bot') })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) throw new Error('hdh: аккаунт не создан');
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'telegram_bot', name } });
    return { accountId: row.accountId, created: true };
  });
}

/**
 * Новый бот Telegram с токеном из формы (решение 0340): токен и секрет вебхука сохраняет вызывающий в секретах
 * аккаунта. Бот с тем же именем уже подключён: null.
 */
export async function createTelegramAccountTx(actor: StaffActor, input: { username: string; webhookKey: string }): Promise<{ accountId: string } | null> {
  const name = `@${input.username}`.slice(0, 100);
  return withActor(actor, async (tx) => {
    await lockKind(tx, 'telegram_bot');
    const same = await tx
      .select({ accountId: channelAccounts.accountId })
      .from(channelAccounts)
      .where(and(eq(channelAccounts.kind, 'telegram_bot'), sql`${channelAccounts.config} ->> 'username' = ${input.username}`))
      .limit(1);
    if (same.length > 0) return null;
    const [row] = await tx
      .insert(channelAccounts)
      .values({ kind: 'telegram_bot' satisfies AccountKind, name, webhookKeyHash: webhookKeyHash(input.webhookKey), config: { username: input.username }, isPrimary: await noPrimaryYet(tx, 'telegram_bot') })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) throw new Error('hdh: аккаунт не создан');
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'telegram_bot', name } });
    return { accountId: row.accountId };
  });
}

/** Бот с таким именем уже подключён на портале (решение 0340). */
export async function telegramUsernameTaken(actor: StaffActor, username: string): Promise<boolean> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId })
      .from(channelAccounts)
      .where(and(eq(channelAccounts.kind, 'telegram_bot'), sql`${channelAccounts.config} ->> 'username' = ${username}`))
      .limit(1),
  );
  return rows.length > 0;
}

/**
 * Отказ подключить бота (веха CA, CH-55, решение 0312): режим приватности в группах выключен. Запись в журнал аудита
 * под актором того, кто подключал (администратор кнопкой или система командой консоли). Токена бота в записи нет.
 */
export async function refuseTelegramConnectTx(actor: StaffActor | SystemActor, input: { username: string; reason: 'privacy_off'; accountId?: string }): Promise<void> {
  await withActor(actor, async (tx) => {
    const where = input.accountId
      ? and(eq(channelAccounts.kind, 'telegram_bot'), eq(channelAccounts.accountId, input.accountId))
      : sql`${channelAccounts.kind} = 'telegram_bot' and ${channelAccounts.config} ->> 'username' = ${input.username}`;
    const current = (await tx.select({ accountId: channelAccounts.accountId }).from(channelAccounts).where(where).limit(1))[0];
    await writeAudit(tx, {
      action: 'channel.connect_refused',
      objectType: 'channel_account',
      ...(current ? { objectId: current.accountId } : {}),
      diff: { kind: 'telegram_bot', reason: input.reason, name: `@${input.username}`.slice(0, 100) },
    });
  });
}

/** Пометки ежедневной проверки бота в настройках аккаунта (веха CA, CH-55): режим приватности и время проверки. */
export type TelegramCheckMark = { privacyOff: boolean; checkedOn: Date | null };

export function telegramCheckMarkOf(config: Record<string, unknown>): TelegramCheckMark {
  const at = typeof config.privacyCheckedOn === 'string' ? new Date(config.privacyCheckedOn) : null;
  return { privacyOff: config.privacyOff === true, checkedOn: at && !Number.isNaN(at.getTime()) ? at : null };
}

/** Итог ежедневной проверки в настройках аккаунта бота. Переподключение кнопкой переписывает настройки и снимает пометку. */
export async function saveTelegramCheckTx(system: SystemActor, accountId: string, mark: { privacyOff: boolean; checkedOn: Date }): Promise<void> {
  await withActor(system, (tx) =>
    tx
      .update(channelAccounts)
      .set({ config: sql`${channelAccounts.config} || ${JSON.stringify({ privacyOff: mark.privacyOff, privacyCheckedOn: mark.checkedOn.toISOString() })}::jsonb` })
      .where(and(eq(channelAccounts.accountId, accountId), eq(channelAccounts.kind, 'telegram_bot'))),
  );
}

/**
 * Аккаунт чата на сайте (веха C4, CH-20; план C4, решение 10), создаёт администратор. Аккаунтов может быть несколько
 * (решение 0340); первый становится основным. Ключ вебхука каналу не нужен (посетитель пишет через /api/chat/*), но
 * колонка обязательна: случайный ключ, который никому не показывается.
 */
export async function createSiteChatAccountTx(actor: StaffActor, name: string): Promise<{ accountId: string } | null> {
  return withActor(actor, async (tx) => {
    await lockKind(tx, 'webchat_site');
    const [row] = await tx
      .insert(channelAccounts)
      .values({ kind: 'webchat_site' satisfies AccountKind, name, webhookKeyHash: webhookKeyHash(newWebhookKey()), embedKey: newEmbedKey(), isPrimary: await noPrimaryYet(tx, 'webchat_site') })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) return null;
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'webchat_site', name } });
    return { accountId: row.accountId };
  });
}

/** Создание аккаунтов одного вида по очереди: признак основного выбирается без гонки. */
async function lockKind(tx: Tx, kind: AccountKind): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`hdh.accounts:${kind}`}, 0))`);
}

/**
 * Номер WhatsApp (веха C5, решение 0270), создаёт администратор; номеров может быть несколько (решение 0340). В
 * настройках только идентификаторы номера и бизнес-аккаунта Meta. Токен, секрет приложения и проверочный код: из
 * секретов аккаунта (hdh_account_secrets), а у основного номера без них из окружения (secret_ref). Адрес вебхука с
 * новым ключом показывается один раз.
 */
export async function createWhatsAppAccountTx(
  actor: StaffActor,
  input: { name: string; phoneNumberId: string; wabaId: string; displayPhone: string; envSecrets: boolean },
): Promise<CreatedAccount | null> {
  const webhookKey = newWebhookKey();
  return withActor(actor, async (tx) => {
    await lockKind(tx, 'whatsapp_number');
    const [row] = await tx
      .insert(channelAccounts)
      .values({
        kind: 'whatsapp_number' satisfies AccountKind,
        name: input.name,
        webhookKeyHash: webhookKeyHash(webhookKey),
        secretRef: input.envSecrets ? 'WHATSAPP_ACCESS_TOKEN' : null,
        isPrimary: await noPrimaryYet(tx, 'whatsapp_number'),
        config: { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, displayPhone: input.displayPhone },
      })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) return null;
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'whatsapp_number', name: input.name } });
    return { accountId: row.accountId, webhookKey };
  });
}

/**
 * АТС (веха C6, решение 0271), создаёт администратор; АТС может быть несколько, в том числе разных провайдеров
 * (решение 0340). В настройках провайдер, домен АТС, адреса, с которых АТС шлёт события, и включён ли звонок из
 * обращения. Ключ API: из секретов аккаунта, а у АТС без него из окружения (secret_ref). Адрес вебхука с новым ключом
 * показывается один раз.
 */
export async function createPbxAccountTx(
  actor: StaffActor,
  input: { name: string; provider: string; domain: string; allowedIps: string[]; originate: boolean; envSecrets: boolean },
): Promise<CreatedAccount | null> {
  const webhookKey = newWebhookKey();
  return withActor(actor, async (tx) => {
    await lockKind(tx, 'pbx');
    const [row] = await tx
      .insert(channelAccounts)
      .values({
        kind: 'pbx' satisfies AccountKind,
        name: input.name,
        webhookKeyHash: webhookKeyHash(webhookKey),
        secretRef: input.envSecrets ? 'ONLINEPBX_API_KEY' : null,
        isPrimary: await noPrimaryYet(tx, 'pbx'),
        config: { provider: input.provider, domain: input.domain, allowedIps: input.allowedIps, originate: input.originate },
      })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) return null;
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'pbx', name: input.name, provider: input.provider } });
    return { accountId: row.accountId, webhookKey };
  });
}

/** Настройки АТС: адреса событий и звонок из обращения (C6). Запись в журнале аудита без адресов. */
export async function savePbxConfigTx(actor: StaffActor, accountId: string, input: { allowedIps: string[]; originate: boolean }): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ accountId: channelAccounts.accountId, config: channelAccounts.config })
      .from(channelAccounts)
      .where(and(eq(channelAccounts.accountId, accountId), eq(channelAccounts.kind, 'pbx')))
      .limit(1)
      .for('update');
    if (!row) return false;
    await tx.update(channelAccounts).set({ config: { ...row.config, allowedIps: input.allowedIps, originate: input.originate } }).where(eq(channelAccounts.accountId, row.accountId));
    await writeAudit(tx, { action: 'channel.account_changed', objectType: 'channel_account', objectId: row.accountId, diff: { allowedIps: input.allowedIps.length, originate: input.originate } });
    return true;
  });
}

/** Основной аккаунт вида (или самый ранний, если основной не выбран). Нет ни одного: null. */
export async function primaryAccount(actor: SystemActor | StaffActor, kind: AccountKind): Promise<ChannelAccount | null> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select(SELECT)
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, kind))
      .orderBy(...PRIMARY_FIRST)
      .limit(1),
  );
  return rows[0] ?? null;
}

/** Все аккаунты вида: основной первым. */
export async function accountsOfKind(actor: SystemActor | StaffActor, kind: AccountKind): Promise<ChannelAccount[]> {
  return withActor(actor, (tx) =>
    tx
      .select(SELECT)
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, kind))
      .orderBy(...PRIMARY_FIRST)
      .limit(100),
  );
}

/** Аккаунт АТС: заданный, иначе основной. */
export async function pbxAccount(actor: SystemActor | StaffActor, accountId?: string): Promise<ChannelAccount | null> {
  if (accountId === undefined) return primaryAccount(actor, 'pbx');
  const rows = await withActor(actor, (tx) =>
    tx
      .select(SELECT)
      .from(channelAccounts)
      .where(and(eq(channelAccounts.accountId, accountId), eq(channelAccounts.kind, 'pbx')))
      .limit(1),
  );
  return rows[0] ?? null;
}

/**
 * Основной аккаунт вида (план EXT1-2, решение 1; решение 0340). Прежний основной снимается в той же транзакции.
 * Запись в журнал аудита. Аккаунта нет или он уже основной: false.
 */
export async function setPrimaryAccountTx(actor: StaffActor, accountId: string): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const [row] = await tx.select({ kind: channelAccounts.kind, isPrimary: channelAccounts.isPrimary }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1).for('update');
    if (!row || row.isPrimary || row.kind === 'test') return false;
    await lockKind(tx, row.kind);
    const previous = await tx
      .update(channelAccounts)
      .set({ isPrimary: false })
      .where(and(eq(channelAccounts.kind, row.kind), eq(channelAccounts.isPrimary, true)))
      .returning({ accountId: channelAccounts.accountId });
    await tx.update(channelAccounts).set({ isPrimary: true }).where(eq(channelAccounts.accountId, accountId));
    await writeAudit(tx, { action: 'channel.primary_set', objectType: 'channel_account', objectId: accountId, diff: { kind: row.kind, previous: previous[0]?.accountId ?? null } });
    return true;
  });
}

/** Аккаунт клиентского бота Telegram, если он подключён (переходный адрес вебхука, команда консоли). */
export async function telegramAccount(actor: SystemActor | StaffActor): Promise<ChannelAccount | null> {
  return primaryAccount(actor, 'telegram_bot');
}

/**
 * Адрес вебхука ведёт на этот аккаунт бота (кнопка "Проверить", решение 0318): ключ из адреса сверяется с хешем ключа
 * аккаунта, сам ключ нигде не хранится и не возвращается.
 */
export async function telegramWebhookMatches(actor: SystemActor | StaffActor, key: string, accountId: string): Promise<boolean> {
  if (!KEY_SHAPE.test(key)) return false;
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId })
      .from(channelAccounts)
      .where(and(eq(channelAccounts.accountId, accountId), eq(channelAccounts.kind, 'telegram_bot'), eq(channelAccounts.webhookKeyHash, webhookKeyHash(key))))
      .limit(1),
  );
  return rows.length > 0;
}

/**
 * Включение и выключение аккаунта (CH-20). Состояние не изменилось или аккаунта нет: false. Включение пишет в настройки
 * аккаунта время enabledOn: от него считается тишина АТС (pbx_silent), а не от последнего события до выключения.
 */
export async function setAccountStatusTx(actor: StaffActor, accountId: string, status: AccountStatus): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const current = (await tx.select({ status: channelAccounts.status }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1).for('update'))[0];
    if (!current || current.status === status) return false;
    await tx
      .update(channelAccounts)
      .set(status === 'active' ? { status, config: sql`${channelAccounts.config} || ${JSON.stringify({ enabledOn: new Date().toISOString() })}::jsonb` } : { status })
      .where(eq(channelAccounts.accountId, accountId));
    await writeAudit(tx, { action: 'channel.account_changed', objectType: 'channel_account', objectId: accountId, diff: { status: { from: current.status, to: status } } });
    return true;
  });
}

/** Проверка канала для столбца "Проверка" (ТЗ 19.14; план MR4, решение 0500): только сохранённые данные, без запросов к сервисам. */
export type AccountCheck = { kind: 'telegram'; privacyOff: boolean; checkedOn: Date | null } | { kind: 'templates'; approved: number } | { kind: 'recording'; on: boolean };

export type AccountRow = {
  accountId: string;
  kind: AccountKind;
  name: string;
  status: AccountStatus;
  isPrimary: boolean;
  lastInboundOn: Date | null;
  /** "За месяц" (ТЗ 19.14): календарный месяц по UTC, как учёт расходов WhatsApp (monthOf). */
  monthCount: number;
  monthUnit: 'messages' | 'calls' | 'chats';
  /** Расходы месяца, только у WhatsApp: сумма оценки строкой numeric(14, 4). */
  costUsd: string | null;
  check: AccountCheck | null;
  /** АТС включена, но звонка из портала нет: состояние "только учёт" (ТЗ 19.14). */
  accountingOnly: boolean;
};

/** Начало календарного месяца по UTC: та же граница, что у учёта расходов (core/usage.ts, monthOf). */
export const monthStartOf = (now: Date): Date => new Date(`${now.toISOString().slice(0, 7)}-01T00:00:00.000Z`);

/**
 * Аккаунты для экрана "Каналы" (ТЗ 19.14; план MR4, решение 0500): состояние, последний приём, число за месяц,
 * расходы и проверка. Сообщения считаются по сырым событиям (хранятся 30 суток: в 31-й день месяца первый день уже
 * очищен), звонки АТС по hdh_calls. Расходы и шаблоны WhatsApp читает администратор (политики таблиц).
 * canOriginate: умеет ли АТС звонить из портала (ключ, реализация, включённый звонок), решает слой api.
 */
export async function listAccounts(actor: StaffActor, system: SystemActor, now: Date, canOriginate: (account: { accountId: string; kind: AccountKind; secretRef: string | null; config: Record<string, unknown> }) => Promise<boolean> = async () => false, recordingOn = false): Promise<AccountRow[]> {
  const month = monthStartOf(now);
  const monthDate = month.toISOString().slice(0, 10);
  const loaded = await withActor(actor, async (tx) => {
    const accounts = await tx
      .select({ accountId: channelAccounts.accountId, kind: channelAccounts.kind, name: channelAccounts.name, status: channelAccounts.status, isPrimary: channelAccounts.isPrimary, lastInboundOn: channelAccounts.lastInboundOn, config: channelAccounts.config, secretRef: channelAccounts.secretRef })
      .from(channelAccounts)
      .orderBy(desc(channelAccounts.createdOn))
      .limit(100);
    if (accounts.length === 0) return null;
    const callCounts = await tx
      .select({ accountId: calls.accountId, n: sql<number>`count(*)::int` })
      .from(calls)
      .where(gte(calls.startedOn, month))
      .groupBy(calls.accountId);
    const costs = await tx
      .select({ accountId: channelUsage.accountId, cost: sql<string>`sum(${channelUsage.estCost})::numeric(14, 4)::text` })
      .from(channelUsage)
      .where(and(eq(channelUsage.month, monthDate), ne(channelUsage.category, TRANSCRIPTION_CATEGORY)))
      .groupBy(channelUsage.accountId);
    const templates = await tx
      .select({ accountId: waTemplates.accountId, n: sql<number>`count(*)::int` })
      .from(waTemplates)
      .where(eq(waTemplates.status, 'APPROVED'))
      .groupBy(waTemplates.accountId);
    return { accounts, callCounts, costs, templates };
  });
  if (!loaded) return [];
  // Сырые события читает только система; счёт без текста событий.
  const counts = await withActor(system, (tx) =>
    tx
      .select({ accountId: channelInbound.accountId, n: sql<number>`count(*)::int` })
      .from(channelInbound)
      .where(and(eq(channelInbound.result, 'message'), gte(channelInbound.receivedOn, month)))
      .groupBy(channelInbound.accountId),
  );
  const messages = new Map(counts.map((c) => [c.accountId, c.n]));
  // Чат сайта пишет мимо сырых событий (HDH1, Б6; решение 0600): за месяц считаются чаты посетителей, последний приём
  // по последней активности их сессий. Сессия без аккаунта принадлежит основному чату сайта (миграция 0321).
  const sites = loaded.accounts.filter((a) => a.kind === 'webchat_site');
  const chatsBy = new Map<string, { n: number; last: Date | null }>();
  if (sites.length > 0) {
    const mainSite = (sites.find((a) => a.isPrimary) ?? sites.at(-1))?.accountId ?? null;
    const sessions = await withActor(system, (tx) =>
      tx
        .select({ accountId: visitorSessions.accountId, n: sql<number>`(count(*) filter (where ${visitorSessions.createdOn} >= ${month}))::int`, last: sql<Date | null>`max(${visitorSessions.lastActiveOn})` })
        .from(visitorSessions)
        .groupBy(visitorSessions.accountId),
    );
    for (const row of sessions) {
      const id = row.accountId ?? mainSite;
      if (!id) continue;
      const last = row.last ? new Date(row.last) : null;
      const prev = chatsBy.get(id);
      chatsBy.set(id, { n: (prev?.n ?? 0) + row.n, last: prev?.last && last ? (prev.last > last ? prev.last : last) : (prev?.last ?? last) });
    }
  }
  const callsBy = new Map(loaded.callCounts.map((c) => [c.accountId, c.n]));
  const costBy = new Map(loaded.costs.map((c) => [c.accountId, c.cost]));
  const approvedBy = new Map(loaded.templates.map((c) => [c.accountId, c.n]));
  const rows: AccountRow[] = [];
  for (const { config, secretRef, ...a } of loaded.accounts) {
    const pbx = a.kind === 'pbx';
    const whatsapp = a.kind === 'whatsapp_number';
    const check: AccountCheck | null =
      a.kind === 'telegram_bot' ? { kind: 'telegram', ...telegramCheckMarkOf(config) } : whatsapp ? { kind: 'templates', approved: approvedBy.get(a.accountId) ?? 0 } : pbx ? { kind: 'recording', on: recordingOn } : null;
    const chats = a.kind === 'webchat_site' ? chatsBy.get(a.accountId) : undefined;
    const lastInboundOn = chats?.last && (!a.lastInboundOn || chats.last > a.lastInboundOn) ? chats.last : a.lastInboundOn;
    rows.push({
      ...a,
      lastInboundOn,
      monthCount: a.kind === 'webchat_site' ? (chats?.n ?? 0) : ((pbx ? callsBy : messages).get(a.accountId) ?? 0),
      monthUnit: pbx ? 'calls' : a.kind === 'webchat_site' ? 'chats' : 'messages',
      costUsd: whatsapp ? (costBy.get(a.accountId) ?? '0.0000') : null,
      check,
      accountingOnly: pbx && a.status === 'active' && !(await canOriginate({ accountId: a.accountId, kind: a.kind, secretRef, config })),
    });
  }
  return rows;
}

/** Переименование канала (HDH1, Б10; решение 0600): журнал с прежним и новым названием. То же название: false. */
export async function renameAccountTx(actor: StaffActor, accountId: string, name: string): Promise<boolean | null> {
  return withActor(actor, async (tx) => {
    const current = (await tx.select({ name: channelAccounts.name }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1).for('update'))[0];
    if (!current) return null;
    if (current.name === name) return false;
    await tx.update(channelAccounts).set({ name }).where(eq(channelAccounts.accountId, accountId));
    await writeAudit(tx, { action: 'channel.account_changed', objectType: 'channel_account', objectId: accountId, diff: { name: { from: current.name, to: name } } });
    return true;
  });
}

export type DeleteAccountResult = 'deleted' | 'not_found' | 'in_use';

/**
 * Удаление канала (HDH1, Б10; решение 0600): только канал, через который ничего не приходило: нет сырых событий,
 * диалогов, звонков и сессий чата сайта. Работавший канал выключается, история остаётся. Следы проверяет система
 * (сырые события и сессии посетителей читает только она), удаляет администратор под своим актором с записью в журнал.
 * Секреты, профиль, адреса сайтов и шаблоны удаляются вместе с аккаунтом (ON DELETE CASCADE). Основным становится
 * самый ранний из оставшихся аккаунтов вида (primaryAccount). reason: откат подключения, у которого не записались
 * секреты (К1).
 */
export async function deleteUnusedAccountTx(actor: StaffActor, system: SystemActor, accountId: string, reason?: 'secrets_failed'): Promise<DeleteAccountResult> {
  const used = await withActor(system, async (tx) => {
    const [account] = await tx.select({ kind: channelAccounts.kind, isPrimary: channelAccounts.isPrimary }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1);
    if (!account) return null;
    // Сессии без аккаунта принадлежат основному чату сайта (миграция 0321).
    const sessionsOf = account.kind === 'webchat_site' && account.isPrimary ? or(eq(visitorSessions.accountId, accountId), isNull(visitorSessions.accountId)) : eq(visitorSessions.accountId, accountId);
    if ((await tx.select({ x: sql`1` }).from(channelInbound).where(eq(channelInbound.accountId, accountId)).limit(1)).length > 0) return true;
    if ((await tx.select({ x: sql`1` }).from(channelThreads).where(eq(channelThreads.accountId, accountId)).limit(1)).length > 0) return true;
    if ((await tx.select({ x: sql`1` }).from(calls).where(eq(calls.accountId, accountId)).limit(1)).length > 0) return true;
    return account.kind === 'webchat_site' && (await tx.select({ x: sql`1` }).from(visitorSessions).where(sessionsOf).limit(1)).length > 0;
  });
  if (used === null) return 'not_found';
  if (used) return 'in_use';
  try {
    return await withActor(actor, async (tx) => {
      const [row] = await tx.delete(channelAccounts).where(eq(channelAccounts.accountId, accountId)).returning({ kind: channelAccounts.kind, name: channelAccounts.name, isPrimary: channelAccounts.isPrimary });
      if (!row) return 'not_found';
      // Удалён основной: флаг переходит к самому раннему из оставшихся того же вида в той же транзакции. Иначе вид
      // оставался без основного, и следующий подключённый аккаунт молча становился основным (проверка HDH1 16.12).
      let primaryTo: string | null = null;
      if (row.isPrimary && row.kind !== 'test') {
        const [next] = await tx.select({ accountId: channelAccounts.accountId }).from(channelAccounts).where(eq(channelAccounts.kind, row.kind)).orderBy(asc(channelAccounts.createdOn), asc(channelAccounts.accountId)).limit(1).for('update');
        if (next) {
          await tx.update(channelAccounts).set({ isPrimary: true }).where(eq(channelAccounts.accountId, next.accountId));
          primaryTo = next.accountId;
        }
      }
      await writeAudit(tx, { action: 'channel.account_deleted', objectType: 'channel_account', objectId: accountId, diff: { kind: row.kind, name: row.name, ...(primaryTo ? { primaryTo } : {}), ...(reason ? { reason } : {}) } });
      return 'deleted';
    });
  } catch (error) {
    // Событие пришло между проверкой и удалением: строка диалога или события держит аккаунт (внешний ключ).
    if ((error as { code?: string; cause?: { code?: string } })?.code === '23503' || (error as { cause?: { code?: string } })?.cause?.code === '23503') return 'in_use';
    throw error;
  }
}
