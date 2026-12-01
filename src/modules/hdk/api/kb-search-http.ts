import 'server-only';
import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, ipRateKey, problemResponse, rateKey } from '@/modules/hdc/api';
import { type ClientContext, currentClient } from '@/modules/hdu/api';
import { hasBearer, withEmbedRequest } from '@/modules/hdu/api/embed';
import { HdkError } from '../error';
import type { KbArticleHit } from '../kb-search-types';
import { KB_SEARCH_ZONES } from '../pref';
import { KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN, KB_SEARCH_RATE, KB_SUGGEST_RATE, type KbSearchResult, type KbTitleSuggestion, searchKb, suggestTitles } from './kb-search';
import { publicSearchKb, publicSuggestTitles } from './public';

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
// Журнал поиска (KB-49) ведёт поток Б: его вызов logSearch встаёт в searched() одной строкой после слияния.

const NO_CACHE = { 'Cache-Control': 'private, no-store' };

const MODES = ['search', 'suggest'] as const;
const query = z.strictObject({
  q: z.string().max(KB_SEARCH_QUERY_MAX),
  locale: z.enum(LOCALES),
  zone: z.enum(KB_SEARCH_ZONES),
  mode: z.enum(MODES).optional(),
});
type Query = z.infer<typeof query>;

/** Параметры адреса объектом; повтор параметра схему не проходит (значением стал бы массив). */
function readQuery(request: Request): Query | null {
  const raw: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(request.url).searchParams) raw[key] = key in raw ? [raw[key]!, value].flat() : value;
  const parsed = query.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Статья в ответе браузеру: то, что нужно строке выдачи и адресу. Идентификатора и аудитории нет. */
const card = ({ number, slug, title, summary, locale, type }: KbArticleHit) => ({ number, slug, title, summary, locale, type });

function searched(result: KbSearchResult): Response {
  return Response.json({ articles: result.articles.map(card), mode: result.mode }, { headers: NO_CACHE });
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
  return searched(await searchKb(ctx.actor, { text: input.q, locale: input.locale }));
}

export type KbSearchDeps = { currentClient: () => Promise<ClientContext | null> };

export async function handleKbSearchRequest(request: Request, deps: KbSearchDeps = { currentClient }): Promise<Response> {
  const input = readQuery(request);
  if (!input) return problemResponse(400, 'invalid_input', NO_CACHE);
  const mode = input.mode ?? 'search';
  // Слишком короткий запрос ничего не ищет и предел не расходует: поле поиска шлёт его при каждом знаке.
  if (input.q.trim().length < KB_SEARCH_QUERY_MIN) return mode === 'suggest' ? suggested([]) : searched({ hits: [], articles: [], mode: 'words' });
  try {
    if (input.zone === 'site') {
      // Только адрес посетителя для счётчика (в ключе его хеш; IPv6 по сети /64) и функции public.ts. Сессия не читается.
      const over = await limited(ipRateKey(`kb-${mode}:ip`, request.headers), mode);
      if (over) return over;
      if (mode === 'suggest') return suggested(await publicSuggestTitles({ prefix: input.q, locale: input.locale }));
      return searched(await publicSearchKb({ text: input.q, locale: input.locale }));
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
