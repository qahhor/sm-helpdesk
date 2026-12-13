import 'server-only';
import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, ipRateKey, problemResponse, rateKey } from '@/modules/hdc/api';
import { type ClientContext, currentClient } from '@/modules/hdu/api';
import { hasBearer, withEmbedRequest } from '@/modules/hdu/api/embed';
import { HdkError } from '../error';
import type { KbArticleHit } from '../kb-search-types';
import { HELP_SITE_CODE_PATTERN, KB_SEARCH_ZONES } from '../pref';
import { KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN, KB_SEARCH_RATE, KB_SUGGEST_RATE, type KbSearchResult, type KbTitleSuggestion, searchKb, suggestTitles } from './kb-search';
import { answerAvailable } from './answer';
import { publicAnswerAvailable, publicSearchKb, publicSuggestTitles } from './public';
import { logSearch } from './search-log';

// Модуль hdk, слой api: обработчик GET /api/kb/search (веха K4, поток А, задача 3; ТЗ 18.11, KB-07, KB-65; решения 5,
// 6 и 14 плана K4). Параметры: q (запрос), locale, zone (site, portal, widget), mode (search по умолчанию или suggest:
// подсказки из заголовков).
//
// zone=site: открытая справка. Сессия, куки и заголовок Authorization не читаются вовсе, вызываются только функции
// public.ts, поэтому вошедший клиент получает здесь ту же выдачу, что и посетитель. zone=portal: сессия клиента.
// zone=widget: токен виджета в заголовке Authorization, сессия портала не читается. Организация и пользователь
// только из сессии или токена, параметров для них нет. Пределы: поиск 30 в минуту, подсказки 60 в минуту, на адрес
// посетителя или на пользователя. Ответ не кешируется: Cache-Control: private, no-store.
//
// Журнал поиска (KB-49, задача 4, решение 0235): после выдачи поиска маршрут пишет строку журнала (logSearch: маска
// данных, без пользователя, организации и адреса) и отдаёт её идентификатор logId, чтобы страница отметила выбранную
// статью (POST /api/kb/search/click). Подсказки при вводе не журналируются. Запрос, который журнал не пишет (одно
// слово, короче трёх знаков, одни замаскированные данные), и сбой журнала дают logId: null, выдача не меняется.

const NO_CACHE = { 'Cache-Control': 'private, no-store' };

const MODES = ['search', 'suggest'] as const;
const query = z.strictObject({
  q: z.string().max(KB_SEARCH_QUERY_MAX),
  locale: z.enum(LOCALES),
  zone: z.enum(KB_SEARCH_ZONES),
  mode: z.enum(MODES).optional(),
  // Отдельная справка (EXT1-4d, решение 0347): только с zone=site, поиск внутри её пространства.
  site: z.string().regex(HELP_SITE_CODE_PATTERN).optional(),
});
type Query = z.infer<typeof query>;

/** Параметры адреса объектом; повтор параметра схему не проходит (значением стал бы массив). */
function readQuery(request: Request): Query | null {
  const raw: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(request.url).searchParams) raw[key] = key in raw ? [raw[key]!, value].flat() : value;
  const parsed = query.safeParse(raw);
  return parsed.success && (!parsed.data.site || parsed.data.zone === 'site') ? parsed.data : null;
}

/**
 * Статья в ответе браузеру: то, что нужно строке выдачи и адресу, с разделом и датой обновления (макет 18.9).
 * Идентификатора и аудитории нет.
 */
const card = ({ number, slug, title, summary, locale, type, section, updatedOn, productVersion, versionFit }: KbArticleHit) => ({
  number,
  slug,
  title,
  summary,
  locale,
  type,
  section: section ?? null,
  updatedOn: updatedOn ? updatedOn.toISOString() : null,
  // Пометка версии Smartup только клиенту кабинета и виджета (решение 0344): у посетителя версии клиента нет.
  ...(versionFit ? { productVersion: productVersion ?? null, versionFit } : {}),
});

type Zone = Query['zone'];

/** Вид спрашивающего для журнала: открытая справка это посетитель, кабинет и виджет клиент. */
const actorKindOf = (zone: Zone) => (zone === 'site' ? 'public' : 'client');

/**
 * Выдача поиска браузеру и строка журнала поиска по ней. answer: будет ли ответ AI (решение 0470), чтобы страница не
 * показывала ожидание ответа, которого не будет; при пустой выдаче ответа нет и так (KB-47), настройка не читается.
 */
async function searched(result: KbSearchResult, input: Query, answerable: () => Promise<boolean>): Promise<Response> {
  const { articles, mode } = result;
  const answer = articles.length > 0 && (await answerable());
  const logId = await logSearch({ text: input.q, locale: input.locale, actorKind: actorKindOf(input.zone), zone: input.zone, resultsCount: articles.length, ...(articles.length > 0 && !answer ? { aiAnswered: false as const } : {}) });
  return Response.json({ articles: articles.map(card), mode, logId, answer }, { headers: NO_CACHE });
}

function suggested(items: KbTitleSuggestion[]): Response {
  return Response.json({ items }, { headers: NO_CACHE });
}

/** Предел частоты зоны: отдельные счётчики поиска и подсказок. Сверх предела: ответ 429. */
async function limited(key: string, mode: (typeof MODES)[number]): Promise<Response | null> {
  const limit = await consumeRateLimit(key, mode === 'search' ? KB_SEARCH_RATE : KB_SUGGEST_RATE);
  return limit.allowed ? null : problemResponse(429, 'rate_limited', { ...NO_CACHE, 'Retry-After': String(limit.retryAfterSec) });
}

async function forClient(ctx: Pick<ClientContext, 'actor'>, input: Query, mode: (typeof MODES)[number]): Promise<Response> {
  const over = await limited(rateKey(`kb-${mode}:user`, ctx.actor.userId), mode);
  if (over) return over;
  if (mode === 'suggest') return suggested(await suggestTitles(ctx.actor, { prefix: input.q, locale: input.locale }));
  return searched(await searchKb(ctx.actor, { text: input.q, locale: input.locale }), input, () => answerAvailable(ctx.actor));
}

export type KbSearchDeps = { currentClient: () => Promise<ClientContext | null> };

export async function handleKbSearchRequest(request: Request, deps: KbSearchDeps = { currentClient }): Promise<Response> {
  const input = readQuery(request);
  if (!input) return problemResponse(400, 'invalid_input', NO_CACHE);
  const mode = input.mode ?? 'search';
  // Слишком короткий запрос ничего не ищет и предел не расходует: поле поиска шлёт его при каждом знаке.
  if (input.q.trim().length < KB_SEARCH_QUERY_MIN) return mode === 'suggest' ? suggested([]) : Response.json({ articles: [], mode: 'words', logId: null }, { headers: NO_CACHE });
  try {
    if (input.zone === 'site') {
      // Только адрес посетителя для счётчика (в ключе его хеш; IPv6 по сети /64) и функции public.ts. Сессия не читается.
      const over = await limited(ipRateKey(`kb-${mode}:ip`, request.headers), mode);
      if (over) return over;
      const site = input.site ? { site: input.site } : {};
      if (mode === 'suggest') return suggested(await publicSuggestTitles({ prefix: input.q, locale: input.locale, ...site }));
      return searched(await publicSearchKb({ text: input.q, locale: input.locale, ...site }), input, publicAnswerAvailable);
    }
    if (input.zone === 'widget') return await withEmbedRequest(request, (ctx) => forClient(ctx, input, mode));
    // Кабинет: запрос с токеном виджета сюда не принимается, как у остальных обработчиков по сессии.
    if (hasBearer(request) || request.headers.has('authorization')) return problemResponse(403, 'forbidden', NO_CACHE);
    const client = await deps.currentClient();
    if (!client) return problemResponse(401, 'unauthenticated', NO_CACHE);
    return await forClient(client, input, mode);
  } catch (error) {
    if (error instanceof HdkError && error.code === 'invalid_input') return problemResponse(400, 'invalid_input', NO_CACHE);
    throw error;
  }
}
