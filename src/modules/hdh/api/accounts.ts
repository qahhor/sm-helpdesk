import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { type StaffContext } from '@/modules/hdc/api';
import { getTelegramBot, type TelegramBot, TelegramError } from '@/modules/hdn/api';
import { randomBytes } from 'node:crypto';
import { testChannelEnabled } from '../adapters/test';
import {
  accountById,
  type AccountRow,
  createSiteChatAccountTx,
  createTelegramAccountTx,
  createTestAccountTx,
  createWhatsAppAccountTx,
  deleteUnusedAccountTx,
  listAccounts,
  monthStartOf,
  newWebhookKey,
  refuseTelegramConnectTx,
  renameAccountTx,
  saveTelegramAccountTx,
  setAccountStatusTx,
  setPrimaryAccountTx,
  telegramAccount,
  telegramUsernameTaken,
  telegramWebhookMatches,
} from '../core/accounts';
import { groupSummaryTx, type GroupSummary } from '../core/groups';
import { pbxApiFor } from '../core/pbx-client';
import { recordingConfig } from '../core/recordings';
import { secretsOrRollback } from '../core/secrets';
import { telegramBotFor, telegramBotOf } from '../core/telegram-bots';
import { telegramCommandMenus } from '../notice-text';
import { parse, requireAdmin, requireFreshAdmin } from './guards';
import { HdhError } from '../error';
import { ACCOUNT_STATUSES } from '../pref';

// Модуль hdh, слой api: экран "Настройки > Каналы" (ТЗ 19.14; CH-20; план C0, решение 17). Видит и меняет только
// администратор портала; изменение со свежим входом, как настройки почты (ТЗ 14.3, решение 0014). Политики базы
// проверяют роль ещё раз.

export type { AccountCheck, AccountRow } from '../core/accounts';
export type { GroupSummary };
export { isHdhError } from '../error';

const SYSTEM: SystemActor = { type: 'system', job: 'channel.settings' };

export type ChannelAccountsView = {
  accounts: AccountRow[];
  /** Сводная строка групп Telegram (ТЗ 19.14; план MR4, решение 0500). */
  groups: GroupSummary;
  testChannel: boolean;
  telegram: { enabled: boolean; connected: boolean };
  siteChat: { connected: boolean };
};

export async function channelAccounts(ctx: StaffContext): Promise<ChannelAccountsView> {
  requireAdmin(ctx);
  const now = new Date();
  // Звонок из портала: ключ АТС задан, реализация умеет звонить, звонок включён на экране телефонии (как у кнопки
  // "Позвонить", api/calls.ts). Иначе включённая АТС "только учёт" (ТЗ 19.14).
  const canOriginate = async (account: { accountId: string; kind: AccountRow['kind']; secretRef: string | null; config: Record<string, unknown> }) => {
    if (account.config.originate !== true) return false;
    const api = await pbxApiFor(account);
    return api.enabled && api.canOriginate;
  };
  const accounts = await listAccounts(ctx.actor, { ...SYSTEM, wide: 'cross' }, now, canOriginate, (await recordingConfig()).recording);
  return {
    accounts,
    groups: await groupSummaryTx(ctx.actor, monthStartOf(now)),
    testChannel: testChannelEnabled(),
    telegram: { enabled: getTelegramBot().enabled, connected: accounts.some((a) => a.kind === 'telegram_bot') },
    siteChat: { connected: accounts.some((a) => a.kind === 'webchat_site') },
  };
}

/**
 * Вебхук бота на новый ключ и меню команд на трёх языках (план C1, решение 1). Вебхук ставится до записи ключа: если
 * Telegram не ответил, прежний ключ продолжает работать. Между ответом Telegram и записью ключа событие получает 404,
 * и Telegram повторит его доставку. Бот с выключенным режимом приватности в группах не подключается (веха CA, CH-55):
 * отказ в журнале аудита, вебхук не ставится.
 */
async function pointTelegram(
  bot: TelegramBot,
  save: (input: { username: string; webhookKey: string }) => Promise<{ accountId: string } | null>,
  refuse: (input: { username: string; reason: 'privacy_off' }) => Promise<void>,
  accept: (username: string) => Promise<void> = async () => {},
): Promise<{ accountId: string } | null> {
  if (!bot.enabled) throw new HdhError('telegram_off');
  const webhookKey = newWebhookKey();
  try {
    // Свежий ответ: администратор мог только что включить режим у BotFather.
    const { username, canReadAllGroupMessages } = await bot.getMe({ fresh: true });
    if (canReadAllGroupMessages === true) {
      await refuse({ username, reason: 'privacy_off' });
      throw new HdhError('telegram_privacy_off');
    }
    // До смены вебхука: отказ (например, бот уже подключён) не должен увести вебхук работающего бота на новый ключ.
    await accept(username);
    const url = `${getEnv().HUB_URL}/api/webhooks/channels/${webhookKey}`;
    // Портал на этой машине (http) и настоящий Telegram: вебхук не поставить, бот подключается без него, обновления
    // забирает hub telegram:poll (только вне production; решение 0264). На сервере адрес https, вебхук ставится всегда.
    if (bot.acceptsWebhook(url)) await bot.setWebhook(url);
    const saved = await save({ username, webhookKey });
    if (!saved) return null;
    // Меню команд не обязательно для приёма: его сбой не отменяет подключение, повтор кнопкой поставит его снова.
    for (const menu of telegramCommandMenus()) await bot.setMyCommands(menu.commands, menu.languageCode ?? undefined, menu.scope).catch(() => {});
    return saved;
  } catch (error) {
    if (error instanceof TelegramError) throw new HdhError('telegram_unavailable');
    throw error;
  }
}

const connectTelegramInput = z
  .object({
    // Переподключить этого бота (новый ключ вебхука).
    accountId: z.uuid().optional(),
    // Новый бот с токеном от BotFather (решение 0340): токен сохраняется зашифрованным и на экран не возвращается.
    token: z
      .string()
      .trim()
      .regex(/^[0-9]{5,20}:[A-Za-z0-9_-]{30,100}$/)
      .optional(),
  })
  .strict()
  .refine((v) => !(v.accountId && v.token));

/**
 * Кнопка "Подключить Telegram" на экране "Каналы". Без данных: бот из окружения (основной бот портала до EXT1-2),
 * новый аккаунт или новый ключ подключённого. accountId: новый ключ этого бота. token: ещё один бот (решение 0340),
 * свой секрет вебхука, токен и секрет в секретах аккаунта.
 */
export async function connectTelegram(ctx: StaffContext, input: unknown = {}): Promise<{ accountId: string }> {
  requireFreshAdmin(ctx);
  const data = parse(connectTelegramInput, input);
  const refuse = (extra: { accountId?: string }) => (i: { username: string; reason: 'privacy_off' }) => refuseTelegramConnectTx(ctx.actor, { ...i, ...extra });
  let saved: { accountId: string } | null;
  if (data.token) {
    const token = data.token;
    const secret = randomBytes(32).toString('base64url');
    saved = await pointTelegram(
      telegramBotOf({ token, secret }),
      async (i) => {
        const created = await createTelegramAccountTx(ctx.actor, i);
        if (!created) throw new HdhError('telegram_duplicate');
        await secretsOrRollback(ctx.actor, created.accountId, { token, webhook_secret: secret });
        return created;
      },
      refuse({}),
      async (username) => {
        if (await telegramUsernameTaken(ctx.actor, username)) throw new HdhError('telegram_duplicate');
      },
    );
  } else if (data.accountId) {
    const account = await accountById({ ...SYSTEM, wide: 'portal' }, data.accountId);
    if (!account || account.kind !== 'telegram_bot') throw new HdhError('not_found');
    const accountId = account.accountId;
    saved = await pointTelegram(await telegramBotFor(account), (i) => saveTelegramAccountTx(ctx.actor, { ...i, accountId }), refuse({ accountId }));
  } else {
    saved = await pointTelegram(getTelegramBot(), (i) => saveTelegramAccountTx(ctx.actor, i), refuse({}));
  }
  if (!saved) throw new HdhError('not_found');
  return saved;
}

/**
 * Итог кнопки "Проверить" (решение 0318). bot.ok false: Telegram не ответил на getMe. webhook: match вебхук стоит на
 * адресе подключённого аккаунта; other на другом адресе; none вебхука нет (на машине без https обновления забирает
 * hub telegram:poll, это не ошибка); unknown Telegram не ответил на getWebhookInfo.
 */
export type TelegramCheck = {
  bot: { ok: true; username: string; privacyOff: boolean } | { ok: false };
  webhook: 'match' | 'other' | 'none' | 'unknown';
  pendingUpdateCount: number | null;
  lastErrorDate: Date | null;
};

/**
 * Проверка бота Telegram (аудит 06.12.2026, Н7, решение 0318): свежий getMe и getWebhookInfo. Только чтение: ничего
 * не меняет и не пишет в журнал, поэтому свежий вход не нужен. Только администратор, бот должен быть подключён.
 */
export async function checkTelegram(ctx: StaffContext, input: unknown = {}): Promise<TelegramCheck> {
  requireAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid().optional() }).strict(), input);
  // Без accountId: основной бот (решение 0340).
  const account = data.accountId ? await accountById({ ...SYSTEM, wide: 'portal' }, data.accountId) : await telegramAccount(ctx.actor);
  if (!account || account.kind !== 'telegram_bot') throw new HdhError('not_found');
  const bot = await telegramBotFor(account);
  if (!bot.enabled) throw new HdhError('telegram_off');
  const [me, info] = await Promise.all([
    bot.getMe({ fresh: true }).catch((error: unknown) => {
      if (error instanceof TelegramError) return null;
      throw error;
    }),
    bot.getWebhookInfo().catch((error: unknown) => {
      if (error instanceof TelegramError) return null;
      throw error;
    }),
  ]);
  let webhook: TelegramCheck['webhook'] = 'unknown';
  if (info) {
    const prefix = `${getEnv().HUB_URL}/api/webhooks/channels/`;
    if (!info.url) webhook = 'none';
    else webhook = info.url.startsWith(prefix) && (await telegramWebhookMatches(ctx.actor, info.url.slice(prefix.length), account.accountId)) ? 'match' : 'other';
  }
  return {
    bot: me ? { ok: true, username: me.username, privacyOff: me.canReadAllGroupMessages === true } : { ok: false },
    webhook,
    pendingUpdateCount: info ? info.pendingUpdateCount : null,
    lastErrorDate: info ? info.lastErrorDate : null,
  };
}

/** Новый аккаунт заглушки канала. Адрес вебхука показывается один раз. */
export async function createTestChannel(ctx: StaffContext, input: unknown): Promise<{ accountId: string; webhookPath: string }> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ name: z.string().trim().min(1).max(100) }).strict(), input);
  const created = await createTestAccountTx(ctx.actor, data.name);
  if (!created) throw new HdhError('test_channel_off');
  return { accountId: created.accountId, webhookPath: `/api/webhooks/channels/${created.webhookKey}` };
}

/** Кнопка "Подключить чат на сайте" (веха C4, CH-20; план C4, решение 10): первый становится основным, сразу включён (несколько сайтов: решение 0340). */
export async function connectSiteChat(ctx: StaffContext, input: unknown): Promise<{ accountId: string }> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ name: z.string().trim().min(1).max(100) }).strict(), input);
  const created = await createSiteChatAccountTx(ctx.actor, data.name);
  if (!created) throw new HdhError('invalid_input');
  return created;
}

/**
 * "Подключить WhatsApp" (веха C5, решение 0270): название, идентификатор номера и бизнес-аккаунта из кабинета Meta.
 * Адрес вебхука показывается один раз; его и проверочный код администратор вводит в кабинете Meta.
 */
export async function connectWhatsApp(ctx: StaffContext, input: unknown): Promise<{ accountId: string; webhookPath: string }> {
  requireFreshAdmin(ctx);
  const secret = z.string().trim().min(8).max(500);
  const data = parse(
    z
      .object({
        name: z.string().trim().min(1).max(100),
        phoneNumberId: z.string().trim().regex(/^[0-9]{5,40}$/),
        wabaId: z.string().trim().regex(/^[0-9]{5,40}$/),
        // Номер для ссылки wa.me при привязке из профиля: только цифры с кодом страны.
        displayPhone: z.string().transform((v) => v.replace(/[^0-9]/g, '')).pipe(z.string().regex(/^[0-9]{8,15}$/)),
        // Секреты этого номера (решение 0340): все три вместе или ни одного (тогда из окружения, как до EXT1-2).
        accessToken: secret.optional(),
        appSecret: secret.optional(),
        verifyToken: secret.optional(),
      })
      .strict()
      .refine((v) => [v.accessToken, v.appSecret, v.verifyToken].filter((x) => x === undefined).length % 3 === 0),
    input,
  );
  const { accessToken, appSecret, verifyToken, ...fields } = data;
  const created = await createWhatsAppAccountTx(ctx.actor, { ...fields, envSecrets: accessToken === undefined });
  if (!created) throw new HdhError('invalid_input');
  if (accessToken !== undefined && appSecret !== undefined && verifyToken !== undefined)
    await secretsOrRollback(ctx.actor, created.accountId, { token: accessToken, app_secret: appSecret, verify_token: verifyToken });
  return { accountId: created.accountId, webhookPath: `/api/webhooks/channels/${created.webhookKey}` };
}

/** "Сделать основным" (решение 0340): основной бот шлёт уведомления и вход, основная АТС звонит из обращения. */
export async function setPrimaryChannel(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid() }).strict(), input);
  return setPrimaryAccountTx(ctx.actor, data.accountId);
}

export async function setChannelStatus(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid(), status: z.enum(ACCOUNT_STATUSES) }).strict(), input);
  return setAccountStatusTx(ctx.actor, data.accountId, data.status);
}

/** Переименование канала (HDH1, Б10): название видят сотрудники в списке и в карточке обращения. */
export async function renameChannel(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid(), name: z.string().trim().min(1).max(100) }).strict(), input);
  const renamed = await renameAccountTx(ctx.actor, data.accountId, data.name);
  if (renamed === null) throw new HdhError('not_found');
  return renamed;
}

/** Удаление канала (HDH1, Б10; ответ владельца 15.12.2026): только канал, через который ничего не приходило. */
export async function deleteChannel(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid() }).strict(), input);
  const result = await deleteUnusedAccountTx(ctx.actor, { ...SYSTEM, wide: 'cross' }, data.accountId);
  if (result === 'not_found') throw new HdhError('not_found');
  if (result === 'in_use') throw new HdhError('channel_in_use');
  return true;
}
