import 'server-only';
import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { consumeRateLimit, ipRateKey } from '@/modules/hdc/api';
import { HdkError } from '../error';
import type { KbArticleHit } from '../kb-search-types';
import { HELP_SITE_CODE_PATTERN, KB_SEARCH_ZONES } from '../pref';
import { KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN, KB_SEARCH_RATE, type KbSearchResult } from './kb-search';
import { logSearch } from './search-log';

// Модуль hdk, слой api: выдача поиска справки для браузера (веха K4, поток А, задача 3; решение 0470). Общая часть
// обработчика GET /api/kb/search (kb-search-http.ts) и страницы поиска открытой справки, которая рисует выдачу
// сервером (public.ts). Файл не знает, кто ищет: функцию поиска и проверку ответа AI передаёт вызывающий, поэтому
// актор сюда не попадает, и цикла импорта с public.ts нет.

export const KB_SEARCH_MODES = ['search', 'suggest'] as const;
export const kbSearchQuery = z.strictObject({
  q: z.string().max(KB_SEARCH_QUERY_MAX),
  locale: z.enum(LOCALES),
  zone: z.enum(KB_SEARCH_ZONES),
  mode: z.enum(KB_SEARCH_MODES).optional(),
  // Отдельная справка (EXT1-4d, решение 0347): только с zone=site, поиск внутри её пространства.
  site: z.string().regex(HELP_SITE_CODE_PATTERN).optional(),
});
export type KbSearchQuery = z.infer<typeof kbSearchQuery>;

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

/** Вид спрашивающего для журнала: открытая справка это посетитель, кабинет и виджет клиент. */
const actorKindOf = (zone: KbSearchQuery['zone']) => (zone === 'site' ? 'public' : 'client');

/** Выдача поиска для страницы: строки выдачи, строка журнала и будет ли ответ AI (решение 0470). */
export type KbSearchPayloadJson = { articles: ReturnType<typeof card>[]; mode: KbSearchResult['mode']; logId: string | null; answer: boolean };

/**
 * Выдача поиска и строка журнала поиска по ней. answer: будет ли ответ AI (решение 0470), чтобы страница не
 * показывала ожидание ответа, которого не будет; при пустой выдаче ответа нет и так (KB-47), настройка не читается.
 */
export async function kbSearchPayload(result: KbSearchResult, input: KbSearchQuery, answerable: () => Promise<boolean>): Promise<KbSearchPayloadJson> {
  const { articles, mode } = result;
  const answer = articles.length > 0 && (await answerable());
  const logId = await logSearch({ text: input.q, locale: input.locale, actorKind: actorKindOf(input.zone), zone: input.zone, resultsCount: articles.length, ...(articles.length > 0 && !answer ? { aiAnswered: false as const } : {}) });
  return { articles: articles.map(card), mode, logId, answer };
}

type VisitorSearch = (input: { text: string; locale: KbSearchQuery['locale']; site?: string }) => Promise<KbSearchResult>;

/**
 * Выдача страницы поиска открытой справки, нарисованная сервером в первом ответе (решение 0470): тот же путь, что у
 * GET /api/kb/search с zone=site (схема, предел частоты по адресу посетителя с тем же счётчиком, журнал). Поиск и
 * проверку ответа AI передаёт public.ts. null: запрос короткий или неверный, предел исчерпан; тогда страница ищет из
 * браузера, как раньше.
 */
export async function visitorSearchPayload(raw: { q: string; locale: string; site?: string }, headers: Headers, search: VisitorSearch, answerable: () => Promise<boolean>): Promise<KbSearchPayloadJson | null> {
  const parsed = kbSearchQuery.safeParse({ q: raw.q, locale: raw.locale, zone: 'site', mode: 'search', ...(raw.site ? { site: raw.site } : {}) });
  if (!parsed.success || parsed.data.q.trim().length < KB_SEARCH_QUERY_MIN) return null;
  const input = parsed.data;
  if (!(await consumeRateLimit(ipRateKey('kb-search:ip', headers), KB_SEARCH_RATE)).allowed) return null;
  try {
    return await kbSearchPayload(await search({ text: input.q, locale: input.locale, ...(input.site ? { site: input.site } : {}) }), input, answerable);
  } catch (error) {
    if (error instanceof HdkError && error.code === 'invalid_input') return null;
    throw error;
  }
}
