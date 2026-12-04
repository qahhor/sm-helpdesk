import 'server-only';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { problemResponse } from '@/modules/hdc/api';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { publishedLinkTargetsTx } from '../core/article-links';
import { mediaByIdTx } from '../core/media';
import { wasArchivedForClientsTx } from '../core/publish';
import { ARTICLE_LINK_MAX, MAX_BLOCKS } from '../doc-rules';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, isListedType, UNLISTED_TYPES } from '../pref';
import { kbArticles, kbPublished } from '../schema';
import { parseSolutionRef } from '../slug';
import { type PublishedSolution, readPublishedSolution } from './articles';
import { recordFeedbackOf } from './feedback';
import { streamMediaResponse } from './media';

// Модуль hdk, слой api: страница решения для вошедшего клиента (план M5, задача 4; FR-SOL-15, 17; решения 9, 11, 12,
// 16). Текст только из hdk_published от имени клиента (политика отдаёт только audience = clients): черновик, версия,
// перевод в работе и решение "только через сотрудника" для клиента не существуют. Изображение отдаётся, только если
// оно упомянуто в видимой клиенту строке копии этого решения.
//
// Клиент не читает hdk_articles, hdk_media и hdk_deflection_events: страница "больше не действует", выдача
// файла после проверки копии, счётчики "помогло" и исход подсказки идут от имени системы.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.client' };

/** Порядок языков, если решения нет на языке страницы (FR-SOL-10): узбекский, русский, английский. */
const FALLBACK: readonly Locale[] = ['uz', 'ru', 'en'];

export type ClientSolutionPage =
  | { kind: 'solution'; solution: PublishedSolution; requestedLocale: Locale; notTranslated: boolean; canonicalRef: string }
  | { kind: 'archived'; number: number }
  | null;

/** Копия статьи по номеру на языке страницы или по цепочке языков (FR-SOL-10), от имени клиента. */
async function visibleCopy(ctx: Pick<ClientContext, 'actor'>, number: number, requested: Locale): Promise<{ solution: PublishedSolution; notTranslated: boolean } | null> {
  for (const locale of [requested, ...FALLBACK.filter((l) => l !== requested)]) {
    const solution = await readPublishedSolution(ctx, { number, locale });
    if (solution) return { solution, notTranslated: locale !== requested };
  }
  return null;
}

/**
 * Решение по адресу /help/a/{ref} на языке страницы или по цепочке языков; архивное: страница "больше не действует".
 * Вид из UNLISTED_TYPES (фрагмент для AI; веха K4, задача 10, решение владельца 0229, п. 3) страницей не открывается:
 * "не найдено", как несуществующая статья, в том числе в архиве. Его текст клиент видит только в ответе помощника
 * (clientAssistantArticle).
 */
export async function clientSolutionPage(ctx: Pick<ClientContext, 'actor'>, input: { ref: string; locale: string }): Promise<ClientSolutionPage> {
  const ref = parseSolutionRef(input.ref);
  const requested = z.enum(LOCALES).safeParse(input.locale);
  if (!ref || !requested.success) return null;
  const found = await visibleCopy(ctx, ref.number, requested.data);
  if (found) {
    if (!isListedType(found.solution.type)) return null;
    return { kind: 'solution', solution: found.solution, requestedLocale: requested.data, notTranslated: found.notTranslated, canonicalRef: `${found.solution.number}-${found.solution.slug}` };
  }
  const archived = await withActor(SYSTEM, async (tx) => {
    if (!(await wasArchivedForClientsTx(tx, ref.number))) return false;
    const [unlisted] = await tx
      .select({ articleId: kbArticles.articleId })
      .from(kbArticles)
      .where(and(eq(kbArticles.number, ref.number), inArray(kbArticles.type, [...UNLISTED_TYPES])))
      .limit(1);
    return !unlisted;
  });
  return archived ? { kind: 'archived', number: ref.number } : null;
}

/** Статья в ответе помощника: canonicalRef только у вида, который открывается страницей. */
export type ClientAssistantArticle = { solution: PublishedSolution; notTranslated: boolean; canonicalRef: string | null };

const assistantArticleInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.string() });

/**
 * Статья, которой ответил помощник первой линии (сообщение Теза на портале и в виджете; веха K4, задача 10). Текст
 * только из hdk_published от имени клиента, на языке страницы или по цепочке языков. Фрагмент для AI с аудиторией
 * clients или public клиенту виден здесь (решение владельца 0229, п. 3: известная цена), но без адреса страницы:
 * canonicalRef null, сообщение показывает текст без ссылки. Внутренний фрагмент клиенту не виден (политика). Архивная
 * и снятая статья: null, сообщение "больше не действует".
 */
export async function clientAssistantArticle(ctx: Pick<ClientContext, 'actor'>, input: { number: number; locale: string }): Promise<ClientAssistantArticle | null> {
  const parsed = assistantArticleInput.safeParse(input);
  if (!parsed.success) return null;
  const requested = z.enum(LOCALES).catch('ru').parse(parsed.data.locale);
  const found = await visibleCopy(ctx, parsed.data.number, requested);
  if (!found) return null;
  return { ...found, canonicalRef: isListedType(found.solution.type) ? `${found.solution.number}-${found.solution.slug}` : null };
}

const linksInput = z.strictObject({ numbers: z.array(z.int().min(1).max(ARTICLE_LINK_MAX)).max(MAX_BLOCKS), locale: z.enum(LOCALES) });

/**
 * Ссылки на статьи в документе страницы клиента (веха K1, задача 1; K-T3): заголовок и адрес только у статей, копия
 * которых видна клиенту (политики hdk_published). Невидимой статьи в ответе нет, страница показывает "Статья недоступна".
 */
export async function clientArticleLinks(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<Map<number, { title: string; href: string }>> {
  const parsed = linksInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { numbers, locale } = parsed.data;
  const targets = await withActor(ctx.actor, (tx) => publishedLinkTargetsTx(tx, numbers, [locale, ...FALLBACK.filter((l) => l !== locale)]));
  return new Map([...targets].map(([number, target]) => [number, { title: target.title, href: `/${locale}/help/a/${number}-${target.slug}` }]));
}

/**
 * GET /help/a/{ref}/files/{id}. Клиент без входа: 401. Файл упомянут в видимой клиенту строке копии этого решения
 * (политика RLS, решение 16) и проверен антивирусом: поток из хранилища с типом от портала и nosniff. Иначе 404:
 * черновой файл, файл другого решения и файл внутреннего решения неразличимы.
 */
export async function clientSolutionFileResponse(ctx: Pick<ClientContext, 'actor'> | null, input: { ref: string; fileId: string }): Promise<Response> {
  if (!ctx) return problemResponse(401, 'unauthenticated');
  // Файл фрагмента для AI по адресу страницы не отдаётся: страница фрагмента не открывается (веха K4, задача 10).
  const ref = parseSolutionRef(input.ref);
  const fileId = z.uuid().safeParse(input.fileId);
  if (!ref || !fileId.success) return problemResponse(404, 'not_found');
  const id = fileId.data.toLowerCase();
  const [published] = await withActor(ctx.actor, (tx) =>
    tx
      .select({ articleId: kbPublished.articleId })
      .from(kbPublished)
      .where(and(eq(kbPublished.articleNumber, ref.number), sql`${id}::uuid = any(${kbPublished.fileIds})`, notInArray(kbPublished.type, [...UNLISTED_TYPES])))
      .limit(1),
  );
  if (!published) return problemResponse(404, 'not_found');
  // Изображение медиатеки (веха K1, задача 4): одно на многие статьи, правило прежнее, по file_ids видимой копии.
  const file = await withActor(SYSTEM, (tx) => mediaByIdTx(tx, id));
  if (!file) return problemResponse(404, 'not_found');
  return streamMediaResponse(file);
}

const feedbackInput = z.strictObject({
  number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX),
  outcome: z.enum(['helped', 'not_helped']),
  sessionId: z.uuid().optional(),
});

/**
 * "Помогло" или "Не помогло" на странице решения (решение 12 плана M5) и в виджете. С вехи K3 это оценка статьи
 * (api/feedback.ts, решение 0232): строка hdk_feedback под актором клиента, счётчик пишет система, один голос на
 * версию статьи и пользователя. Кнопка "Не помогло" причины не спрашивает: записывается причина did_not_help. Пришли
 * с подсказки (сессия формы): исход этой сессии обновляется, если решение было в показанных. Без сессии строка исходов
 * не создаётся: она про показы подсказки, а не про чтение страницы.
 */
export async function recordSolutionFeedback(ctx: Pick<ClientContext, 'actor'>, input: unknown): Promise<{ counted: boolean }> {
  const parsed = feedbackInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { number, outcome, sessionId } = parsed.data;
  return recordFeedbackOf(ctx.actor, { number, helpful: outcome === 'helped', ...(outcome === 'helped' ? {} : { reason: 'did_not_help' as const }), ...(sessionId ? { sessionId } : {}) });
}
