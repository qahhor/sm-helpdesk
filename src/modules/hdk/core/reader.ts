import 'server-only';
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { releaseOfArticleTx } from './release-of-article';
import { CLIENT_AUDIENCES, KB_LEVELS, type KbAudience, READER_TYPES, STAFF_READER_TYPES, type StaffReaderType } from '../pref';
import { kbPublished, kbSections, kbSectionTranslations, kbSpaces, kbSpaceTranslations } from '../schema';

// Модуль hdk, слой core: чтение справки (веха K3; задача 0 даёт сигнатуры и типы, поток А пишет тела, задача А1).
// Одна реализация для открытой зоны и кабинета: зону задаёт только актор транзакции, политики hdk_published отдают
// посетителю копии с audience = 'public', клиенту ещё и 'clients'. Текст статьи только из hdk_published. Функции
// отдают только виды READER_TYPES (решение 5 плана K3): фильтр стоит здесь, а не в страницах. Сотруднику (план HDK3,
// часть Б) тот же запрос отдаёт ещё регламент: вид добавляет сама база по актору транзакции, а не вызывающий код.
//
// Типы Reader* это договор потоков: страницы потока Б, лента и печать потока Г пишутся против них. Поток А поля не
// убирает и не переименовывает; новое поле добавляет в конец типа.

/** Звено хлебных крошек и карточка раздела: адрес строит urls.ts из number и slug. */
export type ReaderCrumb = { number: number; slug: string; name: string };

/** Раздел в списке: счётчик считает только копии, видимые актору (счётчик не выдаёт число закрытых статей). */
export type ReaderSectionCard = ReaderCrumb & { articleCount: number };

/** Статья в списке раздела, в блоке "Ещё в разделе" и на главной. */
export type ReaderArticleCard = {
  number: number;
  slug: string;
  title: string;
  summary: string;
  type: StaffReaderType;
  /** Язык показанной копии: при запасном языке отличается от языка страницы. */
  locale: Locale;
  publishedOn: Date;
};

/** Главная справки: пространства, видимые актору, с разделами верхнего уровня. */
export type ReaderHome = {
  spaces: { code: string; name: string; description: string; sections: ReaderSectionCard[]; articleCount: number }[];
};

/** Страница раздела. sectionId и sectionKey нужны только ядру (breadcrumbsTx, articlesOfSectionTx), наружу не уходят в разметку. */
export type ReaderSection = {
  kind: 'section';
  titleLocale: Locale;
  sectionId: string;
  number: number;
  /** Действующий slug раздела на языке страницы: адрес с другим slug перенаправляется на него. */
  slug: string;
  name: string;
  /** Описание раздела на языке его названия (план IMP2, решение 10); нет: null. */
  description: string | null;
  /** От пространства к родителю раздела, без самого раздела. */
  crumbs: ReaderCrumb[];
  children: ReaderSectionCard[];
  /** По заголовку (решение 0229: ручной порядок KB-33 отдельной задачей). */
  articles: ReaderArticleCard[];
  /** Пространство раздела: начало хлебных крошек (поток А, решение 0230). */
  space: ReaderSpaceRef;
};

/** Страница статьи. Полей пользователя, счётчиков оценок, модулей и тегов сотрудников нет. */
export type ReaderArticle = {
  kind: 'article';
  articleId: string;
  number: number;
  /** Действующий slug показанной копии: адрес с другим slug перенаправляется на него. */
  slug: string;
  /** Язык показанной копии. */
  locale: Locale;
  /** Копия показана на запасном языке (KB-64): страница ставит пометку, canonical на адрес показанного языка и noindex. */
  isFallback: boolean;
  originalLocale: Locale;
  type: StaffReaderType;
  audience: KbAudience;
  title: string;
  summary: string;
  productVersion: string | null;
  doc: SolutionDoc;
  /** Машинный перевод: noindex (задел KB-63). */
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
  /** Первая публикация копии этого языка (строка hdk_published создана): datePublished разметки (план IMP2, решение 6). */
  firstPublishedOn: Date;
  /** От пространства к разделу статьи; у статьи без раздела пусто. */
  crumbs: ReaderCrumb[];
  /** "Ещё в разделе": место related страницы статьи, K4 заменит источник на похожие статьи. */
  more: ReaderArticleCard[];
  /** DOC1-2 (решение 0490): "Назад / Далее", соседи статьи в порядке раздела среди видимых читателю; нет: null. */
  prev: ReaderArticleCard | null;
  next: ReaderArticleCard | null;
  /** Пространство статьи: начало хлебных крошек (поток А, решение 0230). */
  space: ReaderSpaceRef;
  /** Версия Smartup последнего видимого читателю выпуска, пункт которого ссылается на статью (план HDK3, Г3). */
  changedIn: string | null;
  /** План HDK3, часть В: метод и путь статьи справочника ("GET /orders"), у обычной статьи null. */
  operation: string | null;
  /** Дерево базы вида "Документация API": группы и методы; у другой базы null. */
  api: ReaderApiTree | null;
};

/** Пункт дерева документации API: статья или метод. */
export type ReaderApiItem = { number: number; slug: string; title: string; locale: Locale; operation: string | null };
/** articles: обзор, список изменений и статьи без раздела. */
export type ReaderApiTree = { articles: ReaderApiItem[]; sections: (ReaderCrumb & { articles: ReaderApiItem[] })[] };

/** Пространство раздела или статьи для хлебных крошек: код и название на языке страницы. Адреса у пространства нет. */
export type ReaderSpaceRef = { code: string; name: string };

/**
 * Порядок языков, если копии нет на языке страницы (FR-SOL-10, KB-64): узбекский, русский, английский. Английской
 * странице сначала русская копия: её читатель скорее поймёт русский (HDK1, ответ владельца 2, решение 0513).
 */
const FALLBACK: Record<Locale, readonly Locale[]> = { ru: ['uz', 'en'], uz: ['ru', 'en'], en: ['ru', 'uz'] };

/** Языки чтения по порядку: язык страницы, затем цепочка запасных. Первый язык списка это язык страницы. */
export function readerLocales(locale: Locale): Locale[] {
  return [locale, ...FALLBACK[locale]];
}

const NO_SECTION = '00000000-0000-0000-0000-000000000000';
const isReaderType = (type: string): type is StaffReaderType => (STAFF_READER_TYPES as readonly string[]).includes(type);
/** Условие "вид для чтения" (решение 5 плана K3): стоит в каждом запросе копий этого файла. Регламент только сотруднику. */
const readerTypeSql = (type: SQL): SQL => sql`(${type} = any(${sql.param([...READER_TYPES])}::text[]) or (${type} = 'regulation' and app.actor_type() = 'staff'))`;
const readerType = () => readerTypeSql(sql`${kbPublished.type}`);

const cardColumns = {
  articleId: kbPublished.articleId,
  number: kbPublished.articleNumber,
  slug: kbPublished.slug,
  title: kbPublished.title,
  summary: kbPublished.summary,
  type: kbPublished.type,
  locale: kbPublished.locale,
  publishedOn: kbPublished.publishedOn,
  audience: kbPublished.audience,
  position: kbPublished.sectionPosition,
  operation: kbPublished.apiOperation,
  sectionKey: kbPublished.sectionKey,
  spaceId: kbPublished.spaceId,
};
type ReaderCardSource = ReaderArticleCard & { articleId: string; audience: KbAudience; position: number; operation: string | null; sectionKey: string; spaceId: string };
type CardRow = Omit<ReaderCardSource, 'type'> & { type: string };

/** Одна копия на статью: первая по порядку языков. */
function pickByLocale<T extends { number: number; locale: Locale }>(rows: readonly T[], locales: readonly Locale[]): T[] {
  const out = new Map<number, T>();
  for (const locale of locales) for (const row of rows) if (row.locale === locale && !out.has(row.number)) out.set(row.number, row);
  return [...out.values()];
}

/**
 * Карточки статей по условию: видимые актору копии видов для чтения, одна на статью. Порядок раздела (KB-33, решение
 * 0315): место в разделе, затем заголовок и номер; до первой перестановки места равны, и порядок прежний, по заголовку.
 */
async function cardsTx(tx: Tx, where: SQL | undefined, locale: Locale): Promise<ReaderCardSource[]> {
  const rows: CardRow[] = await tx.select(cardColumns).from(kbPublished).where(and(readerType(), where));
  return pickByLocale(rows, readerLocales(locale))
    .filter((row) => isReaderType(row.type))
    .map((row) => ({ ...row, type: row.type as StaffReaderType }))
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title, locale) || a.number - b.number);
}

const toCard = (card: ReaderArticleCard & { articleId: string }): ReaderArticleCard => ({
  number: card.number,
  slug: card.slug,
  title: card.title,
  summary: card.summary,
  type: card.type,
  locale: card.locale,
  publishedOn: card.publishedOn,
});

/** Сколько статей в блоке "Ещё в разделе" страницы статьи. */
export const MORE_LIMIT = 5;

/** Копии раздела; с пространством запрос идёт по индексу hdk_published_i5. */
const inSection = (sectionKey: string, spaceId?: string) => and(spaceId ? eq(kbPublished.spaceId, spaceId) : undefined, eq(kbPublished.sectionKey, sectionKey));

/** Другие статьи раздела, видимые актору. У статьи без раздела пусто. */
async function moreOfTx(tx: Tx, section: { sectionKey: string; spaceId: string }, articleId: string, locale: Locale, limit: number): Promise<ReaderArticleCard[]> {
  if (section.sectionKey === NO_SECTION) return [];
  return (await cardsTx(tx, inSection(section.sectionKey, section.spaceId), locale))
    .filter((card) => card.articleId !== articleId)
    .slice(0, Math.max(0, limit))
    .map(toCard);
}

/**
 * "Ещё в разделе" и "Назад / Далее" (DOC1-2, решение 0490) из одного списка видимых актору копий раздела в порядке
 * раздела: закрытая аудиторией статья в список не попадает, поэтому соседом не становится.
 */
async function sectionNavTx(tx: Tx, section: { sectionKey: string; spaceId: string }, articleId: string, locale: Locale) {
  if (section.sectionKey === NO_SECTION) return { more: [], prev: null, next: null };
  const cards = await cardsTx(tx, inSection(section.sectionKey, section.spaceId), locale);
  const at = cards.findIndex((card) => card.articleId === articleId);
  const near = (index: number) => (at >= 0 && index >= 0 && index < cards.length ? toCard(cards[index]!) : null);
  return {
    more: cards.filter((card) => card.articleId !== articleId).slice(0, MORE_LIMIT).map(toCard),
    prev: near(at - 1),
    next: near(at + 1),
  };
}

/** Текст на языке страницы; нет: русский (обязателен у раздела и пространства), затем любой. */
function textFor<T>(texts: Partial<Record<Locale, T>>, locale: Locale): T | undefined {
  return texts[locale] ?? texts.ru ?? texts.uz ?? texts.en;
}

type SectionNode = { sectionId: string; spaceId: string; parentId: string | null; number: number; name: string; slug: string; description: string | null; titleLocale: Locale; own: number; total: number };
type SpaceNode = { spaceId: string; code: string; name: string; description: string; total: number };
type Tree = { spaces: SpaceNode[]; sections: Map<string, SectionNode>; childrenOf(spaceId: string, parentId: string | null): SectionNode[] };

/**
 * Пространства (все видимые актору или перечисленные), их разделы с названиями на языке и счётчики статей. Счётчик
 * считает статьи (не копии) видов для чтения, копия которых видна актору на любом языке: политики hdk_published
 * отсекают закрытое, поэтому число закрытых статей в счётчик не попадает. total раздела: он сам и вложенные.
 */
async function treeTx(tx: Tx, locale: Locale, onlySpaceId?: string): Promise<Tree> {
  const spaceRows = await tx
    .select({ spaceId: kbSpaces.spaceId, code: kbSpaces.code })
    .from(kbSpaces)
    .where(onlySpaceId ? eq(kbSpaces.spaceId, onlySpaceId) : undefined)
    .orderBy(asc(kbSpaces.position), asc(kbSpaces.code));
  const empty: Tree = { spaces: [], sections: new Map(), childrenOf: () => [] };
  if (spaceRows.length === 0) return empty;
  const spaceIds = spaceRows.map((row) => row.spaceId);
  const [spaceTexts, sectionRows, copies] = [
    await tx
      .select({ spaceId: kbSpaceTranslations.spaceId, locale: kbSpaceTranslations.locale, name: kbSpaceTranslations.name, description: kbSpaceTranslations.description })
      .from(kbSpaceTranslations)
      .where(inArray(kbSpaceTranslations.spaceId, spaceIds)),
    await tx
      .select({ sectionId: kbSections.sectionId, spaceId: kbSections.spaceId, parentId: kbSections.parentId, number: kbSections.number })
      .from(kbSections)
      .where(inArray(kbSections.spaceId, spaceIds))
      .orderBy(asc(kbSections.position), asc(kbSections.number)),
    await tx
      .selectDistinct({ spaceId: kbPublished.spaceId, sectionKey: kbPublished.sectionKey, number: kbPublished.articleNumber })
      .from(kbPublished)
      .where(and(readerType(), inArray(kbPublished.spaceId, spaceIds))),
  ];
  const sectionTexts =
    sectionRows.length === 0
      ? []
      : await tx
          .select({
            sectionId: kbSectionTranslations.sectionId,
            locale: kbSectionTranslations.locale,
            name: kbSectionTranslations.name,
            slug: kbSectionTranslations.slug,
            description: kbSectionTranslations.description,
          })
          .from(kbSectionTranslations)
          .where(
            inArray(
              kbSectionTranslations.sectionId,
              sectionRows.map((row) => row.sectionId),
            ),
          );

  const ownBySection = new Map<string, number>();
  const totalBySpace = new Map<string, number>();
  for (const copy of copies) {
    ownBySection.set(copy.sectionKey, (ownBySection.get(copy.sectionKey) ?? 0) + 1);
    totalBySpace.set(copy.spaceId, (totalBySpace.get(copy.spaceId) ?? 0) + 1);
  }
  const namesBySection = new Map<string, Partial<Record<Locale, { name: string; slug: string; description: string | null; locale: Locale }>>>();
  for (const text of sectionTexts) namesBySection.set(text.sectionId, { ...namesBySection.get(text.sectionId), [text.locale]: text });
  const sections = new Map<string, SectionNode>();
  const children = new Map<string, SectionNode[]>();
  const key = (spaceId: string, parentId: string | null) => `${spaceId}:${parentId ?? ''}`;
  for (const row of sectionRows) {
    const text = textFor(namesBySection.get(row.sectionId) ?? {}, locale);
    // Раздел без названия читателю не показывается: адреса у него нет.
    if (!text) continue;
    const node: SectionNode = { ...row, name: text.name, slug: text.slug, description: text.description, titleLocale: text.locale, own: ownBySection.get(row.sectionId) ?? 0, total: 0 };
    sections.set(row.sectionId, node);
    children.set(key(row.spaceId, row.parentId), [...(children.get(key(row.spaceId, row.parentId)) ?? []), node]);
  }
  const childrenOf = (spaceId: string, parentId: string | null) => children.get(key(spaceId, parentId)) ?? [];
  // Глубже трёх уровней база не пускает; предел обхода защищает от цикла в данных.
  const sum = (node: SectionNode, depth: number): number => {
    node.total = node.own + (depth < 10 ? childrenOf(node.spaceId, node.sectionId).reduce((acc, child) => acc + sum(child, depth + 1), 0) : 0);
    return node.total;
  };
  for (const spaceId of spaceIds) for (const node of childrenOf(spaceId, null)) sum(node, 1);

  const textsBySpace = new Map<string, Partial<Record<Locale, { name: string; description: string }>>>();
  for (const text of spaceTexts) textsBySpace.set(text.spaceId, { ...textsBySpace.get(text.spaceId), [text.locale]: { name: text.name, description: text.description } });
  const spaces = spaceRows.map((row) => {
    const text = textFor(textsBySpace.get(row.spaceId) ?? {}, locale);
    return { spaceId: row.spaceId, code: row.code, name: text?.name ?? row.code, description: text?.description ?? '', total: totalBySpace.get(row.spaceId) ?? 0 };
  });
  return { spaces, sections, childrenOf };
}

const crumbOf = (node: SectionNode): ReaderCrumb => ({ number: node.number, slug: node.slug, name: node.name });
/** Карточки разделов: раздел без единой видимой актору статьи (в нём и во вложенных) в списке не стоит. */
const sectionCards = (nodes: readonly SectionNode[]): ReaderSectionCard[] => nodes.filter((node) => node.total > 0).map((node) => ({ ...crumbOf(node), articleCount: node.total }));

/** От верхнего раздела к разделу включительно. */
function pathTo(tree: Tree, sectionId: string): SectionNode[] {
  const path: SectionNode[] = [];
  for (let node = tree.sections.get(sectionId); node && path.length < 10; node = node.parentId ? tree.sections.get(node.parentId) : undefined) path.unshift(node);
  return path;
}

/** Главная: пространства и разделы верхнего уровня со счётчиками видимых актору копий на языке и по цепочке языков. */
export async function homeTx(tx: Tx, locale: Locale, onlySpaceId?: string): Promise<ReaderHome> {
  // onlySpaceId: главная отдельной справки (EXT1-4d, решение 0347), разделы только её пространства.
  const tree = await treeTx(tx, locale, onlySpaceId);
  return {
    spaces: tree.spaces.map((space) => ({ code: space.code, name: space.name, description: space.description, sections: sectionCards(tree.childrenOf(space.spaceId, null)), articleCount: space.total })),
  };
}

/** Раздел дерева сотрудника: вложенные разделы и число видимых статей в нём и в них. */
export type ReaderTreeSection = ReaderSectionCard & { children: ReaderTreeSection[] };
/** База в дереве сотрудника. canEdit: уровень автора и выше, ему видна кнопка "Править". */
export type ReaderTreeSpace = { code: string; name: string; description: string; articleCount: number; canEdit: boolean; sections: ReaderTreeSection[] };

const treeSections = (tree: Tree, spaceId: string, parentId: string | null): ReaderTreeSection[] =>
  tree.childrenOf(spaceId, parentId).filter((node) => node.total > 0).map((node) => ({ ...crumbOf(node), articleCount: node.total, children: treeSections(tree, spaceId, node.sectionId) }));

/** Базы из перечня, где сотрудник автор и выше (app.kb_spaces, как в политиках). */
async function editableSpacesTx(tx: Tx): Promise<Set<string>> {
  const rows = await tx.execute<{ id: string }>(sql`select unnest(app.kb_spaces(${KB_LEVELS.author}))::text as id`);
  return new Set(rows.rows.map((row) => row.id));
}

/** Автор и выше ли сотрудник в базе с этим кодом. */
export async function canEditSpaceTx(tx: Tx, code: string): Promise<boolean> {
  const rows = await tx.execute(sql`select 1 from hdk_spaces where code = ${code} and space_id = any((select app.kb_spaces(${KB_LEVELS.author}))::uuid[])`);
  return rows.rows.length > 0;
}

/** Дерево базы знаний сотрудника (план HDK3, Б1): базы с уровнем не ниже 1 и их разделы, в которых есть что читать. */
export async function staffTreeTx(tx: Tx, locale: Locale): Promise<ReaderTreeSpace[]> {
  const tree = await treeTx(tx, locale);
  const editable = await editableSpacesTx(tx);
  return tree.spaces.map((space) => ({
    code: space.code, name: space.name, description: space.description, articleCount: space.total,
    canEdit: editable.has(space.spaceId), sections: treeSections(tree, space.spaceId, null),
  }));
}

/** Страница базы: разделы верхнего уровня и статьи без раздела. База не видна актору: null. */
export type ReaderSpacePage = Omit<ReaderTreeSpace, 'sections'> & { sections: ReaderSectionCard[]; articles: ReaderArticleCard[] };

export async function spacePageTx(tx: Tx, code: string, locale: Locale): Promise<ReaderSpacePage | null> {
  const [row] = await tx.select({ spaceId: kbSpaces.spaceId }).from(kbSpaces).where(eq(kbSpaces.code, code)).limit(1);
  if (!row) return null;
  const tree = await treeTx(tx, locale, row.spaceId);
  const space = tree.spaces[0];
  if (!space) return null;
  return {
    code: space.code, name: space.name, description: space.description, articleCount: space.total,
    canEdit: (await editableSpacesTx(tx)).has(row.spaceId),
    sections: sectionCards(tree.childrenOf(row.spaceId, null)),
    articles: (await cardsTx(tx, inSection(NO_SECTION, row.spaceId), locale)).map(toCard),
  };
}

/**
 * Раздел по номеру: название и slug на языке, крошки, дочерние разделы, статьи. Раздел не виден актору: null. Раздел
 * без единой статьи, видимой актору (в нём и во вложенных), тоже null (решение 0231): название раздела, в котором пока
 * только закрытые статьи, не читается по его номеру, а главная и так ведёт только в разделы со статьями (sectionCards).
 */
export async function sectionByNumberTx(tx: Tx, number: number, locale: Locale): Promise<ReaderSection | null> {
  const [row] = await tx.select({ sectionId: kbSections.sectionId, spaceId: kbSections.spaceId }).from(kbSections).where(eq(kbSections.number, number)).limit(1);
  if (!row) return null;
  const tree = await treeTx(tx, locale, row.spaceId);
  const node = tree.sections.get(row.sectionId);
  const space = tree.spaces[0];
  if (!node || !space || node.total === 0) return null;
  return {
    kind: 'section',
    titleLocale: node.titleLocale,
    sectionId: node.sectionId,
    number: node.number,
    slug: node.slug,
    name: node.name,
    description: node.description,
    crumbs: pathTo(tree, node.sectionId).slice(0, -1).map(crumbOf),
    children: sectionCards(tree.childrenOf(node.spaceId, node.sectionId)),
    articles: (await cardsTx(tx, inSection(node.sectionId, node.spaceId), locale)).map(toCard),
    space: { code: space.code, name: space.name },
  };
}

/** Статьи раздела (section_key копии), видимые актору, в порядке раздела. */
export async function articlesOfSectionTx(tx: Tx, sectionKey: string, locale: Locale): Promise<ReaderArticleCard[]> {
  return (await cardsTx(tx, inSection(sectionKey), locale)).map(toCard);
}

/**
 * Статья по номеру: первая видимая актору копия по порядку locales (язык страницы, затем цепочка uz, ru, en);
 * isFallback, если показан не первый язык. Копии нет, вид не из READER_TYPES или документ не прошёл схему: null.
 */
export async function articleByNumberTx(tx: Tx, number: number, locales: readonly Locale[]): Promise<ReaderArticle | null> {
  if (locales.length === 0) return null;
  // Одна копия по порядку языков (план HDK2, М14): остальные копии с их документами не читаются.
  const [row] = await tx
    .select()
    .from(kbPublished)
    .where(and(readerType(), eq(kbPublished.articleNumber, number), inArray(kbPublished.locale, [...locales])))
    .orderBy(sql`array_position(${sql.param([...locales])}::text[], ${kbPublished.locale}::text)`)
    .limit(1);
  if (!row || !isReaderType(row.type)) return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  const pageLocale = locales[0] ?? row.locale;
  const space = await spaceNameTx(tx, row.spaceId, pageLocale);
  if (!space) return null;
  return {
    kind: 'article',
    articleId: row.articleId,
    number: row.articleNumber,
    slug: row.slug,
    locale: row.locale,
    isFallback: row.locale !== pageLocale,
    originalLocale: row.originalLocale,
    type: row.type,
    audience: row.audience,
    title: row.title,
    summary: row.summary,
    productVersion: row.productVersion,
    doc: doc.data,
    isMachine: row.isMachine,
    isOutdated: row.isOutdated,
    publishedOn: row.publishedOn,
    firstPublishedOn: row.createdOn,
    crumbs: row.sectionId ? await crumbsTx(tx, row.sectionId, pageLocale) : [],
    // Один запрос копий раздела на "Ещё в разделе" и "Назад / Далее" (DOC1-2).
    ...(await sectionNavTx(tx, row, row.articleId, pageLocale)),
    space: { code: space.code, name: space.name },
    changedIn: await releaseOfArticleTx(tx, row.articleId),
    operation: row.apiOperation,
    api: await apiTreeTx(tx, row.spaceId, pageLocale),
  };
}

/** Дерево справки у статьи и раздела (план HDK3, Е1): разделы базы и статьи открытого раздела. */
export type ReaderNav = { sections: ReaderTreeSection[]; path: number[]; articles: { number: number; slug: string; title: string; locale: Locale }[] };

/** База не видна актору или в ней нет разделов со статьями: null. */
export async function readerNavTx(tx: Tx, input: { space: string; section: number | null; locale: Locale }): Promise<ReaderNav | null> {
  const [row] = await tx.select({ spaceId: kbSpaces.spaceId }).from(kbSpaces).where(eq(kbSpaces.code, input.space)).limit(1);
  if (!row) return null;
  const tree = await treeTx(tx, input.locale, row.spaceId);
  const sections = treeSections(tree, row.spaceId, null);
  if (sections.length === 0) return null;
  const open = input.section === null ? undefined : [...tree.sections.values()].find((node) => node.number === input.section);
  const articles = open ? (await cardsTx(tx, inSection(open.sectionId, open.spaceId), input.locale)).map(({ number, slug, title, locale }) => ({ number, slug, title, locale })) : [];
  return { sections, path: open ? pathTo(tree, open.sectionId).map((node) => node.number) : [], articles };
}

/** Дерево базы вида "Документация API" из видимых актору копий; база другого вида: null. */
export async function apiTreeTx(tx: Tx, spaceId: string, locale: Locale): Promise<ReaderApiTree | null> {
  const [space] = await tx.select({ kind: kbSpaces.kind }).from(kbSpaces).where(eq(kbSpaces.spaceId, spaceId)).limit(1);
  if (space?.kind !== 'api') return null;
  const tree = await treeTx(tx, locale, spaceId);
  const bySection = new Map<string, ReaderApiItem[]>();
  for (const card of await cardsTx(tx, eq(kbPublished.spaceId, spaceId), locale))
    bySection.set(card.sectionKey, [...(bySection.get(card.sectionKey) ?? []), { number: card.number, slug: card.slug, title: card.title, locale: card.locale, operation: card.operation }]);
  const sections: ReaderApiTree['sections'] = [];
  const walk = (parentId: string | null) => {
    for (const node of tree.childrenOf(spaceId, parentId)) {
      const articles = bySection.get(node.sectionId);
      if (articles) sections.push({ ...crumbOf(node), articles });
      if (node.total > node.own) walk(node.sectionId);
    }
  };
  walk(null);
  return { articles: bySection.get(NO_SECTION) ?? [], sections };
}

/** Хлебные крошки раздела: от верхнего раздела к самому разделу, только видимое актору. */
export async function breadcrumbsTx(tx: Tx, sectionId: string, locale: Locale): Promise<ReaderCrumb[]> {
  return crumbsTx(tx, sectionId, locale);
}

/** Порядок языков названия раздела и пространства: как textFor (язык страницы, русский, затем любой). */
const nameLocales = (locale: Locale): Locale[] => [...new Set<Locale>([locale, 'ru', 'uz', 'en'])];

/**
 * Крошки по цепочке предков раздела (план HDK2, М14): рекурсивный запрос читает раздел и его предков, а не дерево
 * пространства. Как pathTo: цепочка обрывается на разделе, который актору не виден или не имеет названия.
 */
async function crumbsTx(tx: Tx, sectionId: string, locale: Locale): Promise<ReaderCrumb[]> {
  const rows = await tx.execute<{ depth: number; number: number; name: string | null; slug: string | null }>(sql`
    with recursive up as (
      select section_id, parent_id, number, 1 as depth from hdk_sections where section_id = ${sectionId}::uuid
      union all
      select s.section_id, s.parent_id, s.number, up.depth + 1 from hdk_sections s join up on s.section_id = up.parent_id where up.depth < 10
    )
    select up.depth, up.number, t.name, t.slug
      from up
      left join lateral (
        select name, slug from hdk_section_translations
         where section_id = up.section_id
         order by array_position(${sql.param(nameLocales(locale))}::text[], locale::text) limit 1
      ) t on true
     order by up.depth`);
  const path: ReaderCrumb[] = [];
  for (const row of rows.rows) {
    if (row.name === null || row.slug === null) break;
    path.unshift({ number: Number(row.number), slug: row.slug, name: row.name });
  }
  return path;
}

/** Код и название пространства на языке страницы; пространство не видно актору: null. */
async function spaceNameTx(tx: Tx, spaceId: string, locale: Locale): Promise<{ code: string; name: string } | null> {
  const rows = await tx.execute<{ code: string; name: string | null }>(sql`
    select s.code, t.name
      from hdk_spaces s
      left join lateral (
        select name from hdk_space_translations
         where space_id = s.space_id
         order by array_position(${sql.param(nameLocales(locale))}::text[], locale::text) limit 1
      ) t on true
     where s.space_id = ${spaceId}::uuid`);
  const row = rows.rows[0];
  return row ? { code: row.code, name: row.name ?? row.code } : null;
}

/** "Ещё в разделе": другие статьи раздела статьи, видимые актору, не больше limit. У статьи без раздела пусто. */
export async function moreInSectionTx(tx: Tx, article: Pick<ReaderArticle, 'articleId' | 'locale'>, limit: number): Promise<ReaderArticleCard[]> {
  const [own] = await tx.select({ sectionKey: kbPublished.sectionKey, spaceId: kbPublished.spaceId }).from(kbPublished).where(eq(kbPublished.articleId, article.articleId)).limit(1);
  return own ? moreOfTx(tx, own, article.articleId, article.locale, limit) : [];
}

export type ReaderLinkTarget = { /** База статьи (план HDK3, Д4). */ spaceCode: string; number: number; locale: Locale; title: string; slug: string; audience: KbAudience };

/**
 * Цели ссылок-блоков для страницы читателя (K-T3): копии статей по номерам, видимые актору, видов для чтения, одна на
 * статью по порядку языков. Невидимой статьи и статьи скрытого вида в ответе нет.
 */
export async function readerLinkTargetsTx(tx: Tx, numbers: readonly number[], locale: Locale): Promise<Map<number, ReaderLinkTarget>> {
  if (numbers.length === 0) return new Map();
  const cards = await cardsTx(tx, inArray(kbPublished.articleNumber, [...numbers]), locale);
  const codes = new Map((await tx.select({ spaceId: kbSpaces.spaceId, code: kbSpaces.code }).from(kbSpaces)).map((space) => [space.spaceId, space.code]));
  return new Map(cards.map((card) => [card.number, { spaceCode: codes.get(card.spaceId) ?? '', number: card.number, locale: card.locale, title: card.title, slug: card.slug, audience: card.audience }]));
}

/** Действующий адрес статьи по идентификатору для читателя: копия не видна актору или вид скрыт: null. */
export async function readerAddressByIdTx(tx: Tx, articleId: string, locale: Locale): Promise<{ number: number; slug: string; title: string } | null> {
  const [card] = await cardsTx(tx, eq(kbPublished.articleId, articleId), locale);
  return card ? { number: card.number, slug: card.slug, title: card.title } : null;
}

/** Упомянут ли файл в file_ids копии статьи с этим номером, видимой актору (решение 7 плана K3; K-T3, K-I11). */
export async function readerHasFileTx(tx: Tx, number: number, fileId: string): Promise<boolean> {
  const [row] = await tx
    .select({ articleId: kbPublished.articleId })
    .from(kbPublished)
    .where(and(readerType(), eq(kbPublished.articleNumber, number), sql`${fileId}::uuid = any(${kbPublished.fileIds})`))
    .limit(1);
  return Boolean(row);
}

/** Дерево, языковой приоритет и порядок совпадают со страницами чтения. Все копии раздела выбираются одним запросом. */
export async function exportCopiesTx(tx: Tx, target: 'article' | 'section', number: number, locale: Locale) {
  const paths = new Map<string, string[]>();
  let title: string | undefined;
  let condition = eq(kbPublished.articleNumber, number);
  if (target === 'section') {
    const [root] = await tx.select({ id: kbSections.sectionId, space: kbSections.spaceId }).from(kbSections).where(eq(kbSections.number, number));
    if (!root) return null;
    const tree = await treeTx(tx, locale, root.space);
    const section = tree.sections.get(root.id);
    if (!section?.total) return null;
    title = section.name;
    const visit = (node: SectionNode, parents: string[]) => {
      if (!node.total || paths.has(node.sectionId)) return;
      const path = [...parents, node.name];
      paths.set(node.sectionId, path);
      for (const child of tree.childrenOf(node.spaceId, node.sectionId)) visit(child, path);
    };
    visit(section, []);
    condition = inArray(kbPublished.sectionKey, [...paths.keys()]);
  }
  const rows = await tx.select({
    number: kbPublished.articleNumber, versionId: kbPublished.versionId, locale: kbPublished.locale,
    title: kbPublished.title, slug: kbPublished.slug, audience: kbPublished.audience, doc: kbPublished.doc,
    sectionId: kbPublished.sectionKey, summary: kbPublished.summary, productVersion: kbPublished.productVersion,
    publishedOn: kbPublished.publishedOn, fileIds: kbPublished.fileIds, sectionPosition: kbPublished.sectionPosition,
  }).from(kbPublished).where(and(readerType(), condition));
  const position = new Map([...paths.keys()].map((id, index) => [id, index]));
  const copies = pickByLocale(rows, readerLocales(locale)).sort((a, b) =>
    (position.get(a.sectionId) ?? 0) - (position.get(b.sectionId) ?? 0) || a.sectionPosition - b.sectionPosition || a.title.localeCompare(b.title, locale) || a.number - b.number
  );
  return copies.length ? { title: title ?? copies[0]!.title, copies, paths } : null;
}

/** Карточка для "Популярного" открытой справки и последних публикаций в кабинете. */
export type ReaderPopularCard = { number: number; slug: string; title: string; summary: string; locale: Locale };

/** Последняя публикация на любом доступном языке задаёт порядок, язык страницы задаёт копию. */
async function latestTx(tx: Tx, locale: Locale, limit: number, audiences?: readonly KbAudience[]): Promise<ReaderPopularCard[]> {
  const recent = await tx
    .select({ id: kbPublished.articleId })
    .from(kbPublished)
    .where(and(readerType(), audiences ? inArray(kbPublished.audience, [...audiences]) : undefined))
    .groupBy(kbPublished.articleId)
    .orderBy(desc(sql`max(${kbPublished.publishedOn})`), desc(kbPublished.articleId))
    .limit(limit);
  return publishedCardsTx(tx, recent.map((row) => row.id), locale);
}

/** Последние статьи главной справки кабинета. */
export async function latestClientArticlesTx(tx: Tx, locale: Locale): Promise<ReaderPopularCard[]> {
  return latestTx(tx, locale, 4, CLIENT_AUDIENCES);
}

/** "Недавно изменено" базы знаний сотрудника (план HDK3, Б4): все аудитории баз, где у него есть уровень. */
export async function latestStaffArticlesTx(tx: Tx, locale: Locale, limit: number): Promise<ReaderPopularCard[]> {
  return latestTx(tx, locale, limit);
}

/**
 * Порядок "Популярного" главной открытой справки (план KB1, решение 7; миграция 0306): до 6 идентификаторов статей с
 * копией для всех. Считает только система (функция отвечает пусто другим акторам): оценки и просмотры посетителю
 * закрыты. Текста статьи здесь нет.
 */
export async function publicPopularIdsTx(tx: Tx, scope: { spaces: readonly string[]; only: boolean }): Promise<string[]> {
  // Пространства отбираются в функции до предела 6 (Б4 решения 0513): only - отдельная справка, иначе общая без них.
  const result = await tx.execute<{ id: string }>(sql`select id from app.kb_public_popular(${sql.param([...scope.spaces])}::uuid[], ${scope.only}) as id`);
  return result.rows.map((row) => row.id);
}

/**
 * Карточки "Популярного" в порядке ids: копия на языке страницы или по цепочке языков. Текст только из hdk_published
 * под актором транзакции: политики отдают посетителю копии для всех, статья без видимой копии выпадает.
 */
export async function publishedCardsTx(tx: Tx, ids: readonly string[], locale: Locale): Promise<ReaderPopularCard[]> {
  if (ids.length === 0) return [];
  const result = await tx.execute<ReaderPopularCard>(sql`
    select p.article_number::float8 as number, p.slug, p.title, p.summary, p.locale
      from unnest(${sql.param([...ids])}::uuid[]) with ordinality as popular(article_id, position)
      join lateral (
        select article_number, slug, title, summary, locale from hdk_published
         where article_id = popular.article_id and ${readerTypeSql(sql`type`)}
         order by array_position(${sql.param(readerLocales(locale))}::text[], locale) limit 1
      ) p on true
     order by popular.position
  `);
  return result.rows.map((row) => ({ number: Number(row.number), slug: row.slug, title: row.title, summary: row.summary, locale: row.locale }));
}

export { publishedCardsTx as publicPopularTx };
