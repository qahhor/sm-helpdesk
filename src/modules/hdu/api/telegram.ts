import 'server-only';
import { logEvent } from '@/lib/log';
import { redeemAllowed } from './redeem-limit';
import { getEnv } from '@/env';
import { isLocale, type Locale } from '@/i18n/locales';
import { resolveLocale } from '@/i18n/resolve-locale';
import { RATE_RULES } from '@/modules/hdc/pref';
import { clientIp, consumeRateLimit, csatCallback, rateKey, tezFeedback } from '@/modules/hdc/api';
import {
  botText,
  getTelegramBot,
  queueMail,
  type SendOptions,
  TelegramError,
  type TelegramUpdate,
  type TelegramUser,
  telegramLinkedMail,
} from '@/modules/hdn/api';
import { notifyTelegramLinked } from '@/modules/hdn/api/notifications';
import { findStaff } from '../core/staff';
import { createTrustedSession } from './trusted';
import {
  consumeLinkCode,
  consumeLoginCode,
  createLinkCode,
  createLoginCode,
  findOwnIdentity,
  ownLinkVerified,
  clearTelegramBlock,
  findTelegramIdentity,
  setUserLocale,
  unlinkByExternalId,
  unlinkOwn,
} from '../core/telegram';
import { tokenInput } from '../input';
import { LOGIN_BOT_LINK_TTL_SEC } from '../pref';
import { hashToken } from '../tokens';
import { type ClientContext, resolveClient } from './orgs';
import { readSession, type RequestInfo } from './request';

// Привязка Telegram и команды бота (FR-ID-14, FR-NT-16, угроза T30, решение 0018).
// Привязывают только клиенты: функции принимают ClientContext, сотрудники Telegram не привязывают.

/** Ссылка на бота с одноразовым кодом привязки: t.me/<бот>?start=<код>. 5 ссылок в час на пользователя. */
export async function startTelegramLink(
  ctx: ClientContext,
): Promise<{ url: string } | { error: 'disabled' | 'rate_limited' | 'unavailable' }> {
  const bot = getTelegramBot();
  if (!bot.enabled) return { error: 'disabled' };
  // Имя бота первым: Telegram не отвечает, и попытка не тратится, код не создаётся (итоговая проверка M1).
  let username: string;
  try {
    ({ username } = await bot.getMe());
  } catch (error) {
    if (error instanceof TelegramError) return { error: 'unavailable' };
    throw error;
  }
  const limit = await consumeRateLimit(rateKey('telegram-link:user', ctx.user.id), RATE_RULES.telegramLinkPerUser);
  if (!limit.allowed) return { error: 'rate_limited' };
  const code = await createLinkCode(ctx.actor);
  return { url: `https://t.me/${username}?start=${code}` };
}

/**
 * Переход в бот с номером обращения (CR-12, решение 0526): /start t<номер>, если аккаунт привязан кодом; иначе код
 * привязки и номер одним параметром (тот же предел 5 ссылок в час). Обращение связывает с диалогом модуль каналов.
 */
export async function startTelegramContinue(ctx: ClientContext, number: number): Promise<{ url: string } | { error: 'disabled' | 'rate_limited' | 'unavailable' }> {
  if (await ownLinkVerified(ctx.actor, 'telegram')) {
    const bot = getTelegramBot();
    if (!bot.enabled) return { error: 'disabled' };
    try {
      const { username } = await bot.getMe();
      return { url: `https://t.me/${username}?start=t${number}` };
    } catch (error) {
      if (error instanceof TelegramError) return { error: 'unavailable' };
      throw error;
    }
  }
  const link = await startTelegramLink(ctx);
  return 'url' in link ? { url: `${link.url}t${number}` } : link;
}

/** Привязан ли WhatsApp клиента кодом: тогда переход "Продолжить в WhatsApp" идёт без кода (CR-12). */
export async function whatsappLinked(ctx: ClientContext): Promise<boolean> {
  return ownLinkVerified(ctx.actor, 'whatsapp');
}

/** То же по кукам запроса: для обработчика кнопки "Привязать Telegram". Только клиент с организацией. */
export async function startTelegramLinkOfRequest(
  request: Pick<RequestInfo, 'headers'>,
): Promise<{ url: string } | { error: 'disabled' | 'rate_limited' | 'unavailable' | 'no_session' }> {
  const client = await resolveClient(await readSession(request));
  if ('denied' in client) return { error: 'no_session' };
  return startTelegramLink(client);
}

/** Включён ли бот: без него раздел "Каналы связи" и кнопка в шаге первого входа не показываются. */
export function telegramEnabled(): boolean {
  return getTelegramBot().enabled;
}

/** Своя привязка: как показать аккаунт, с какого времени он привязан и не заблокировал ли человек бота (решение 5 вехи M4b). */
export async function getTelegramLink(ctx: ClientContext): Promise<{ displayName: string; linkedOn: Date; blocked: boolean } | null> {
  const found = await findOwnIdentity(ctx.actor);
  return found ? { displayName: found.displayName ?? 'Telegram', linkedOn: found.verifiedOn, blocked: found.blocked } : null;
}

/** Отвязка кнопкой в портале. Бот подтверждает отвязку в диалоге: человек видит, что аккаунт отвязан. */
export async function unlinkTelegram(ctx: ClientContext): Promise<void> {
  const externalId = await unlinkOwn(ctx.actor);
  const bot = getTelegramBot();
  if (!externalId || !bot.enabled) return;
  const locale = ctx.user.locale ?? 'ru';
  await bot.sendMessage(externalId, botText(locale, 'unlinked')).catch(() => {
    // Сообщение в бот не дошло: отвязка уже сделана, портал об этом сказал.
  });
}

/** Язык писем и сообщений бота в учётной записи: выбор в портале или команда бота. */
export async function rememberLocale(userId: string, locale: Locale): Promise<void> {
  await setUserLocale(userId, locale);
}

// Обрезка по знакам, а не по половинкам суррогатной пары.
const displayNameOf = (user: TelegramUser) =>
  Array.from(user.username ? `@${user.username}` : [user.first_name, user.last_name].filter(Boolean).join(' '))
    .slice(0, 100)
    .join('');

const portalButton = (locale: Locale): SendOptions => ({
  linkButton: { text: botText(locale, 'buttonPortal'), url: `${getEnv().HUB_URL}/${locale}` },
});

/**
 * Событие бота. Принимается только личный диалог с человеком: группы и другие боты без ответа.
 * Команды: /start <код> (привязка), /unlink, /lang и кнопки под сообщениями. На всё остальное короткий
 * ответ со ссылкой на портал (FR-NT-16). Ответ на языке учётной записи, для непривязанного собеседника
 * на языке из Telegram, иначе по-русски.
 */
export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  const message = update.message;
  const callback = update.callback_query;
  const from = message?.from ?? callback?.from;
  const chatType = message?.chat.type ?? callback?.message?.chat.type ?? 'private';
  if (!from || from.is_bot || chatType !== 'private') return;

  const bot = getTelegramBot();
  const externalId = String(from.id);
  const chatId = String(message?.chat.id ?? callback?.message?.chat.id ?? from.id);
  const identity = await findTelegramIdentity(externalId);
  // Сообщение от аккаунта приходит, только если человек снова открыл бота: отметка блокировки снимается, вход из бота
  // и уведомления снова работают (итоговая проверка M4b, I3; решение 0036, пункт 5).
  if (identity?.blocked) await clearTelegramBlock(externalId);
  const locale: Locale = identity?.locale ?? resolveLocale({ acceptLanguage: from.language_code ?? null });
  // Сбой ответа не превращается в ошибку вебхука: изменения уже сохранены, а повтор события от Telegram
  // дал бы неверный ответ ("код недействителен" после привязки) и вторую ссылку входа. Человек повторит команду.
  const reply = async (text: string, opts?: SendOptions) => {
    try {
      await bot.sendMessage(chatId, text, opts);
    } catch (error) {
      logEvent('error', 'identity.telegram_reply_failed', { error });
    }
  };
  const fallback = () => reply(botText(locale, 'fallback'), portalButton(locale));

  async function unlink() {
    // Привязка по номеру (веха C1) тоже снимается командой: findTelegramIdentity её не находит.
    if (!(await unlinkByExternalId(externalId))) return reply(botText(locale, 'notLinked'), portalButton(locale));
    return reply(botText(locale, 'unlinked'));
  }

  async function chooseLanguage() {
    if (!identity) return reply(botText(locale, 'notLinked'), portalButton(locale));
    const choices = (['ru', 'uz', 'en'] as const).map((code) => ({ text: botText(code, 'languageName'), data: `lang:${code}` }));
    return reply(botText(locale, 'chooseLanguage'), { choices });
  }

  async function setLanguage(code: string) {
    if (!isLocale(code)) return fallback();
    if (!identity) return reply(botText(locale, 'notLinked'), portalButton(locale));
    await setUserLocale(identity.userId, code);
    return reply(botText(code, 'languageSet'));
  }

  async function link(code: string) {
    const parsed = tokenInput.safeParse(code);
    const result = parsed.success ? await consumeLinkCode(hashToken(parsed.data), { externalId, displayName: displayNameOf(from as TelegramUser) }) : 'invalid';
    if (result === 'invalid') return reply(botText(locale, 'codeInvalid'), portalButton(locale));
    if (result === 'taken') return reply(botText(locale, 'alreadyLinked'));
    const replyLocale = result.locale ?? locale;
    // Сотрудник привязывает Telegram для пересылки сообщений клиентов (веха C1, CH-29): свой ответ без организации и
    // входа в кабинет клиента, письмо ведёт в учётную запись сотрудника (проверка C1).
    const staff = await findStaff(result.userId);
    // Письмо о новой привязке на подтверждённый адрес и уведомление в портале (угроза T30, FR-NT-13): привязал
    // не человек, он отвяжет аккаунт. Оба ставятся до ответа бота: сбой ответа их не отменит. Письмо первым; сбой
    // уведомления не отменяет ни письмо, ни ответ бота и не становится ошибкой вебхука: повтор события ответил бы
    // "код недействителен" уже привязанному человеку (итоговая проверка M4b, I2).
    if (result.email)
      queueMail({
        to: result.email,
        kind: 'telegram-linked',
        ...telegramLinkedMail(replyLocale, { account: displayNameOf(from as TelegramUser), url: `${getEnv().HUB_URL}/${replyLocale}/${staff ? 'agent/account' : 'settings'}` }),
      });
    try {
      await notifyTelegramLinked(result.userId);
    } catch (error) {
      logEvent('error', 'identity.telegram_link_notice_failed', { error });
    }
    if (staff)
      return reply(botText(replyLocale, 'linkedStaff', { name: result.userName }), {
        choices: [
          { text: botText(replyLocale, 'buttonLanguage'), data: 'lang' },
          { text: botText(replyLocale, 'buttonUnlink'), data: 'unlink' },
        ],
      });
    await reply(botText(replyLocale, 'linked', { name: result.userName, org: result.orgName ?? '' }), {
      choices: [
        { text: botText(replyLocale, 'buttonSignIn'), data: 'login' },
        { text: botText(replyLocale, 'buttonLanguage'), data: 'lang' },
        { text: botText(replyLocale, 'buttonUnlink'), data: 'unlink' },
      ],
    });
  }

  async function signInLink() {
    if (!identity) return reply(botText(locale, 'notLinked'), portalButton(locale));
    const limit = await consumeRateLimit(rateKey('telegram-login:account', externalId), RATE_RULES.loginLinkPerTelegram);
    if (!limit.allowed) return reply(botText(locale, 'loginTooOften', { minutes: String(Math.max(1, Math.ceil(limit.retryAfterSec / 60))) }));
    const created = await createLoginCode(externalId);
    if (!created) return reply(botText(locale, 'loginNoAccess'), portalButton(locale));
    const url = new URL(`/${locale}/login/tg`, getEnv().HUB_URL);
    url.searchParams.set('token', created.token);
    return reply(botText(locale, 'loginLink', { minutes: String(LOGIN_BOT_LINK_TTL_SEC / 60) }), {
      linkButton: { text: botText(locale, 'buttonSignIn'), url: url.toString() },
    });
  }

  if (callback) {
    // Снять ожидание на кнопке. Если не получилось, ответ ниже всё равно уйдёт.
    await bot.answerCallback(callback.id).catch(() => {});
    const data = callback.data ?? '';
    if (data === 'login') return signInLink();
    if (data === 'unlink') return unlink();
    if (data === 'lang') return chooseLanguage();
    if (data.startsWith('lang:')) return setLanguage(data.slice('lang:'.length));
    // Кнопки под ответом Теза (план M5b, задача 6): та же функция модуля обращений, что кнопки портала.
    if (data.startsWith('tz:')) {
      if (!identity) return reply(botText(locale, 'notLinked'), portalButton(locale));
      const result = await tezFeedback(identity.userId, data);
      if (result.ok) return reply(botText(locale, result.choice === 'helped' ? 'tez.helped' : 'tez.needStaff'));
      return reply(botText(locale, result.code === 'already_done' ? 'tez.already' : 'tez.invalid'), portalButton(locale));
    }
    // Кнопки оценки под сообщением о закрытии (план SQ1, решение 0422): та же операция модуля обращений, что у кабинета.
    if (data.startsWith('cs:')) {
      if (!identity) return reply(botText(locale, 'notLinked'), portalButton(locale));
      const result = await csatCallback(identity.userId, data);
      if (result.ok) return reply(botText(locale, 'csat.thanks', { score: String(result.score) }));
      if (result.code === 'need_reason')
        return reply(botText(locale, 'csat.reasonPrompt'), { choices: result.choices.map((choice) => ({ text: botText(locale, `csat.reasons.${choice.reason}`), data: choice.data })) });
      return reply(botText(locale, result.code === 'already_rated' ? 'csat.already' : 'csat.invalid'), portalButton(locale));
    }
    return fallback();
  }

  const [rawCommand = '', argument] = (message?.text ?? '').trim().split(/\s+/, 2);
  // Команда в группе приходит как /start@имя_бота: имя бота отбрасывается.
  const command = rawCommand.split('@')[0];
  if (command === '/start' && argument) return link(argument);
  if (command === '/login') return signInLink();
  if (command === '/unlink') return unlink();
  if (command === '/lang') return chooseLanguage();
  return fallback();
}

// --- Запасной вход из бота (задача 17, FR-ID-14, угроза T30) ---

/**
 * Нажатие "Войти" на странице ссылки из бота. Сама ссылка ничего не меняет: Telegram открывает ссылки
 * для предпросмотра. Недействительная, просроченная, использованная ссылка и снятый доступ дают один ответ.
 */
export async function completeTelegramLogin(
  input: unknown,
  request: RequestInfo,
): Promise<{ ok: true; next: string } | { ok: false; code: 'link_invalid' | 'rate_limited' }> {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const locale: Locale = typeof raw.locale === 'string' && isLocale(raw.locale) ? raw.locale : 'ru';
  if (!(await redeemAllowed(clientIp(request.headers))).ok) return { ok: false, code: 'rate_limited' };
  const token = tokenInput.safeParse(raw.token);
  if (!token.success) return { ok: false, code: 'link_invalid' };
  const userId = await consumeLoginCode(hashToken(token.data), clientIp(request.headers));
  if (!userId) return { ok: false, code: 'link_invalid' };
  await createTrustedSession(userId, 'telegram', request);
  return { ok: true, next: `/${locale}` };
}

/** Сколько страница входа ждёт имя бота. Имя запоминается после первого ответа Telegram. */
const BOT_LINK_WAIT_MS = 1500;
/** После неответа Telegram страница входа минуту не ждёт имя бота (итоговая проверка M1). */
const BOT_LINK_RETRY_MS = 60_000;

type BotLinkState = { failedAt?: number; pending?: Promise<string | null> };
const botLinkShared = globalThis as typeof globalThis & { __hubBotLink?: BotLinkState };

/** Сбрасывает память о неответе Telegram: для тестов. */
export function resetBotLinkForTests(): void {
  botLinkShared.__hubBotLink = undefined;
}

/**
 * Адрес бота для страницы входа. Пусто, если бот выключен или Telegram не ответил вовремя. Не ответил:
 * минуту страница не ждёт снова, а запрос к Telegram один на все показы (итоговая проверка M1).
 */
export async function getBotLink(waitMs: number = BOT_LINK_WAIT_MS): Promise<string | null> {
  const bot = getTelegramBot();
  if (!bot.enabled) return null;
  const state = (botLinkShared.__hubBotLink ??= {});
  if (state.failedAt !== undefined && Date.now() - state.failedAt < BOT_LINK_RETRY_MS) return null;
  state.pending ??= bot
    .getMe()
    .then(
      (me) => `https://t.me/${me.username}`,
      () => null,
    )
    .then((link) => {
      state.pending = undefined;
      state.failedAt = link === null ? Date.now() : undefined;
      return link;
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  try {
    const link = await Promise.race([state.pending, late]);
    if (link === null) state.failedAt ??= Date.now();
    return link;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Человек написал основному боту в личном чате (HDH1, Б7; решение 0600): Telegram доставил сообщение, значит бот не
 * заблокирован. Отметка блокировки снимается, уведомления в Telegram снова идут без новой привязки. Журнал
 * telegram.bot_unblocked только при смене.
 */
export async function telegramReachable(externalId: string): Promise<void> {
  if (!/^\d{1,20}$/.test(externalId)) return;
  await clearTelegramBlock(externalId);
}
