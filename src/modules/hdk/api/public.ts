import 'server-only';
import * as z from 'zod';
import { type PublicActor, withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { publishedByNumberTx } from '../core/articles';
import { addFeedbackTx } from '../core/feedback';
import { type FeedItem, feedItemsTx } from '../core/feed';
import { articleByNumberTx, homeTx, type ReaderArticle, type ReaderHome, type ReaderSection, sectionByNumberTx } from '../core/reader';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, FEEDBACK_REASONS } from '../pref';
import { parseSolutionRef } from '../slug';
import { parseSectionRef } from '../urls';
import { KB_SEARCH_LIMIT_MAX, KB_SEARCH_QUERY_MAX, type KbSearchResult, type KbTitleSuggestion, searchKbAs, suggestTitlesAs } from './kb-search';

// Модуль hdk, слой api для открытых страниц (веха K0, задача 1; ТЗ KB-01, 18.10; решение 0190). Единственное место,
// где строится актор public: функции файла актора параметром не принимают, поэтому страница не может передать
// другого. Текст статьи только из hdk_published, и политика отдаёт посетителю только строки с audience = 'public'.
// Страниц, которые это вызывают, в K0 нет (открытая справка строится в K3); функции нужны тестам и следующим вехам.

/** Посетитель без входа: без пользователя, организации и адреса. */
const VISITOR: PublicActor = Object.freeze({ type: 'public' });

/** Публичная статья для открытой страницы: только поля, нужные отрисовке. Счётчиков и модулей нет. */
export type PublicArticle = {
  number: number;
  locale: Locale;
  originalLocale: Locale;
  title: string;
  slug: string;
  doc: SolutionDoc;
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
};

const articleInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/** Опубликованная для всех статья по номеру и языку. Клиентская, внутренняя, архивная и черновик: null. */
export async function publicPublishedArticle(input: { number: number; locale: Locale }): Promise<PublicArticle | null> {
  const parsed = articleInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const row = await withActor(VISITOR, (tx) => publishedByNumberTx(tx, parsed.data.number, parsed.data.locale));
  // Политика уже отсекла всё, кроме public; проверка здесь страхует от ошибки в политике.
  if (!row || row.audience !== 'public') return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  return {
    number: row.articleNumber,
    locale: row.locale,
    originalLocale: row.originalLocale,
    title: row.title,
    slug: row.slug,
    doc: doc.data,
    isMachine: row.isMachine,
    isOutdated: row.isOutdated,
    publishedOn: row.publishedOn,
  };
}

// --- Веха K3 "Чтение", задача 0: договор потоков. Сигнатуры и типы ниже не меняются; тела вызывают ядро, которое
// пишут потоки (чтение и адреса: поток А, лента: поток Г, оценки: поток В). Актора параметром не принимает ни одна
// функция. K4 добавляет свои блоки поиска и ответа в конец файла (сначала поток А вехи K4, затем поток В). ---

export type { FeedItem } from '../core/feed';
export type { ReaderArticle, ReaderArticleCard, ReaderCrumb, ReaderHome, ReaderSection, ReaderSectionCard } from '../core/reader';
// Адреса справки строит только urls.ts: страницы открытой зоны берут построитель отсюда (правило границы (public)).
export {
  absoluteUrl,
  articleRef,
  helpArticlePath,
  helpSectionPath,
  parseSectionRef,
  publicArticlePath,
  publicFeedPath,
  publicHomePath,
  publicPrintPath,
  publicSectionPath,
} from '../urls';

/** Статья или раздел найдены по номеру, но адрес устарел: страница отвечает перенаправлением на to (внутренний путь). */
export type ReaderMoved = { kind: 'moved'; to: string };

/** Порядок языков, если статьи нет на языке страницы (FR-SOL-10, KB-64): узбекский, русский, английский. */
const READER_FALLBACK: readonly Locale[] = ['uz', 'ru', 'en'];

const localeInput = z.strictObject({ locale: z.enum(LOCALES) });
const refInput = z.strictObject({ ref: z.string().max(200), locale: z.enum(LOCALES) });

function notImplemented(name: string, task: string, ...args: unknown[]): never {
  void args;
  throw new Error(`не реализовано: ${name} (веха K3, ${task})`);
}

/** Главная открытой справки: публичные пространства и их разделы. */
export async function publicHome(input: { locale: Locale }): Promise<ReaderHome> {
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(VISITOR, (tx) => homeTx(tx, parsed.data.locale));
}

/**
 * Раздел по адресу /kb/s/{ref}. Не адрес раздела и раздел, не видимый посетителю: null. Перенаправление на
 * действующий адрес (другой slug, прежний адрес из hdk_redirects) добавляет поток А, задача А2.
 */
export async function publicSection(input: { ref: string; locale: Locale }): Promise<ReaderSection | ReaderMoved | null> {
  const parsed = refInput.safeParse(input);
  const ref = parsed.success ? parseSectionRef(parsed.data.ref) : null;
  if (!parsed.success || !ref) return null;
  return withActor(VISITOR, (tx) => sectionByNumberTx(tx, ref.number, parsed.data.locale));
}

/**
 * Статья по адресу /kb/a/{ref} на языке страницы или по цепочке языков. Клиентская, внутренняя, архивная статья,
 * черновик и неверный номер неотличимы: null. Перенаправление на действующий адрес и на замену архивной статьи
 * добавляет поток А, задача А2.
 */
export async function publicArticlePage(input: { ref: string; locale: Locale }): Promise<ReaderArticle | ReaderMoved | null> {
  const parsed = refInput.safeParse(input);
  const ref = parsed.success ? parseSolutionRef(parsed.data.ref) : null;
  if (!parsed.success || !ref) return null;
  const locales = [parsed.data.locale, ...READER_FALLBACK.filter((l) => l !== parsed.data.locale)];
  return withActor(VISITOR, (tx) => articleByNumberTx(tx, ref.number, locales));
}

/**
 * Ссылки-блоки на статьи в документе открытой страницы: заголовок и адрес только у статей, копия которых видна
 * посетителю. Невидимой статьи в ответе нет (K-T3). Тело: поток А, задача А3.
 */
export async function publicArticleLinks(input: unknown): Promise<Map<number, { title: string; href: string }>> {
  return notImplemented('publicArticleLinks', 'поток А, задача А3', input);
}

/**
 * GET /kb/a/{ref}/files/{id}: файл, упомянутый в file_ids копии, видимой посетителю; иначе 404 (решение 7 плана K3).
 * Тело: поток А, задача А3.
 */
export async function publicArticleFileResponse(input: { ref: string; fileId: string }): Promise<Response> {
  return notImplemented('publicArticleFileResponse', 'поток А, задача А3', input);
}

/**
 * Прежний адрес под /kb/ по таблице hdk_redirects: внутренний путь действующего адреса или null. Цель читает
 * посетитель: цель не видна, значит null без заголовка (K-I14). Тело: поток А, задача А2.
 */
export async function publicRedirect(input: { path: string }): Promise<string | null> {
  return notImplemented('publicRedirect', 'поток А, задача А2', input);
}

/** Записи ленты /kb/feed.xml на языке ленты: только публичные копии. */
export async function publicFeed(input: { locale: Locale }): Promise<FeedItem[]> {
  const parsed = localeInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withActor(VISITOR, (tx) => feedItemsTx(tx, parsed.data.locale));
}

// Свободного текста у посетителя нет (решение 9 плана K3): поля comment в схеме нет, strictObject его отклоняет.
const feedbackInput = z.strictObject({
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  locale: z.enum(LOCALES),
  helpful: z.boolean(),
  reason: z.enum(FEEDBACK_REASONS).optional(),
});
const visitorInput = z.strictObject({ hash: z.string().regex(/^[0-9a-f]{64}$/) });

/**
 * Оценка статьи посетителем (POST /api/kb/feedback, сессию не читает). visitor.hash считает маршрут: HMAC адреса и
 * строки браузера с суточной солью, 64 шестнадцатеричных знака; адрес не хранится. Правила причины и повторного
 * голоса держат ядро и база (поток В, задача В1).
 */
export async function publicFeedback(input: unknown, visitor: { hash: string }): Promise<{ counted: boolean }> {
  const parsed = feedbackInput.safeParse(input);
  const who = visitorInput.safeParse(visitor);
  if (!parsed.success || !who.success) throw new HdkError('invalid_input');
  const { number, locale, helpful, reason } = parsed.data;
  return withActor(VISITOR, (tx) => addFeedbackTx(tx, { articleNumber: number, locale, helpful, ...(reason ? { reason } : {}), visitorHash: who.data.hash }));
}

// --- Веха K4, поток А, задача 3: поиск и подсказки по справке для посетителя (KB-07, KB-65, K-I7; решения 5 и 6
// плана K4; решение владельца 0229, п. 2). Актор посетителя наружу не выходит: функции принимают только запрос.
// Строки индекса посетителю отдаёт политика hdk_search_documents_public_select (миграция 0201), копии политика
// hdk_published_public_select: только audience = 'public'. Журнал поиска и пределы частоты ведёт маршрут. ---

export type { KbSearchResult, KbTitleSuggestion } from './kb-search';

const kbSearchInput = z.strictObject({ text: z.string().max(KB_SEARCH_QUERY_MAX), locale: z.enum(LOCALES), limit: z.int().min(1).max(KB_SEARCH_LIMIT_MAX).optional() });
const kbSuggestInput = z.strictObject({ prefix: z.string().max(KB_SEARCH_QUERY_MAX), locale: z.enum(LOCALES) });

/**
 * Поиск по открытой справке: статьи для всех. Виды статей, которых нет в выдаче (фрагмент для AI), не возвращаются:
 * поля includeUnlisted в схеме нет.
 */
export async function publicSearchKb(input: unknown): Promise<KbSearchResult> {
  const parsed = kbSearchInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { text, locale, limit } = parsed.data;
  return searchKbAs(VISITOR, { text, locale, ...(limit ? { limit } : {}) });
}

/** Подсказки при вводе в открытой справке: заголовки статей для всех, до шести. */
export async function publicSuggestTitles(input: unknown): Promise<KbTitleSuggestion[]> {
  const parsed = kbSuggestInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return suggestTitlesAs(VISITOR, parsed.data);
}
