import 'server-only';
import { createHash } from 'node:crypto';
import { getEnv } from '@/env';
import { createTelegramBot, getTelegramBot, type TelegramBot } from '@/modules/hdn/api';
import type { ChannelAccount } from '../adapter';
import { accountSecret } from './secrets';

// Модуль hdh, слой core: клиент Telegram на аккаунт бота (план EXT1-2, решение 5; решение 0340). Ботов на портале может
// быть несколько. Бот, подключённый до EXT1-2 (secret_ref TELEGRAM_BOT_TOKEN), это основной бот портала из окружения:
// он же шлёт уведомления, вход и привязку (модуль hdn). Остальные боты берут токен и секрет вебхука из секретов
// аккаунта. Приём, ответы, файлы и группы каждого бота идут только через его клиента.

type BotConfig = { token: string; secret: string };
type Factory = (cfg: BotConfig) => TelegramBot;

const shared = globalThis as typeof globalThis & { __hubTelegramBots?: Map<string, { fingerprint: string; bot: TelegramBot }>; __hubTelegramBotFactory?: Factory | null };
const cache = (shared.__hubTelegramBots ??= new Map());

/** Аккаунт работает через бота из окружения (основной бот портала до EXT1-2). */
export const usesEnvBot = (account: Pick<ChannelAccount, 'secretRef'>) => account.secretRef === 'TELEGRAM_BOT_TOKEN';

/** Клиент бота по токену и секрету: настоящий или заглушка тестов. */
export function telegramBotOf(cfg: BotConfig): TelegramBot {
  const factory = shared.__hubTelegramBotFactory;
  return factory ? factory(cfg) : createTelegramBot({ token: cfg.token, secret: cfg.secret, apiUrl: getEnv().TELEGRAM_API_URL });
}

/** Выключенный клиент: без токена сетевых запросов нет. */
const off = (): TelegramBot => createTelegramBot({ apiUrl: getEnv().TELEGRAM_API_URL });

/** Клиент бота аккаунта. Токена или секрета нет: выключенный клиент (enabled false), запросов в сеть нет. */
export async function telegramBotFor(account: Pick<ChannelAccount, 'accountId' | 'kind' | 'secretRef'>): Promise<TelegramBot> {
  if (usesEnvBot(account)) return getTelegramBot();
  const [token, secret] = await Promise.all([accountSecret(account, 'token'), accountSecret(account, 'webhook_secret')]);
  if (!token || !secret) return off();
  const fingerprint = createHash('sha256').update(`${token}\n${secret}`).digest('hex');
  const known = cache.get(account.accountId);
  if (known && known.fingerprint === fingerprint && !shared.__hubTelegramBotFactory) return known.bot;
  const bot = telegramBotOf({ token, secret });
  cache.set(account.accountId, { fingerprint, bot });
  return bot;
}

/** Подменяет клиентов ботов с токеном из базы в тестах. null: настоящие клиенты. */
export function setTelegramBotFactoryForTests(factory: Factory | null): void {
  shared.__hubTelegramBotFactory = factory;
  cache.clear();
}
