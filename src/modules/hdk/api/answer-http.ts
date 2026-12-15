import 'server-only';
import * as z from 'zod';
import { getEnv } from '@/env';
import { clientIp, ipRateKey, isSameOriginJson, problemResponse, readLimited } from '@/modules/hdc/api';
import { type ClientContext, currentClient } from '@/modules/hdu/api';
import { hasBearer, withEmbedRequest } from '@/modules/hdu/api/embed';
import { HdkError } from '../error';
import type { KbArticleHit } from '../kb-search-types';
import { KB_SEARCH_ZONES } from '../pref';
import { type AnswerDeps, type AnswerView, type AskResult, askQuestion, DEFAULT_ANSWER_DEPS, readAnswer } from './answer';
import { publicAskQuestion, publicReadAnswer } from './public';

// Модуль hdk, слой api: обработчик POST и GET /api/kb/answer (веха K4, задача 7; ТЗ 18.11, KB-14, KB-48; решения 10 и
// 14 плана K4; решение 0236). Зона в адресе (?zone=site|portal|widget), как у поиска.
//
// POST: вопрос { question, locale, logId?, botToken? }, тело JSON до 4 КБ. Ответ: { status: 'pending', answerId,
// pollToken } или { status: 'no_answer' | 'limited' | 'bot_check', articles }. GET ?answerId=&pollToken=&zone=:
// состояние ответа. zone=site не читает сессию, куки и Authorization вовсе и вызывает только функции public.ts;
// zone=portal требует сессию клиента; zone=widget токен виджета. Организация и пользователь только из сессии или токена.
// Ответ не кешируется: Cache-Control: private, no-store.

const NO_CACHE = { 'Cache-Control': 'private, no-store' };
const BODY_LIMIT = 4096;

const zoneQuery = z.strictObject({ zone: z.enum(KB_SEARCH_ZONES) });
const readQuery = z.strictObject({ zone: z.enum(KB_SEARCH_ZONES), answerId: z.string().max(100), pollToken: z.string().max(100) });
// site: отдельная справка (EXT1-4d, решение 0347), только zone=site; адрес проверяет схема функции ответа.
const askBody = z.strictObject({ question: z.string().max(2000), locale: z.string().max(5), logId: z.string().max(100).optional(), article: z.number().int().positive().optional(), botToken: z.string().max(4096).nullable().optional(), site: z.string().max(40).optional() });

/** Параметры адреса объектом; повтор параметра схему не проходит. */
function params(request: Request): Record<string, string | string[]> {
  const raw: Record<string, string | string[]> = {};
  for (const [key, value] of new URL(request.url).searchParams) raw[key] = key in raw ? [raw[key]!, value].flat() : value;
  return raw;
}

/** Статья в ответе браузеру: то, что нужно строке списка и адресу. Идентификатора и аудитории нет. */
const card = ({ number, slug, title, summary, locale, type }: KbArticleHit) => ({ number, slug, title, summary, locale, type });
// Источник ответа несёт признаки перевода копии (HDK1 Б6): пометка как на странице статьи. Только true, чтобы ответ не рос.
const sourceCard = (hit: KbArticleHit) => ({ ...card(hit), ...(hit.isMachine ? { machine: true } : {}), ...(hit.isOutdated ? { outdated: true } : {}) });

function asked(result: AskResult): Response {
  if (result.status === 'pending') return Response.json(result, { headers: NO_CACHE });
  return Response.json({ status: result.status, articles: result.articles.map(card) }, { headers: NO_CACHE });
}

function viewed(view: AnswerView): Response {
  if (view.status === 'pending') return Response.json(view, { headers: NO_CACHE });
  if (view.status === 'answered') {
    const numbers = new Map(view.sources.map((source) => [source.articleId, source.number]));
    return Response.json(
      { status: 'answered', leadId: view.leadId, blocks: view.blocks.map((b) => ({ article: numbers.get(b.articleId) ?? null, block: b.block })), sources: view.sources.map(sourceCard) },
      { headers: NO_CACHE },
    );
  }
  // Уточнение (решение 0510): варианты карточками статей; текст "Возможно, вы о..." берёт страница из messages/*.json.
  if (view.status === 'clarify') return Response.json({ status: 'clarify', options: view.options.map(card), articles: view.articles.map(card) }, { headers: NO_CACHE });
  return Response.json({ status: view.status, articles: view.articles.map(card) }, { headers: NO_CACHE });
}

function failed(error: unknown): Response {
  if (error instanceof HdkError && error.code === 'not_found') return problemResponse(404, 'not_found', NO_CACHE);
  if (error instanceof HdkError && (error.code === 'invalid_input' || error.code === 'forbidden')) return problemResponse(400, 'invalid_input', NO_CACHE);
  throw error;
}

/** Тело вопроса без токена проверки: схема функции ответа проверит остальное. */
const question = (body: z.infer<typeof askBody>) => ({ question: body.question, locale: body.locale, ...(body.logId ? { logId: body.logId } : {}), ...(body.article ? { article: body.article } : {}) });

export type KbAnswerDeps = AnswerDeps & { currentClient: () => Promise<ClientContext | null> };

export async function handleKbAnswerRequest(request: Request, deps: KbAnswerDeps = { ...DEFAULT_ANSWER_DEPS, currentClient }): Promise<Response> {
  if (request.method !== 'POST' && request.method !== 'GET') return problemResponse(405, 'method_not_allowed', { ...NO_CACHE, Allow: 'GET, POST' });
  try {
    if (request.method === 'GET') {
      const query = readQuery.safeParse(params(request));
      if (!query.success) return problemResponse(400, 'invalid_input', NO_CACHE);
      const input = { answerId: query.data.answerId, pollToken: query.data.pollToken };
      if (query.data.zone === 'site') return viewed(await publicReadAnswer(input));
      if (query.data.zone === 'widget') return await withEmbedRequest(request, async (ctx) => viewed(await readAnswer(ctx.actor, input)));
      if (hasBearer(request) || request.headers.has('authorization')) return problemResponse(403, 'forbidden', NO_CACHE);
      const client = await deps.currentClient();
      if (!client) return problemResponse(401, 'unauthenticated', NO_CACHE);
      return viewed(await readAnswer(client.actor, input));
    }
    const zone = zoneQuery.safeParse(params(request));
    if (!zone.success) return problemResponse(400, 'invalid_input', NO_CACHE);
    if (zone.data.zone === 'widget')
      return await withEmbedRequest(request, async (ctx, raw) => {
        const body = askBody.safeParse(raw);
        if (!body.success || body.data.site !== undefined) return problemResponse(400, 'invalid_input', NO_CACHE);
        return asked(await askQuestion(ctx.actor, question(body.data), deps));
      });
    // Кабинет: запрос только со страницы портала (Origin и Sec-Fetch-Site, как у остальных обработчиков с сессией; ТЗ
    // 14.3, веха CA, решение 0311). До чтения тела и сессии: чужой источник не тратит бюджет AI.
    if (zone.data.zone === 'portal' && !isSameOriginJson(request, getEnv().HUB_URL)) return problemResponse(403, 'forbidden', NO_CACHE);
    // Чужая страница не пришлёт application/json без предварительного запроса CORS.
    if ((request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() !== 'application/json') return problemResponse(415, 'unsupported_media_type', NO_CACHE);
    const text = await readLimited(request, BODY_LIMIT);
    if (text === null) return problemResponse(413, 'too_large', NO_CACHE);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return problemResponse(400, 'invalid_json', NO_CACHE);
    }
    const body = askBody.safeParse(raw);
    if (!body.success || (body.data.site !== undefined && zone.data.zone !== 'site')) return problemResponse(400, 'invalid_input', NO_CACHE);
    if (zone.data.zone === 'site') {
      // Только адрес посетителя (в ключе его хеш) и функции public.ts. Сессия не читается.
      const guard = { rateKey: ipRateKey('kb-answer:ip', request.headers), botToken: body.data.botToken ?? null, ip: clientIp(request.headers) };
      return asked(await publicAskQuestion(question(body.data), guard, deps, body.data.site));
    }
    if (hasBearer(request) || request.headers.has('authorization')) return problemResponse(403, 'forbidden', NO_CACHE);
    const client = await deps.currentClient();
    if (!client) return problemResponse(401, 'unauthenticated', NO_CACHE);
    return asked(await askQuestion(client.actor, question(body.data), deps));
  } catch (error) {
    return failed(error);
  }
}
