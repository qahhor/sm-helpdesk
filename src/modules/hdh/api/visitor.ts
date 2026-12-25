import 'server-only';
import * as z from 'zod';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { consumeRateLimit, sniffFileType, wakeAutomation } from '@/modules/hdc/api';
import { RATE_RULES } from './rate-rules';
import type { AnswerDeps, AskResult } from '@/modules/hdk/api/answer';
import { helpSiteCodeById } from '@/modules/hdk/api/help-sites';
import { publicAskFromChat, publicRateFromChat, publicReadAnswer, publicSearchKb } from '@/modules/hdk/api/public';
import { type ChatView, chatReplyMinutes, chatTyping, chatView, startVisitorChat, visitorChatMessage } from '@/modules/hdt/api/chat';
import { newVisitorChat, ticketBriefs } from '@/modules/hdt/api/channel-intake';
import { isHdtError } from '@/modules/hdt/api';
import { resolveChannelSender } from '@/modules/hdu/api/channel-senders';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { getBotCheck } from '@/security/bot-check';
import {
  appendTurnsTx,
  claimHandoffTx,
  createSessionTx,
  ipBlockedTx,
  primarySiteChatTx,
  recordHandoffTx,
  sessionByTokenTx,
  siteChatActiveTx,
  siteChatNameTx,
  touchSessionTx,
  type VisitorSessionRow,
} from '../core/visitor';
import { profileOf, siteWidgetByKey } from '../core/widgets';
import { parse } from './guards';
import { HdhError } from '../error';
import type { AccountPurpose } from '../pref';
import { VISITOR_PICKS_MAX, VISITOR_TEXT_MAX, VISITOR_TURNS_MAX, VISITOR_VOICE_MAX_BYTES, VISITOR_VOICE_TYPES, type VisitorArticle, type VisitorTurn } from '../pref';
import { type SummaryLine, summaryText, visitorName, visitorTitle } from '../visitor-text';

// Модуль hdh, слой api: чат на сайте для посетителя без входа (веха C4; ТЗ 19.9 "Сайт", 19.16, CH-05, CH-14, CH-37,
// CH-43, CH-44, CH-54, C-T9, C-T14; план C4, решения 1-8; решение 0269).
//
// До передачи посетитель разговаривает с чат-ботом справки: каждый вопрос идёт в ответ справки K4 от актора public
// (только публичные статьи), реплики лежат в сессии. Передача создаёт гостя служебной организации и обращение в
// "Неопознанных" со всей историей и резюме. После передачи посетитель читает только своё обращение актором своего гостя
// (обращения служебной организации всегда личные, C-T14), а пишет через систему, как сообщение из канала. Обращение
// привязали к организации или закрыли: сессия больше ничего не читает ("разговор завершён").

const SYSTEM: SystemActor = { type: 'system', job: 'channel.visitor' };
/** Сессии посетителей, виджеты и адреса: организаций в этих строках нет. */
const SESSIONS: SystemActor = { ...SYSTEM, wide: 'portal' };
/** Обращения посетителей лежат в служебной организации. */
const GUESTS: SystemActor = { ...SYSTEM, orgId: SERVICE_ORG_ID };

const phone = z
  .string()
  .max(40)
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+[0-9]{8,15}$/));

const startInput = z.strictObject({
  // Имя одной строкой: с переводами строк оно подделывало бы строки резюме для сотрудника.
  name: visitorName,
  phone,
  locale: z.enum(['ru', 'uz', 'en']),
  page: z.string().max(500).nullable().optional(),
  botToken: z.string().max(4096).nullable().optional(),
  // Ключ виджета из кода вставки на сайте (план EXT1-3). Нет: основной чат сайта.
  widget: z.string().regex(/^[0-9a-f]{32}$/).nullable().optional(),
});
// clientKey: ключ сообщения с устройства посетителя (C7, поток Д; решение 0277), повтор отправки без второй записи.
const askInput = z.strictObject({ text: z.string().trim().min(1).max(VISITOR_TEXT_MAX), clientKey: z.uuid().optional() });
const rateInput = z.strictObject({ answerId: z.uuid(), helped: z.boolean() });
const viewInput = z.strictObject({ after: z.uuid().optional(), state: z.literal('1').optional() });


/** Страница, с которой открыт чат: только адрес http(s) без учётных данных, иначе пусто. Подсказка сотруднику. */
function cleanPage(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    return `${url.origin}${url.pathname}`.slice(0, 500);
  } catch {
    return null;
  }
}

/** Общий ключ предела сессий без адреса посетителя (план MR4, решение 0500). */
export const VISITOR_NO_IP_KEY = 'visitor-session:no-ip';

/**
 * Начать чат (POST /api/chat/visitor-session): канал включён, адрес не отмечен "Спам", не больше 3 сессий в час с
 * адреса, проверка "не робот" пройдена (без ключей проверка выключена; сервис не ответил: отказ, как у ответа справки).
 * Токен возвращается один раз.
 */
export async function startVisitorSession(input: unknown, guard: { ip: string | null; ipHash: string | null; rateKey: string }, now: Date = new Date()): Promise<{ token: string }> {
  const data = parse(startInput, input);
  const accountId = await widgetAccount(data.widget ?? null);
  if (!(await siteChatActiveTx(SESSIONS, accountId))) throw new HdhError('site_chat_off');
  // Адрес посетителя неизвестен (прокси не передал заголовок): предел адреса и "Спам" не применяются, остаются
  // проверка "не робот", пределы вопросов (проверка C4) и общий предел сессий без адреса (план MR4, решение 0500):
  // он не закрывает чат посетителям с адресом, но не даёт боту без заголовка открывать сессии без счёта.
  if (guard.ipHash) {
    if (await ipBlockedTx(SESSIONS, guard.ipHash, now)) throw new HdhError('visitor_blocked');
    if (!(await consumeRateLimit(guard.rateKey, RATE_RULES.visitorSessionPerIp)).allowed) throw new HdhError('rate_limited');
  } else {
    console.warn('Чат на сайте: адрес посетителя неизвестен, действует общий предел сессий без адреса (проверьте CLIENT_IP_HEADER)');
    if (!(await consumeRateLimit(VISITOR_NO_IP_KEY, RATE_RULES.visitorSessionNoIp)).allowed) throw new HdhError('rate_limited');
  }
  if ((await getBotCheck().verify(data.botToken ?? null, guard.ip)) !== 'passed') throw new HdhError('bot_check');
  const { token } = await createSessionTx(SESSIONS, { name: data.name, phone: data.phone, locale: data.locale, ipHash: guard.ipHash, page: cleanPage(data.page), accountId }, now);
  return { token };
}

/**
 * Виджет по ключу из кода вставки (план EXT1-3): его аккаунт. Нет ключа: null, основной чат сайта. Неизвестный ключ:
 * site_chat_off, как у выключенного чата: посетитель не узнаёт, какие ключи есть.
 */
async function widgetAccount(key: string | null): Promise<string | null> {
  if (key === null) return null;
  const widget = await siteWidgetByKey(SESSIONS, key);
  if (!widget) throw new HdhError('site_chat_off');
  return widget.accountId;
}

/** Профиль чата сайта сессии: виджет сессии или основной чат сайта. */
async function sessionProfile(session: VisitorSessionRow) {
  return profileOf(SESSIONS, session.accountId ?? (await primarySiteChatTx(SESSIONS)));
}

/**
 * Назначение чата сайта для приветствия на странице чата (GET /api/chat/visitor-widget?key=..., план EXT1-3). Без
 * ключа: основной чат сайта. Неизвестный ключ или выключенный чат: site_chat_off.
 */
export async function visitorWidget(input: unknown): Promise<{ purpose: AccountPurpose; replyMinutes: number | null }> {
  const data = parse(z.strictObject({ key: z.string().regex(/^[0-9a-f]{32}$/).nullable() }), input);
  const accountId = await widgetAccount(data.key);
  if (!(await siteChatActiveTx(SESSIONS, accountId))) throw new HdhError('site_chat_off');
  const profile = await profileOf(SESSIONS, accountId ?? (await primarySiteChatTx(SESSIONS)));
  // Срок ответа для шапки чата сайта (CR-1, решение 0389 п.14), вне рабочего времени null.
  return { purpose: profile.purpose, replyMinutes: await chatReplyMinutes() };
}

/** Сессия по токену или "не найдено" без различия причин (C-I2). */
async function sessionOf(token: string, now: Date): Promise<VisitorSessionRow> {
  const session = await sessionByTokenTx(SESSIONS, token, now);
  if (!session) throw new HdhError('not_found');
  return session;
}

/** Актор гостя посетителя: клиент служебной организации. Только после передачи. */
function guestActor(session: VisitorSessionRow): ClientActor | null {
  if (!session.guestUserId || !session.ticketId) return null;
  return { type: 'client', userId: session.guestUserId, orgId: SERVICE_ORG_ID, orgRole: 'client_user' };
}

const article = (hit: { number: number; slug: string; title: string; locale: string }): VisitorArticle => ({
  number: hit.number,
  slug: hit.slug,
  title: hit.title,
  locale: hit.locale === 'uz' || hit.locale === 'en' ? hit.locale : 'ru',
});

export type VisitorBotTurn = Extract<VisitorTurn, { kind: 'bot' }>;

/**
 * Сообщение посетителя (POST /api/chat/messages с токеном посетителя). До передачи: вопрос чат-боту справки, ответ
 * репликой (pending с токеном опроса K4, no_answer с найденными статьями кнопками, limited). После передачи: сообщение
 * сотруднику, ответа бота нет (CH-14). Реплик больше предела: turns_full, посетителю предлагается сотрудник.
 */
export async function visitorMessage(token: string, input: unknown, guard: { rateKey: string; answerDeps?: AnswerDeps }, now: Date = new Date()): Promise<{ bot: VisitorBotTurn | null }> {
  const data = parse(askInput, input);
  const session = await sessionOf(token, now);
  if (session.handedOffOn) {
    if (!session.guestUserId || !session.ticketId) throw new HdhError('session_closed');
    try {
      await visitorChatMessage(GUESTS, { ticketId: session.ticketId, guestUserId: session.guestUserId, body: data.text, ...(data.clientKey ? { clientKey: data.clientKey } : {}) });
    } catch (error) {
      if (isHdtError(error) && error.code === 'not_found') throw new HdhError('session_closed');
      if (isHdtError(error) && error.code === 'rate_limited') throw new HdhError('rate_limited');
      throw error;
    }
    await touchSessionTx(SESSIONS, session.sessionId, now);
    await wakeAutomation();
    return { bot: null };
  }
  // Канал выключен (CH-20): чат-бот больше не отвечает и новых обращений нет; разговор с сотрудником выше продолжается.
  // Повтор вопроса с тем же ключом (ответ потерян при сбое): тот же ответ бота, второй реплики и вопроса справке нет.
  const asked = data.clientKey ? session.turns.findIndex((t) => t.kind === 'visitor' && t.key === data.clientKey) : -1;
  if (asked >= 0) {
    const answer = session.turns.slice(asked + 1).find((t): t is VisitorBotTurn => t.kind === 'bot');
    return { bot: answer ?? null };
  }
  if (!(await siteChatActiveTx(SESSIONS, session.accountId))) throw new HdhError('site_chat_off');
  if (session.turns.length + 2 > VISITOR_TURNS_MAX) throw new HdhError('turns_full');
  // Ответ AI выключен в профиле чата сайта (план EXT1-3): чат-бот только находит статьи, ответ модели не просится.
  // Справка чата сайта (EXT1-4d, решение 0347): поиск и ответ только в ней; справку убрали, значит общая справка.
  const profile = await sessionProfile(session);
  const site = profile.helpSiteId ? ((await helpSiteCodeById(profile.helpSiteId)) ?? undefined) : undefined;
  const reply = profile.aiEnabled
    ? await publicAskFromChat({ question: data.text, locale: session.locale }, { rateKey: guard.rateKey }, guard.answerDeps, site)
    : await articlesOnly(data.text, session.locale, site);
  const at = now.toISOString();
  const bot: VisitorBotTurn =
    reply.status === 'pending'
      ? { kind: 'bot', at, status: 'pending', answerId: reply.answerId, pollToken: reply.pollToken, articles: [] }
      : { kind: 'bot', at, status: reply.status === 'no_answer' ? 'no_answer' : 'limited', articles: reply.articles.slice(0, VISITOR_PICKS_MAX).map(article) };
  const written = await appendTurnsTx(SESSIONS, session.sessionId, [{ kind: 'visitor', at, text: data.text, ...(data.clientKey ? { key: data.clientKey } : {}) }, bot], now);
  // Одновременный повтор с тем же ключом (HDH1, Б12): в ленте остаётся первая пара, посетитель получает её ответ.
  if (typeof written === 'object') return { bot: written.repeated };
  if (!written) throw new HdhError('turns_full');
  return { bot };
}

/**
 * Голосовое посетителя (POST /api/chat/visitor-voice; VC1-4, решение 0444). Только после передачи сотруднику: до неё
 * посетитель говорит с чат-ботом, а звук в модель не уходит (19.17). Тип записи браузера сверяется с началом файла,
 * предел 1,5 МБ. Файл ложится в карантин сообщением гостя, как вложение из канала; проверку антивирусом ставит
 * запись сообщения, сотрудник слушает файл только после неё.
 */
export async function visitorVoice(token: string, input: { mime: string; data: Uint8Array }, now: Date = new Date()): Promise<void> {
  const mime = input.mime.split(';')[0]?.trim().toLowerCase() ?? '';
  const type = VISITOR_VOICE_TYPES[mime];
  if (input.data.byteLength > VISITOR_VOICE_MAX_BYTES) throw new HdhError('too_large');
  if (!type || input.data.byteLength === 0 || sniffFileType(input.data.subarray(0, 4096)) !== type.sniff) throw new HdhError('invalid_input');
  const session = await sessionOf(token, now);
  if (!session.handedOffOn) throw new HdhError('invalid_input');
  if (!session.guestUserId || !session.ticketId) throw new HdhError('session_closed');
  const fileName = `voice-${now.toISOString().replace(/[^0-9]/g, '').slice(0, 14)}.${type.ext}`;
  try {
    await visitorChatMessage(GUESTS, { ticketId: session.ticketId, guestUserId: session.guestUserId, body: fileName, files: [{ fileName, mime, data: input.data }] });
  } catch (error) {
    if (isHdtError(error) && error.code === 'not_found') throw new HdhError('session_closed');
    if (isHdtError(error) && error.code === 'rate_limited') throw new HdhError('rate_limited');
    throw error;
  }
  await touchSessionTx(SESSIONS, session.sessionId, now);
  await wakeAutomation();
}

/** Статьи справки по вопросу без ответа модели: профиль чата сайта с выключенным AI. */
async function articlesOnly(question: string, locale: Locale, site?: string): Promise<AskResult> {
  const found = await publicSearchKb({ text: question.slice(0, 200), locale, ...(site ? { site } : {}) }).catch(() => null);
  return { status: 'no_answer', articles: (found?.articles ?? []).slice(0, VISITOR_PICKS_MAX) };
}

/** "Помогло" или "Не помогло" под ответом бота: оценка ответа справки и реплика для резюме. Повтор: тихо. */
export async function visitorRate(token: string, input: unknown, now: Date = new Date()): Promise<void> {
  const data = parse(rateInput, input);
  const session = await sessionOf(token, now);
  if (session.handedOffOn) return;
  const bot = session.turns.find((t): t is VisitorBotTurn => t.kind === 'bot' && t.answerId === data.answerId);
  if (!bot?.pollToken || session.turns.some((t) => t.kind === 'rating' && t.answerId === data.answerId)) return;
  await publicRateFromChat({ answerId: data.answerId, pollToken: bot.pollToken, helpful: data.helped });
  await appendTurnsTx(SESSIONS, session.sessionId, [{ kind: 'rating', at: now.toISOString(), answerId: data.answerId, helped: data.helped }], now);
}

/** Резюме для сотрудника: кто, откуда, вопросы, что ответил бот, оценки, причина (решение 5 плана C4). */
async function summary(session: VisitorSessionRow): Promise<{ lines: SummaryLine[]; questions: string[] }> {
  const lines: SummaryLine[] = [{ kind: 'visitor', name: session.name, phone: session.phone }];
  if (session.page) lines.push({ kind: 'page', page: session.page });
  const questions: string[] = [];
  for (const turn of session.turns) {
    if (turn.kind === 'visitor') {
      questions.push(turn.text);
      lines.push({ kind: 'question', text: turn.text });
    } else if (turn.kind === 'rating') {
      lines.push({ kind: 'rating', helped: turn.helped });
    } else if (turn.status === 'limited') {
      lines.push({ kind: 'limited' });
    } else if (turn.status === 'no_answer') {
      lines.push(turn.articles.length > 0 ? { kind: 'options', articles: turn.articles.map((a) => `${a.title} (KB-${a.number})`).join('; ') } : { kind: 'no_answer' });
    } else if (turn.answerId && turn.pollToken) {
      const view = await publicReadAnswer({ answerId: turn.answerId, pollToken: turn.pollToken }).catch(() => null);
      if (view?.status === 'answered') lines.push({ kind: 'answered', articles: view.sources.map((s) => `${s.title} (KB-${s.number})`).join('; ') });
      else lines.push({ kind: 'no_answer' });
    }
  }
  lines.push({ kind: 'reason' });
  return { lines, questions };
}

/**
 * "Нужен сотрудник" (POST /api/chat/visitor-handoff): гость служебной организации, обращение в "Неопознанных" с
 * вопросами посетителя и резюме внутренней заметкой, живой режим, распределение на линии (решения 1, 5, 6 плана C4).
 * Повторное нажатие возвращает то же обращение: строка сессии блокируется в транзакции создания.
 */
export async function visitorHandoff(token: string, now: Date = new Date()): Promise<{ number: number }> {
  const session = await sessionOf(token, now);
  if (session.handedOffOn) return { number: await numberOf(session.ticketId) };
  if (!(await siteChatActiveTx(SESSIONS, session.accountId))) throw new HdhError('site_chat_off');
  // Адрес отмечен "Спам" после начала этой сессии (вторая вкладка, вопрос в пути продлил срок): обращения не будет.
  if (session.ipHash && (await ipBlockedTx(SESSIONS, session.ipHash, now))) throw new HdhError('visitor_blocked');
  const guest = await resolveChannelSender({ kind: 'webchat', externalId: session.sessionId, displayName: session.name });
  if (guest.state !== 'guest') throw new HdhError('session_closed');
  const profile = await sessionProfile(session);
  const { lines, questions } = await summary(session);
  // Виджет и его назначение второй строкой резюме: сотрудник видит, с какого сайта и для чего пришёл посетитель.
  if (session.accountId) {
    const name = await siteChatNameTx(SESSIONS, session.accountId);
    if (name) lines.splice(1, 0, { kind: 'widget', name, purpose: profile.purpose });
  }
  const locale: Locale = session.locale;
  const first = questions[0]?.replace(/\s+/g, ' ').trim();
  const title = (first ? first.slice(0, 120) : visitorTitle(locale, session.name)).slice(0, 200);
  const body = questions.length > 0 ? questions.join('\n\n').slice(0, 20_000) : visitorTitle(locale, session.name);
  const created = await newVisitorChat(
    GUESTS,
    { authorId: guest.userId, locale, title, body, note: summaryText(locale, lines).slice(0, 20_000), queue: profile.queue },
    {
      claim: (tx) => claimHandoffTx(tx, session.sessionId),
      record: (tx, out) => recordHandoffTx(tx, session.sessionId, { guestUserId: guest.userId, ticketId: out.ticketId }),
    },
  );
  if (!created) {
    const again = await sessionOf(token, now);
    return { number: await numberOf(again.ticketId) };
  }
  await startVisitorChat({ ...SYSTEM, wide: 'cross' }, created.ticketId);
  return { number: created.number };
}

async function numberOf(ticketId: string | null): Promise<number> {
  if (!ticketId) throw new HdhError('session_closed');
  const [brief] = await ticketBriefs({ ...SYSTEM, wide: 'entry' }, [ticketId]);
  if (!brief) throw new HdhError('session_closed');
  return brief.number;
}

export type VisitorView = {
  name: string;
  locale: Locale;
  /** bot: разговор с чат-ботом; staff: передан сотруднику; closed: обращение привязано к организации или закрыто. */
  state: 'bot' | 'staff' | 'closed';
  number: number | null;
  turns: VisitorTurn[];
  chat: ChatView | null;
  /** Состояние обращения для полосы чата (тот же ответ, что у чата клиента на ?state=1). */
  ticket: ChatView['ticket'];
};

/**
 * Состояние чата посетителя (GET /api/chat/messages с токеном посетителя): реплики до передачи и, после передачи,
 * переписка его обращения актором его гостя (RLS: только своё, C-I2). Внутренних заметок и имён сотрудников нет.
 */
export async function visitorView(token: string, input: unknown, now: Date = new Date()): Promise<VisitorView> {
  const data = parse(viewInput, input);
  const session = await sessionOf(token, now);
  const base = { name: session.name, locale: session.locale, turns: session.turns };
  const actor = guestActor(session);
  if (!session.handedOffOn || !actor) return { ...base, state: session.handedOffOn ? 'closed' : 'bot', number: null, chat: null, ticket: null };
  const chat = await chatView({ actor }, { ...(data.after ? { after: data.after } : {}), ...(data.state ? { state: data.state } : {}) });
  if (!chat.ticket || chat.ticket.status === 'closed') return { ...base, state: 'closed', number: null, chat: null, ticket: null };
  return { ...base, state: 'staff', number: chat.ticket.number, chat, ticket: chat.ticket };
}

/** "Посетитель печатает" после передачи (CH-41): тот же сигнал, что у клиента. До передачи сигнала нет. */
export async function visitorTyping(token: string, now: Date = new Date()): Promise<void> {
  const session = await sessionByTokenTx(SESSIONS, token, now);
  const actor = session ? guestActor(session) : null;
  if (actor) await chatTyping({ actor });
}

/**
 * Актор посетителя для потока событий (GET /api/stream): гость служебной организации после передачи. До передачи и
 * при неверном токене: null. Поток сам перепроверяет видимость обращения раз в минуту: после привязки он закроется.
 */
export async function visitorStreamActor(token: string, now: Date = new Date()): Promise<ClientActor | null> {
  const session = await sessionByTokenTx(SESSIONS, token, now);
  return session ? guestActor(session) : null;
}
