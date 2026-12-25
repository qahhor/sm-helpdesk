import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { type StaffActor, withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { consumeRateLimit, rateKey, type StaffContext } from '@/modules/hdc/api';
import { articleByNumberTx, canEditSpaceTx, latestStaffArticlesTx, type ReaderArticle, type ReaderArticleCard, readerLinkTargetsTx, readerLocales, type ReaderPopularCard, type ReaderSection, type ReaderSpacePage, type ReaderTreeSpace, sectionByNumberTx, spacePageTx, staffTreeTx } from '../core/reader';
import { listReleaseInput, releaseDetailTx, releaseInput, releaseListTx, type ReleaseSummary, type ReleaseView } from '../core/release-reader';
import { ARTICLE_LINK_MAX, MAX_BLOCKS } from '../doc-rules';
import { spaceByCodeTx } from '../core/spaces';
import { HdkError, parseOrThrow } from '../error';
import type { KbArticleHit } from '../kb-search-types';
import { SPACE_CODE_PATTERN } from '../pref';
import { parseSolutionRef } from '../slug';
import { parseSectionRef, staffKbArticlePath, staffKbSectionPath } from '../urls';
import { KB_SEARCH_LIMIT_MAX, KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN, KB_SEARCH_RATE, searchKb } from './kb-search';
import type { Moved } from './reader-pages';
import { logSearch } from './search-log';

// Модуль hdk, слой api: база знаний для чтения сотрудником (план HDK3, часть Б; утверждён 25.12.2026). Закрытая база
// открывается как справка: дерево "база, раздел, статья", страница статьи, поиск по тексту и релизы. Ядро чтения то же,
// что у открытой справки и кабинета (core/reader.ts), текст только из hdk_published. Зону задаёт актор сотрудника из
// сессии: политика hdk_published_staff_select отдаёт копии баз, где его уровень не ниже 1. Базы без уровня, черновики и
// архив неотличимы от несуществующих: null.

export type { ReaderArticleCard, ReaderPopularCard, ReaderSpacePage, ReaderTreeSection, ReaderTreeSpace } from '../core/reader';
export type { ReleaseSummary, ReleaseView } from '../core/release-reader';
export { staffKbArticlePath, staffKbHomePath, staffKbSectionPath, staffKbSpacePath } from '../urls';

type Staff = Pick<StaffContext, 'actor'>;
/** Статей в "Недавно изменено" на первом экране. */
export const STAFF_RECENT_LIMIT = 8;

const localeInput = z.strictObject({ locale: z.enum(LOCALES) });
const refInput = localeInput.extend({ ref: z.string().max(200) });
const spaceInput = localeInput.extend({ code: z.string().regex(SPACE_CODE_PATTERN) });
const treeInput = localeInput.extend({ openSection: z.int().positive().optional(), openSpace: z.string().regex(SPACE_CODE_PATTERN).optional() });
const linksInput = localeInput.extend({ numbers: z.array(z.int().min(1).max(ARTICLE_LINK_MAX)).max(MAX_BLOCKS) });
const searchInput = localeInput.extend({ q: z.string(), space: z.string().regex(SPACE_CODE_PATTERN).optional() });

function actorOf(ctx: Staff): StaffActor {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  return ctx.actor;
}

export type StaffKbTree = {
  spaces: ReaderTreeSpace[];
  /** Статьи открытого раздела или статьи без раздела открытой базы: их показывает раскрытая ветка дерева. */
  open: ReaderArticleCard[];
};

/** Дерево слева. openSection: номер раздела открытой страницы; openSpace: код базы, если раздела нет. */
export async function staffKbTree(ctx: Staff, input: { locale: Locale; openSection?: number; openSpace?: string }): Promise<StaffKbTree> {
  const actor = actorOf(ctx);
  const data = parseOrThrow(treeInput, input);
  return withActor(actor, async (tx) => {
    const spaces = await staffTreeTx(tx, data.locale);
    const open = data.openSection ? (await sectionByNumberTx(tx, data.openSection, data.locale))?.articles
      : data.openSpace ? (await spacePageTx(tx, data.openSpace, data.locale))?.articles : undefined;
    return { spaces, open: open ?? [] };
  });
}

/** Первый экран: базы, доступные сотруднику, и недавно изменённые статьи. */
export async function staffKbHome(ctx: Staff, input: { locale: Locale }): Promise<{ spaces: ReaderTreeSpace[]; recent: ReaderPopularCard[] }> {
  const actor = actorOf(ctx);
  const { locale } = parseOrThrow(localeInput, input);
  return withActor(actor, async (tx) => ({ spaces: await staffTreeTx(tx, locale), recent: await latestStaffArticlesTx(tx, locale, STAFF_RECENT_LIMIT) }));
}

/** Страница базы. Нет такой базы или у сотрудника нет в ней уровня: null. */
export async function staffKbSpace(ctx: Staff, input: { code: string; locale: Locale }): Promise<ReaderSpacePage | null> {
  const actor = actorOf(ctx);
  const parsed = spaceInput.safeParse(input);
  if (!parsed.success) return null;
  return withActor(actor, (tx) => spacePageTx(tx, parsed.data.code, parsed.data.locale));
}

/** Раздел по части адреса после /s/; другой slug: moved. */
export async function staffKbSection(ctx: Staff, input: { ref: string; locale: Locale }): Promise<(ReaderSection & { canEdit: boolean }) | Moved | null> {
  const actor = actorOf(ctx);
  const parsed = refInput.safeParse(input);
  const ref = parsed.success ? parseSectionRef(parsed.data.ref) : null;
  if (!parsed.success || !ref) return null;
  const { locale } = parsed.data;
  return withActor(actor, async (tx) => {
    const section = await sectionByNumberTx(tx, ref.number, locale);
    if (!section) return null;
    if (ref.slug !== section.slug) return { kind: 'moved', to: staffKbSectionPath(locale, section.number, section.slug) } as const;
    return { ...section, canEdit: await canEditSpaceTx(tx, section.space.code) };
  });
}

/** Статья по части адреса после /a/: копия на языке страницы или по цепочке языков; другой slug: moved. */
export async function staffKbArticle(ctx: Staff, input: { ref: string; locale: Locale }): Promise<(ReaderArticle & { canEdit: boolean }) | Moved | null> {
  const actor = actorOf(ctx);
  const parsed = refInput.safeParse(input);
  const ref = parsed.success ? parseSolutionRef(parsed.data.ref) : null;
  if (!parsed.success || !ref) return null;
  const { locale } = parsed.data;
  return withActor(actor, async (tx) => {
    const article = await articleByNumberTx(tx, ref.number, readerLocales(locale));
    if (!article) return null;
    if (ref.slug !== article.slug) return { kind: 'moved', to: staffKbArticlePath(locale, article.number, article.slug) } as const;
    return { ...article, canEdit: await canEditSpaceTx(tx, article.space.code) };
  });
}

/** Ссылки-блоки на статьи: заголовок и адрес только у статей, копию которых сотрудник видит. */
export async function staffKbArticleLinks(ctx: Staff, input: { numbers: number[]; locale: Locale }): Promise<Map<number, { title: string; href: string }>> {
  const actor = actorOf(ctx);
  const { numbers, locale } = parseOrThrow(linksInput, input);
  const targets = await withActor(actor, (tx) => readerLinkTargetsTx(tx, numbers, locale));
  return new Map([...targets].map(([number, target]) => [number, { title: target.title, href: staffKbArticlePath(locale, number, target.slug) }]));
}

export type StaffKbSearch = { status: 'short' } | { status: 'limited'; retryAfterSec: number } | { status: 'found'; items: KbArticleHit[]; logId: string | null };

/**
 * Поиск по тексту статей всех баз сотрудника (план HDK3, Б2). Тот же гибридный поиск, что у клиента, от актора
 * сотрудника. Запрос пишется в журнал поиска без имени (вид staff, зона agent): вопросы без ответа попадают в пробелы.
 */
export async function staffKbSearch(ctx: Staff, input: { q: string; locale: Locale; space?: string }): Promise<StaffKbSearch> {
  const actor = actorOf(ctx);
  const data = parseOrThrow(searchInput, input);
  // Отбор по базе (план HDK3, Е2): чужой или неизвестный код для сотрудника не существует, выдача пустая.
  const text = data.q.trim().slice(0, KB_SEARCH_QUERY_MAX);
  if (text.length < KB_SEARCH_QUERY_MIN) return { status: 'short' };
  const limit = await consumeRateLimit(rateKey('kb-search:user', actor.userId), KB_SEARCH_RATE);
  if (!limit.allowed) return { status: 'limited', retryAfterSec: limit.retryAfterSec };
  const only = data.space ? await withActor(actor, (tx) => spaceByCodeTx(tx, data.space!)) : null;
  if (data.space && !only) return { status: 'found', items: [], logId: null };
  const { articles } = await searchKb(actor, { text, locale: data.locale, limit: KB_SEARCH_LIMIT_MAX, ...(only ? { spaces: { only: [only.spaceId] } } : {}) });
  // Уточнение по базе это тот же поиск: вторая строка журнала дала бы ложный пробел знаний.
  if (only) return { status: 'found', items: articles, logId: null };
  const logId = await logSearch({ text, locale: data.locale, actorKind: 'staff', zone: 'agent', resultsCount: articles.length });
  return { status: 'found', items: articles, logId };
}

/** Опубликованные релизы, внутренние тоже: читает любой сотрудник (Б3). Черновики ведут product и admin на своём экране. */
export async function staffKbReleases(ctx: Staff, input: { locale: Locale }): Promise<ReleaseSummary[]> {
  const actor = actorOf(ctx);
  const { locale } = parseOrThrow(listReleaseInput, input);
  return withActor(actor, (tx) => releaseListTx(tx, actor, locale));
}

/** Опубликован ли хотя бы один релиз: с этого момента текущую версию Smartup даёт он, а не настройка (миграция 0248). */
export async function hasPublishedRelease(ctx: Staff): Promise<boolean> {
  const actor = actorOf(ctx);
  return withActor(actor, async (tx) => (await tx.execute(sql`select 1 from hdk_releases where status = 'published' limit 1`)).rows.length > 0);
}

export async function staffKbRelease(ctx: Staff, input: { version: string; locale: Locale }): Promise<ReleaseView | null> {
  const actor = actorOf(ctx);
  const data = parseOrThrow(releaseInput, input);
  return withActor(actor, (tx) => releaseDetailTx(tx, actor, data));
}
