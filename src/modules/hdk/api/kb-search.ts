import 'server-only';
import { searchText } from '@/db/search';
import { and, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { ClientActor, StaffActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { Locale } from '@/i18n/locales';
import { noteIsolationDrop, pendingEntities, type SearchActor } from '@/modules/hdc/api';
import { clientSmartup } from '@/modules/hdu/api';
import { type ClientFit, orgModuleBoost, versionFit } from '../client-fit';
import { hybridSearchTx, type SearchHit } from '../core/search';
import { typesenseWords, type WordHit } from '../core/word-search';
import type { KbArticleHit, KbSearchHit } from '../kb-search-types';
import { CLIENT_AUDIENCES, isListedType, KB_AUDIENCES, type KbAudience, UNLISTED_TYPES } from '../pref';
import { isConfident } from '../ranking';
import { kbPublished, kbSearchDocuments, kbSectionTranslations } from '../schema';
import { localeChain, queryVector, type SearchMode } from './suggest';

// Модуль hdk, слой api: поиск и подсказки по справке (веха K4, поток А, задача 3; ТЗ KB-07, KB-65, 18.10, 18.11;
// решения 3, 5, 6, 16 плана K4; решение владельца 0229, п. 2 и 3).
//
// Поиск идёт в транзакции спрашивающего: посетителю политики отдают только строки индекса и копии с аудиторией
// public, клиенту public и clients, сотруднику статьи пространств с уровнем не ниже 1. Слова ищет Typesense с ключом
// спрашивающего, смысл pgvector, итог и права остаются за базой. Ранжируются части статьи, в выдачу идёт статья с
// лучшей частью. Текст запроса за пределы сервера не уходит и здесь не хранится: журнал поиска ведёт поток Б своим
// вызовом из маршрута. Подсказки при вводе строятся только из заголовков статей, видимых спрашивающему: ни журнал,
// ни чужие запросы в них не участвуют. Виды статей из UNLISTED_TYPES (фрагмент для AI) в выдаче и подсказках скрыты.
//
// Актора посетителя этот файл не строит и снаружи не принимает: searchKb и suggestTitles берут клиента или
// сотрудника, посетителя передаёт только src/modules/hdk/api/public.ts (searchKbAs, suggestTitlesAs).

/** Длина запроса поиска по справке, знаков: короче двух не ищем, длиннее 200 обрезаем. */
export const KB_SEARCH_QUERY_MIN = 2;
export const KB_SEARCH_QUERY_MAX = 200;
/** Статей в выдаче: по умолчанию и самое большее. */
export const KB_SEARCH_LIMIT = 10;
export const KB_SEARCH_LIMIT_MAX = 20;
/** Подсказок при вводе: до шести (KB-65). */
export const KB_SUGGEST_LIMIT = 6;
/** Пределы частоты (решение 14 плана K4): поиск 30 в минуту, подсказки 60 в минуту. Ключ считает маршрут. */
export const KB_SEARCH_RATE = { limit: 30, windowSec: 60 } as const;
export const KB_SUGGEST_RATE = { limit: 60, windowSec: 60 } as const;

const SYSTEM: SystemActor = { type: 'system', job: 'kb.search', wide: 'portal' };

export type KbSearchInput = {
  text: string;
  locale: Locale;
  limit?: number;
  /**
   * Вернуть среди найденных частей и виды из UNLISTED_TYPES: так ищут помощник первой линии и ответ AI (решение 16
   * плана K4). В перечень статей выдачи такие виды не попадают никогда.
   */
  includeUnlisted?: boolean;
  /** Отдельные справки (EXT1-4d, решение 0347): только эти пространства или без этих. Ставит сервер, не запрос. */
  spaces?: { only?: readonly string[]; except?: readonly string[] };
  /**
   * "Похожие" страницы статьи (план HDK2, М13): номер статьи, на которую похожи. Вектор берётся из её части 0 в индексе
   * под RLS спрашивающего, слова только из SQL: на показ статьи ни TEI, ни Typesense. Ставит сервер, не запрос.
   */
  like?: number;
};
export type KbSearchResult = { hits: KbSearchHit[]; articles: KbArticleHit[]; mode: SearchMode };
export type KbTitleSuggestion = { number: number; slug: string; title: string };

function audiencesOf(actor: SearchActor): readonly KbAudience[] {
  if (actor.type === 'public') return ['public'];
  return actor.type === 'client' ? CLIENT_AUDIENCES : KB_AUDIENCES;
}

/**
 * Проверка после (план W6, решение 2): статья, которую Typesense дал посетителю или клиенту, а запрос под RLS не
 * отдал. Если её копия шире аудитории спрашивающего и строка очереди индекса по ней не ждёт, фильтр ключа сломан:
 * событие и сигнал search_isolation. Статья, суженная секунды назад (очередь ещё не разобрана), сигналом не считается.
 */
async function noteDrops(actor: SearchActor, words: readonly WordHit[], hits: readonly SearchHit[]): Promise<void> {
  if (actor.type === 'staff') return;
  const seen = new Set(hits.map((hit) => `${hit.articleId}_${hit.locale}`));
  const dropped = [...new Set(words.filter((word) => !seen.has(`${word.refId}_${word.locale}`)).map((word) => word.refId))];
  if (dropped.length === 0) return;
  const hidden = await withActor(SYSTEM, (tx) =>
    tx
      .selectDistinct({ articleId: kbPublished.articleId })
      .from(kbPublished)
      .where(and(inArray(kbPublished.articleId, dropped), notInArray(kbPublished.audience, [...audiencesOf(actor)]))),
  );
  if (hidden.length === 0) return;
  const pending = await pendingEntities(SYSTEM, 'solution', hidden.map((row) => row.articleId));
  await noteIsolationDrop('solutions', hidden.filter((row) => !pending.has(row.articleId)).length);
}

/**
 * Поиск по справке от имени спрашивающего. hits: лучшая часть каждой найденной статьи (по ним готовится ответ);
 * articles: те же статьи для выдачи, "Коротко" читается из копии, видимой спрашивающему. Порядок: по убыванию очков.
 */
export async function searchKbAs(actor: SearchActor, input: KbSearchInput): Promise<KbSearchResult> {
  const text = input.text.trim().slice(0, KB_SEARCH_QUERY_MAX);
  const limit = Math.min(KB_SEARCH_LIMIT_MAX, Math.max(1, input.limit ?? KB_SEARCH_LIMIT));
  if (text.length < KB_SEARCH_QUERY_MIN) return { hits: [], articles: [], mode: 'words' };
  const locales = localeChain(input.locale);
  const audiences = audiencesOf(actor);
  // Вектор запроса и слова Typesense одновременно (разбор модуля hdk, план MR2, пункт И): у каждого свой предел времени,
  // раньше они ждали друг друга подряд.
  // Справка под клиента (план EXT1-4, KX-1, решение 0344): модули и версия Smartup своей организации клиента.
  const [vector, words, smartup] = await Promise.all([
    input.like ? storedVector(actor, input.like, locales) : queryVector(text),
    input.like ? Promise.resolve(null) : typesenseWords(actor, 'kb', text, locales, { listedOnly: !input.includeUnlisted, ...(input.spaces ? { spaces: input.spaces } : {}) }),
    actor.type === 'client' ? clientSmartup(actor) : Promise.resolve<ClientFit | null>(null),
  ]);
  // Организация без модулей и версии: выдача и поля прежние.
  const fit = smartup && (smartup.moduleIds.length > 0 || smartup.version) ? smartup : null;
  const found = await withActor(actor, (tx) => hybridSearchTx(tx, { text, manual: !input.like, vector, locales, audiences, ...(words ? { words } : {}), ...(input.spaces ? { spaces: input.spaces } : {}) }));
  if (words) await noteDrops(actor, words, found);

  // Статья один раз: из её языков строка с большей оценкой, при равной язык, стоящий раньше в цепочке.
  const order = (locale: Locale) => locales.indexOf(locale);
  const best = new Map<string, SearchHit>();
  for (const hit of found) {
    if (!input.includeUnlisted && !isListedType(hit.type)) continue;
    const prev = best.get(hit.articleId);
    if (!prev || hit.rrf > prev.rrf || (hit.rrf === prev.rrf && order(hit.locale) < order(prev.locale))) best.set(hit.articleId, hit);
  }
  // Статьи модулей организации клиента выше (множитель), остальные как были: ничего не скрывается.
  const score = (hit: SearchHit) => hit.rrf * orgModuleBoost(hit.moduleId, fit);
  const ranked = [...best.values()].sort((a, b) => score(b) - score(a) || a.number - b.number).slice(0, limit);
  if (ranked.length === 0) return { hits: [], articles: [], mode: vector ? 'hybrid' : 'words' };

  // "Коротко" и поля выдачи из копии для читателей запросом спрашивающего: копия не видна, значит статьи в ответе нет.
  // Раздел и дата обновления строки выдачи (макет 18.9) читаются тем же актором: название раздела под RLS спрашивающего.
  const { copies, sectionNames } = await withActor(actor, async (tx) => {
    const copies = await tx
      .select({
        articleId: kbPublished.articleId,
        locale: kbPublished.locale,
        number: kbPublished.articleNumber,
        slug: kbPublished.slug,
        title: kbPublished.title,
        summary: kbPublished.summary,
        type: kbPublished.type,
        audience: kbPublished.audience,
        sectionId: kbPublished.sectionId,
        publishedOn: kbPublished.publishedOn,
        productVersion: kbPublished.productVersion,
      })
      .from(kbPublished)
      .where(and(inArray(kbPublished.articleId, ranked.map((hit) => hit.articleId)), inArray(kbPublished.audience, [...audiences])));
    const sectionIds = [...new Set(copies.flatMap((copy) => (copy.sectionId ? [copy.sectionId] : [])))];
    const sectionNames =
      sectionIds.length === 0
        ? []
        : await tx
            .select({ sectionId: kbSectionTranslations.sectionId, locale: kbSectionTranslations.locale, name: kbSectionTranslations.name })
            .from(kbSectionTranslations)
            .where(inArray(kbSectionTranslations.sectionId, sectionIds));
    return { copies, sectionNames };
  });
  /** Название раздела на языке копии, иначе по цепочке языков копии; раздела нет или название не видно: null. */
  const sectionOf = (sectionId: string | null, locale: Locale): string | null => {
    if (!sectionId) return null;
    for (const candidate of localeChain(locale)) {
      const name = sectionNames.find((row) => row.sectionId === sectionId && row.locale === candidate)?.name;
      if (name) return name;
    }
    return null;
  };
  const copyOf = new Map(copies.map((copy) => [`${copy.articleId}_${copy.locale}`, copy]));
  const hits: KbSearchHit[] = [];
  const articles: KbArticleHit[] = [];
  for (const hit of ranked) {
    const copy = copyOf.get(`${hit.articleId}_${hit.locale}`);
    if (!copy) continue;
    hits.push({ articleId: hit.articleId, number: copy.number, slug: copy.slug, title: copy.title, locale: copy.locale, type: copy.type, audience: copy.audience, part: hit.part, heading: hit.heading, blockIds: hit.blockIds, confident: isConfident(hit) });
    if (isListedType(copy.type))
      articles.push({
        articleId: hit.articleId,
        number: copy.number,
        slug: copy.slug,
        title: copy.title,
        summary: copy.summary,
        locale: copy.locale,
        type: copy.type,
        audience: copy.audience,
        section: sectionOf(copy.sectionId, copy.locale),
        updatedOn: copy.publishedOn,
        // Пометка версии только клиенту (решение 0344): у посетителя и сотрудника версии организации нет.
        ...(fit ? { productVersion: copy.productVersion, versionFit: versionFit(copy.productVersion, fit) } : {}),
      });
  }
  return { hits, articles, mode: vector ? 'hybrid' : 'words' };
}

/** Поиск по справке для клиента и сотрудника (страницы кабинета, виджет, рабочее место, ответ AI, первая линия). */
/**
 * Вектор части 0 статьи с этим номером из индекса (план HDK2, М13): копия и строка индекса под RLS спрашивающего, язык
 * по цепочке. Статья не видна или вектора ещё нет: null, похожие ищутся одними словами SQL.
 */
async function storedVector(actor: SearchActor, number: number, locales: readonly Locale[]): Promise<number[] | null> {
  const d = kbSearchDocuments;
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ embedding: d.embedding })
      .from(d)
      .innerJoin(kbPublished, and(eq(kbPublished.articleId, d.refId), eq(kbPublished.locale, d.locale)))
      .where(and(eq(kbPublished.articleNumber, number), eq(d.kind, 'article'), eq(d.part, 0), inArray(d.locale, [...locales]), isNotNull(d.embedding)))
      .orderBy(sql`array_position(${sql.param([...locales])}::text[], ${d.locale}::text)`)
      .limit(1),
  );
  return row?.embedding ?? null;
}

export async function searchKb(actor: ClientActor | StaffActor, input: KbSearchInput): Promise<KbSearchResult> {
  return searchKbAs(actor, input);
}

/**
 * Подсказки при вводе (KB-65; решение 6 плана K4): заголовки статей, видимых спрашивающему, в которых есть набранный
 * текст. Источник один: заголовки частей 0 индекса под RLS спрашивающего. Сначала заголовки, которые с набранного
 * начинаются, затем остальные; статья один раз, на языке страницы или следующем по цепочке языков. До шести.
 */
export async function suggestTitlesAs(actor: SearchActor, input: { prefix: string; locale: Locale; spaces?: KbSearchInput['spaces'] }): Promise<KbTitleSuggestion[]> {
  const prefix = input.prefix.trim().slice(0, KB_SEARCH_QUERY_MAX);
  if (prefix.length < KB_SEARCH_QUERY_MIN) return [];
  const locales = localeChain(input.locale);
  // Место набранного в заголовке: у узбекских заголовков после app.hdk_search_text с обеих сторон (план IMP1,
  // решение 5), поэтому кириллица, старая и новая латиница находят один заголовок. У русского и английского функция
  // текст не меняет: сравнение то же, что раньше (строчные буквы, часть строки).
  // План HDK2, М24: сведённый заголовок хранится в title_key (миграция 0551): функция не считается на каждой строке.
  // Набранное сводится один раз на язык: у узбекского своей функцией, у русского и английского она текст не меняет.
  const direct = sql<number>`strpos(${kbSearchDocuments.titleKey}, case when ${kbSearchDocuments.locale} = 'uz' then lower(app.hdk_search_text('uz', ${prefix}::text)) else lower(${prefix}::text) end)`;
  const at = sql<number>`case when ${direct} > 0 then ${direct} when ${searchText(kbPublished.title, prefix)} then 10000 else 0 end`;
  const rows = await withActor(actor, (tx) =>
    tx
      .select({
        number: kbPublished.articleNumber,
        slug: kbPublished.slug,
        title: kbPublished.title,
        locale: kbPublished.locale,
        at,
      })
      .from(kbSearchDocuments)
      .innerJoin(kbPublished, eq(kbPublished.publishedId, kbSearchDocuments.publishedId))
      .where(
        and(
          eq(kbSearchDocuments.kind, 'article'),
          eq(kbSearchDocuments.part, 0),
          inArray(kbSearchDocuments.audience, [...audiencesOf(actor)]),
          inArray(kbSearchDocuments.locale, locales),
          notInArray(kbSearchDocuments.articleType, [...UNLISTED_TYPES]),
          notInArray(kbPublished.type, [...UNLISTED_TYPES]),
          input.spaces?.only ? inArray(kbPublished.spaceId, [...input.spaces.only]) : undefined,
          input.spaces?.except && input.spaces.except.length > 0 ? notInArray(kbPublished.spaceId, [...input.spaces.except]) : undefined,
          sql`${at} > 0`,
        ),
      )
      .orderBy(at, sql`char_length(${kbSearchDocuments.title})`, kbSearchDocuments.title, kbPublished.articleNumber)
      .limit(KB_SUGGEST_LIMIT * locales.length * 4),
  );
  const order = (locale: Locale) => locales.indexOf(locale);
  const byArticle = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    const prev = byArticle.get(row.number);
    if (!prev || order(row.locale) < order(prev.locale)) byArticle.set(row.number, row);
  }
  return [...byArticle.values()]
    .sort((a, b) => Number(a.at) - Number(b.at) || a.title.length - b.title.length || a.title.localeCompare(b.title) || a.number - b.number)
    .slice(0, KB_SUGGEST_LIMIT)
    .map(({ number, slug, title }) => ({ number, slug, title }));
}

/** Подсказки при вводе для клиента и сотрудника. */
export async function suggestTitles(actor: ClientActor | StaffActor, input: { prefix: string; locale: Locale }): Promise<KbTitleSuggestion[]> {
  return suggestTitlesAs(actor, input);
}
