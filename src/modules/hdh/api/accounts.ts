import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { getTelegramBot, TelegramError } from '@/modules/hdn/api';
import { testChannelEnabled } from '../adapters/test';
import {
  type AccountRow,
  createSiteChatAccountTx,
  createTestAccountTx,
  createWhatsAppAccountTx,
  listAccounts,
  newWebhookKey,
  refuseTelegramConnectTx,
  saveTelegramAccountTx,
  setAccountStatusTx,
  telegramAccount,
  telegramWebhookMatches,
} from '../core/accounts';
import { telegramCommandMenus } from '../notice-text';
import { HdhError } from '../error';
import { ACCOUNT_STATUSES } from '../pref';

// Модуль hdh, слой api: экран "Настройки > Каналы" (ТЗ 19.14; CH-20; план C0, решение 17). Видит и меняет только
// администратор портала; изменение со свежим входом, как настройки почты (ТЗ 14.3, решение 0014). Политики базы
// проверяют роль ещё раз.

export type { AccountRow };
export { isHdhError } from '../error';

const SYSTEM: SystemActor = { type: 'system', job: 'channel.settings' };

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
}

function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

export async function channelAccounts(ctx: StaffContext): Promise<{ accounts: AccountRow[]; testChannel: boolean; telegram: { enabled: boolean; connected: boolean }; siteChat: { connected: boolean } }> {
  requireAdmin(ctx);
  const accounts = await listAccounts(ctx.actor, SYSTEM, new Date());
  return {
    accounts,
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
  save: (input: { username: string; webhookKey: string }) => Promise<{ accountId: string } | null>,
  refuse: (input: { username: string; reason: 'privacy_off' }) => Promise<void>,
): Promise<{ accountId: string } | null> {
  const bot = getTelegramBot();
  if (!bot.enabled) throw new HdhError('telegram_off');
  const webhookKey = newWebhookKey();
  try {
    // Свежий ответ: администратор мог только что включить режим у BotFather.
    const { username, canReadAllGroupMessages } = await bot.getMe({ fresh: true });
    if (canReadAllGroupMessages === true) {
      await refuse({ username, reason: 'privacy_off' });
      throw new HdhError('telegram_privacy_off');
    }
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

/** Кнопка "Подключить Telegram" на экране "Каналы": новый аккаунт бота или новый ключ подключённого. */
export async function connectTelegram(ctx: StaffContext): Promise<{ accountId: string }> {
  requireFreshAdmin(ctx);
  const saved = await pointTelegram(
    (input) => saveTelegramAccountTx(ctx.actor, input),
    (input) => refuseTelegramConnectTx(ctx.actor, input),
  );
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
export async function checkTelegram(ctx: StaffContext): Promise<TelegramCheck> {
  requireAdmin(ctx);
  const bot = getTelegramBot();
  if (!bot.enabled) throw new HdhError('telegram_off');
  if (!(await telegramAccount(ctx.actor))) throw new HdhError('not_found');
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
    else webhook = info.url.startsWith(prefix) && (await telegramWebhookMatches(ctx.actor, info.url.slice(prefix.length))) ? 'match' : 'other';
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

/** Кнопка "Подключить чат на сайте" (веха C4, CH-20; план C4, решение 10): аккаунт один на портал, сразу включён. */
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
  const data = parse(
    z
      .object({
        name: z.string().trim().min(1).max(100),
        phoneNumberId: z.string().trim().regex(/^[0-9]{5,40}$/),
        wabaId: z.string().trim().regex(/^[0-9]{5,40}$/),
        // Номер для ссылки wa.me при привязке из профиля: только цифры с кодом страны.
        displayPhone: z.string().transform((v) => v.replace(/[^0-9]/g, '')).pipe(z.string().regex(/^[0-9]{8,15}$/)),
      })
      .strict(),
    input,
  );
  const created = await createWhatsAppAccountTx(ctx.actor, data);
  if (!created) throw new HdhError('invalid_input');
  return { accountId: created.accountId, webhookPath: `/api/webhooks/channels/${created.webhookKey}` };
}

export async function setChannelStatus(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid(), status: z.enum(ACCOUNT_STATUSES) }).strict(), input);
  return setAccountStatusTx(ctx.actor, data.accountId, data.status);
}
