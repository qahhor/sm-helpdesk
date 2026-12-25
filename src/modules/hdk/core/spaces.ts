import 'server-only';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { solutionSlug } from '../slug';
import { type KbSpaceRole, READER_TYPES, type SpaceAudience, type SpaceKind } from '../pref';
import { type ApprovalPolicy, kbArticles, kbSections, kbSectionTranslations, kbSpaceDistributions, kbSpaceMembers, kbSpaces, kbSpaceTranslations } from '../schema';
import { readerLocales } from './reader';

// Модуль hdk, слой core: пространства, разделы и уровни доступа внутри withActor (веха K0, задача 2; ТЗ 18.5,
// KB-25, KB-33; решение 0191). Что актору видно и что он может менять, решают политики миграции 0144; слой api
// проверяет уровень ещё раз до записи, чтобы ответить "нет прав", а не "не найдено".

export type Names = Partial<Record<Locale, string>>;

export type SpaceRow = {
  spaceId: string;
  code: string;
  maxAudience: SpaceAudience;
  approvalPolicy: ApprovalPolicy;
  position: number;
  isDefault: boolean;
  /** Веха K2, задача 3 (миграция 0162): открыто AI-сотруднику; срок актуальности в сутках, пусто: без напоминания. */
  aiVisible: boolean;
  reviewPeriodDays: number | null;
  /** План HDK3, часть В (миграция 0616). */
  kind: SpaceKind;
  /** План HDK3, Ж2 (миграция 0624): когда база ушла в архив. */
  archivedOn: Date | null;
};

const spaceColumns = {
  spaceId: kbSpaces.spaceId,
  code: kbSpaces.code,
  maxAudience: kbSpaces.maxAudience,
  approvalPolicy: kbSpaces.approvalPolicy,
  position: kbSpaces.position,
  isDefault: kbSpaces.isDefault,
  aiVisible: kbSpaces.aiVisible,
  reviewPeriodDays: kbSpaces.reviewPeriodDays,
  kind: kbSpaces.kind,
  archivedOn: kbSpaces.archivedOn,
};

/** Пространство по коду, если оно видно актору. lock: строка блокируется до конца транзакции (прежнее значение для журнала). */
export async function spaceByCodeTx(tx: Tx, code: string, opts: { lock?: boolean } = {}): Promise<SpaceRow | null> {
  const query = tx.select(spaceColumns).from(kbSpaces).where(eq(kbSpaces.code, code)).limit(1);
  const [row] = opts.lock ? await query.for('update') : await query;
  return row ?? null;
}

/** Пространство по идентификатору, если оно видно актору. */
export async function spaceByIdTx(tx: Tx, spaceId: string): Promise<SpaceRow | null> {
  const [row] = await tx.select(spaceColumns).from(kbSpaces).where(eq(kbSpaces.spaceId, spaceId)).limit(1);
  return row ?? null;
}

/** Видимые актору пространства по порядку. */
export async function spacesTx(tx: Tx): Promise<SpaceRow[]> {
  return tx.select(spaceColumns).from(kbSpaces).orderBy(asc(kbSpaces.position), asc(kbSpaces.code));
}

/** Уровень актора в пространстве (app.kb_level): у не сотрудника 0. */
export async function levelTx(tx: Tx, spaceId: string): Promise<number> {
  const rows = await tx.execute<{ level: number }>(sql`select app.kb_level(${spaceId}::uuid) as level`);
  return Number(rows.rows[0]?.level ?? 0);
}

/** Уровни актора во всех видимых ему пространствах. */
export async function levelsTx(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx.execute<{ space_id: string; level: number }>(sql`select space_id, app.kb_level(space_id) as level from hdk_spaces`);
  return new Map(rows.rows.map((row) => [row.space_id, Number(row.level)]));
}

export type SpaceTexts = { names: Names; descriptions: Names };

/** Названия и описания пространств по языкам. */
export async function spaceTextsTx(tx: Tx, spaceIds: readonly string[]): Promise<Map<string, SpaceTexts>> {
  const out = new Map<string, SpaceTexts>(spaceIds.map((id) => [id, { names: {}, descriptions: {} }]));
  if (spaceIds.length === 0) return out;
  const rows = await tx
    .select({ spaceId: kbSpaceTranslations.spaceId, locale: kbSpaceTranslations.locale, name: kbSpaceTranslations.name, description: kbSpaceTranslations.description })
    .from(kbSpaceTranslations)
    .where(inArray(kbSpaceTranslations.spaceId, [...spaceIds]));
  for (const row of rows) {
    const texts = out.get(row.spaceId);
    if (!texts) continue;
    texts.names[row.locale] = row.name;
    texts.descriptions[row.locale] = row.description;
  }
  return out;
}

/** Названия на языках: строка языка заменяется, языки вне входа не трогаются. */
export async function saveSpaceTextsTx(tx: Tx, spaceId: string, names: Names, descriptions: Names = {}): Promise<void> {
  for (const [locale, name] of Object.entries(names) as [Locale, string][]) {
    const description = descriptions[locale];
    await tx
      .insert(kbSpaceTranslations)
      .values({ spaceId, locale, name, ...(description !== undefined ? { description } : {}) })
      .onConflictDoUpdate({ target: [kbSpaceTranslations.spaceId, kbSpaceTranslations.locale], set: { name, ...(description !== undefined ? { description } : {}) } });
  }
}

export async function insertSpaceTx(tx: Tx, input: { code: string; maxAudience: SpaceAudience; approvalPolicy: ApprovalPolicy; position: number; kind?: SpaceKind }): Promise<string> {
  const [row] = await tx.insert(kbSpaces).values(input).returning({ spaceId: kbSpaces.spaceId });
  return row!.spaceId;
}

export async function updateSpaceTx(tx: Tx, spaceId: string, input: { maxAudience: SpaceAudience; approvalPolicy?: ApprovalPolicy; position?: number }): Promise<void> {
  await tx
    .update(kbSpaces)
    .set({
      maxAudience: input.maxAudience,
      ...(input.approvalPolicy ? { approvalPolicy: input.approvalPolicy } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
    })
    .where(eq(kbSpaces.spaceId, spaceId));
}

/** Правило, признак AI-сотрудника или срок актуальности пространства (веха K2, задача 3). Строку меняет только уровень 5. */
export async function setSpaceSettingTx(
  tx: Tx,
  spaceId: string,
  set: { approvalPolicy: ApprovalPolicy } | { aiVisible: boolean } | { reviewPeriodDays: number | null },
): Promise<boolean> {
  const rows = await tx.update(kbSpaces).set(set).where(eq(kbSpaces.spaceId, spaceId)).returning({ spaceId: kbSpaces.spaceId });
  return rows.length > 0;
}

export async function nextSpacePositionTx(tx: Tx): Promise<number> {
  const rows = await tx.execute<{ next: number }>(sql`select coalesce(max(position), 0) + 1 as next from hdk_spaces`);
  return Number(rows.rows[0]?.next ?? 1);
}

// --- Уровни ---

export type MemberRow = { memberId: string; role: KbSpaceRole | null; userId: string | null; level: number };

/** Записи уровней пространства: их видит только управляющий (политика hdk_space_members_manager_select). */
export async function membersTx(tx: Tx, spaceId: string): Promise<MemberRow[]> {
  return tx
    .select({ memberId: kbSpaceMembers.memberId, role: kbSpaceMembers.role, userId: kbSpaceMembers.userId, level: kbSpaceMembers.level })
    .from(kbSpaceMembers)
    .where(eq(kbSpaceMembers.spaceId, spaceId))
    .orderBy(asc(kbSpaceMembers.role), asc(kbSpaceMembers.userId));
}

/** Уровень роли или сотрудника: прежнее значение (null, если записи не было). level null снимает запись. */
export async function setLevelTx(tx: Tx, spaceId: string, who: { role: KbSpaceRole } | { userId: string }, level: number | null): Promise<number | null> {
  const match = 'role' in who ? and(eq(kbSpaceMembers.spaceId, spaceId), eq(kbSpaceMembers.role, who.role)) : and(eq(kbSpaceMembers.spaceId, spaceId), eq(kbSpaceMembers.userId, who.userId));
  const [old] = await tx.select({ level: kbSpaceMembers.level }).from(kbSpaceMembers).where(match).for('update').limit(1);
  if (level === null) {
    if (old) await tx.delete(kbSpaceMembers).where(match);
  } else if (old) await tx.update(kbSpaceMembers).set({ level }).where(match);
  else await tx.insert(kbSpaceMembers).values({ spaceId, level, ...('role' in who ? { role: who.role } : { userId: who.userId }) });
  return old?.level ?? null;
}

// --- Разделы ---

export type SectionRow = {
  sectionId: string;
  spaceId: string;
  parentId: string | null;
  position: number;
  moduleId: string | null;
  number: number;
  /** Уровень вложенности с 1. */
  depth: number;
  names: Names;
  slugs: Names;
  /** Описания раздела по языкам (план IMP2, решение 10): только непустые. */
  descriptions: Names;
};

const sectionColumns = {
  sectionId: kbSections.sectionId,
  spaceId: kbSections.spaceId,
  parentId: kbSections.parentId,
  position: kbSections.position,
  moduleId: kbSections.moduleId,
  number: kbSections.number,
};

export async function sectionByIdTx(tx: Tx, sectionId: string): Promise<Omit<SectionRow, 'depth' | 'names' | 'slugs' | 'descriptions'> | null> {
  const [row] = await tx.select(sectionColumns).from(kbSections).where(eq(kbSections.sectionId, sectionId)).limit(1);
  return row ?? null;
}

/** Разделы пространства деревом: родитель, за ним его разделы, порядок вручную (position, затем номер). */
export async function sectionsTx(tx: Tx, spaceId: string): Promise<SectionRow[]> {
  return (await sectionsOfSpacesTx(tx, [spaceId])).get(spaceId) ?? [];
}

/**
 * Разделы нескольких пространств деревом, двумя запросами на все пространства (веха K1, задача 9: visibleSections
 * вместо spaceDetail на каждое пространство, долг 0193, пункт 12). У пространства без разделов пустой список.
 */
export async function sectionsOfSpacesTx(tx: Tx, spaceIds: readonly string[]): Promise<Map<string, SectionRow[]>> {
  const bySpace = new Map<string, SectionRow[]>(spaceIds.map((id) => [id, []]));
  if (spaceIds.length === 0) return bySpace;
  const rows = await tx
    .select(sectionColumns)
    .from(kbSections)
    .where(inArray(kbSections.spaceId, [...spaceIds]))
    .orderBy(asc(kbSections.position), asc(kbSections.number));
  const texts =
    rows.length === 0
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
              rows.map((row) => row.sectionId),
            ),
          );
  const names = new Map<string, { names: Names; slugs: Names; descriptions: Names }>(rows.map((row) => [row.sectionId, { names: {}, slugs: {}, descriptions: {} }]));
  for (const text of texts) {
    const entry = names.get(text.sectionId);
    if (!entry) continue;
    entry.names[text.locale] = text.name;
    entry.slugs[text.locale] = text.slug;
    if (text.description) entry.descriptions[text.locale] = text.description;
  }
  // Родитель раздела всегда в том же пространстве (hdk_sections_f2): дерево строится по паре пространство и родитель.
  const children = new Map<string, typeof rows>();
  const key = (spaceId: string, parent: string | null) => `${spaceId}:${parent ?? ''}`;
  for (const row of rows) children.set(key(row.spaceId, row.parentId), [...(children.get(key(row.spaceId, row.parentId)) ?? []), row]);
  for (const spaceId of spaceIds) {
    const out = bySpace.get(spaceId)!;
    const walk = (parent: string | null, depth: number) => {
      for (const row of children.get(key(spaceId, parent)) ?? []) {
        out.push({ ...row, depth, ...names.get(row.sectionId)! });
        // Глубже трёх база не пускает; предел обхода защищает от цикла в данных.
        if (depth < 10) walk(row.sectionId, depth + 1);
      }
    };
    walk(null, 1);
  }
  return bySpace;
}

/** Адрес раздела из названия: та же транслитерация, что у решения. */
export function sectionSlug(name: string): string {
  const slug = solutionSlug(name);
  return slug === 'solution' && !/solution/i.test(name) ? 'section' : slug;
}

async function nextSiblingPositionTx(tx: Tx, spaceId: string, parentId: string | null): Promise<number> {
  const rows = await tx.execute<{ next: number }>(
    sql`select coalesce(max(position) + 1, 0) as next from hdk_sections where space_id = ${spaceId}::uuid and parent_id is not distinct from ${parentId}::uuid`,
  );
  return Number(rows.rows[0]?.next ?? 0);
}

export async function insertSectionTx(tx: Tx, input: { spaceId: string; parentId: string | null; moduleId: string | null }): Promise<{ sectionId: string; number: number }> {
  const position = await nextSiblingPositionTx(tx, input.spaceId, input.parentId);
  const [row] = await tx.insert(kbSections).values({ ...input, position }).returning({ sectionId: kbSections.sectionId, number: kbSections.number });
  return row!;
}

/** Новый родитель: раздел встаёт последним среди его разделов. */
export async function setSectionParentTx(tx: Tx, section: { sectionId: string; spaceId: string; parentId: string | null }, parentId: string | null): Promise<boolean> {
  if (section.parentId === parentId) return false;
  const position = await nextSiblingPositionTx(tx, section.spaceId, parentId);
  await tx.update(kbSections).set({ parentId, position }).where(eq(kbSections.sectionId, section.sectionId));
  return true;
}

/**
 * Очередь правок названий и мест разделов одного пространства до конца транзакции: проверка "название свободно" и
 * запись идут подряд, две вкладки не создают два раздела с одним названием (долг 0193, пункт 9).
 */
export async function lockSectionNamesTx(tx: Tx, spaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hdk.section_names:${spaceId}`}))`);
}

/** Названия раздела по языкам. */
export async function sectionNamesTx(tx: Tx, sectionId: string): Promise<Names> {
  const rows = await tx.select({ locale: kbSectionTranslations.locale, name: kbSectionTranslations.name }).from(kbSectionTranslations).where(eq(kbSectionTranslations.sectionId, sectionId));
  return Object.fromEntries(rows.map((row) => [row.locale, row.name]));
}

/**
 * Есть ли у родителя другой раздел с таким же названием на том же языке. Регистр и пробелы по краям не различаются:
 * читатель видит такие разделы одинаковыми. exceptSectionId: сам раздел при правке и переносе.
 */
export async function siblingNameTakenTx(tx: Tx, input: { spaceId: string; parentId: string | null; exceptSectionId?: string | undefined; names: Names }): Promise<boolean> {
  const wanted = (Object.entries(input.names) as [Locale, string | undefined][]).filter((entry): entry is [Locale, string] => Boolean(entry[1]?.trim()));
  if (wanted.length === 0) return false;
  const same = sql.join(
    wanted.map(([locale, name]) => sql`(${kbSectionTranslations.locale} = ${locale} and lower(btrim(${kbSectionTranslations.name})) = lower(${name.trim()}))`),
    sql` or `,
  );
  const [row] = await tx
    .select({ sectionId: kbSections.sectionId })
    .from(kbSections)
    .innerJoin(kbSectionTranslations, eq(kbSectionTranslations.sectionId, kbSections.sectionId))
    .where(
      and(
        eq(kbSections.spaceId, input.spaceId),
        input.parentId === null ? isNull(kbSections.parentId) : eq(kbSections.parentId, input.parentId),
        input.exceptSectionId ? sql`${kbSections.sectionId} <> ${input.exceptSectionId}::uuid` : undefined,
        sql`(${same})`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function setSectionModuleTx(tx: Tx, sectionId: string, moduleId: string | null): Promise<void> {
  await tx.update(kbSections).set({ moduleId }).where(eq(kbSections.sectionId, sectionId));
}

export async function saveSectionTextsTx(tx: Tx, sectionId: string, names: Names): Promise<void> {
  for (const [locale, name] of Object.entries(names) as [Locale, string][]) {
    const slug = sectionSlug(name);
    await tx
      .insert(kbSectionTranslations)
      .values({ sectionId, locale, name, slug })
      .onConflictDoUpdate({ target: [kbSectionTranslations.sectionId, kbSectionTranslations.locale], set: { name, slug } });
  }
}

/**
 * Описания раздела по языкам (план IMP2, решение 10): пустая строка снимает описание. Пишется только в уже
 * существующую строку языка (у языка без названия описания нет). Права проверяет политика строки (управляющий).
 */
export async function saveSectionDescriptionsTx(tx: Tx, sectionId: string, descriptions: Names): Promise<void> {
  for (const [locale, description] of Object.entries(descriptions) as [Locale, string][]) {
    await tx
      .update(kbSectionTranslations)
      .set({ description: description.trim() === '' ? null : description.trim() })
      .where(and(eq(kbSectionTranslations.sectionId, sectionId), eq(kbSectionTranslations.locale, locale)));
  }
}

/** Куда поставить строку: на шаг выше или ниже либо сразу на место (с 1; больше длины списка значит последнее). */
export type MoveTo = 'up' | 'down' | number;

/** Новый порядок списка и место строки в нём (с 1) или null, если строка остаётся на месте. */
function movedOrder<T>(list: readonly T[], index: number, to: MoveTo): { order: T[]; place: number } | null {
  const target = to === 'up' ? index - 1 : to === 'down' ? index + 1 : Math.min(to, list.length) - 1;
  if (index < 0 || target < 0 || target >= list.length || target === index) return null;
  const order = [...list];
  order.splice(target, 0, ...order.splice(index, 1));
  return { order, place: target + 1 };
}

/**
 * Раздел на место выше или ниже среди разделов того же родителя либо сразу на указанное место. Порядок соседей переписывается подряд с 0: равные
 * позиции (старые данные) не мешают. Возвращает новое место с 1; строка осталась где была: null.
 */
export async function shiftSectionTx(tx: Tx, section: { sectionId: string; spaceId: string; parentId: string | null }, to: MoveTo): Promise<number | null> {
  const siblings = await tx
    .select({ sectionId: kbSections.sectionId, position: kbSections.position })
    .from(kbSections)
    .where(and(eq(kbSections.spaceId, section.spaceId), section.parentId === null ? isNull(kbSections.parentId) : eq(kbSections.parentId, section.parentId)))
    .orderBy(asc(kbSections.position), asc(kbSections.number))
    .for('update');
  const moved = movedOrder(siblings.map((row) => row.sectionId), siblings.findIndex((row) => row.sectionId === section.sectionId), to);
  if (!moved) return null;
  for (const [position, sectionId] of moved.order.entries()) {
    if (siblings.find((row) => row.sectionId === sectionId)?.position !== position) await tx.update(kbSections).set({ position }).where(eq(kbSections.sectionId, sectionId));
  }
  return moved.place;
}

// --- Порядок статей в разделе (KB-33, остаток; миграция 0301, решение 0315) ---

/** Статья раздела в списке управляющего: заголовок на языке экрана, published: есть копия для читателей. */
export type SectionArticleRow = { articleId: string; number: number; position: number; title: string; published: boolean };

const readerTypesSql = () => sql.join(READER_TYPES.map((type) => sql`${type}`), sql`, `);

/**
 * Очередь на порядок статей раздела до конца транзакции: тот же ключ берёт триггер базы, когда статья встаёт в конец
 * раздела (app.kb_article_end_position), поэтому перестановка и новая статья не перемешивают места.
 */
export async function lockArticleOrderTx(tx: Tx, sectionId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hdk.article_order:${sectionId}`}))`);
}

/**
 * Действующие статьи раздела видов для чтения в порядке читателя: место в разделе, затем заголовок на языке экрана и
 * номер. Заголовок из копии для читателей (её видит и читатель), у неопубликованной из черновика языка оригинала.
 */
export async function sectionArticlesTx(tx: Tx, section: { spaceId: string; sectionId: string }, locale: Locale): Promise<SectionArticleRow[]> {
  const rows = await tx.execute<{ article_id: string; number: string | number; section_position: number; titles: Partial<Record<Locale, string>> | null; draft_title: string | null }>(sql`
    select a.article_id, a.number, a.section_position,
           (select jsonb_object_agg(p.locale, p.title) from hdk_published p where p.article_id = a.article_id) as titles,
           (select v.title from hdk_article_versions v where v.article_id = a.article_id and v.locale = a.original_locale and v.state = 'draft' limit 1) as draft_title
      from hdk_articles a
     where a.space_id = ${section.spaceId}::uuid and a.section_id = ${section.sectionId}::uuid and a.status = 'active' and a.type in (${readerTypesSql()})`);
  const order = readerLocales(locale);
  return rows.rows
    .map((row) => {
      const published = order.map((item) => row.titles?.[item]).find((title) => title !== undefined);
      return { articleId: row.article_id, number: Number(row.number), position: row.section_position, title: published ?? row.draft_title ?? '', published: row.titles !== null };
    })
    .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title, locale) || a.number - b.number);
}

/** Число действующих статей видов для чтения по разделам пространства (ссылка "Порядок статей" у раздела). */
export async function sectionArticleCountsTx(tx: Tx, spaceId: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ section_id: string; n: number }>(sql`
    select section_id, count(*)::int as n from hdk_articles
     where space_id = ${spaceId}::uuid and section_id is not null and status = 'active' and type in (${readerTypesSql()})
     group by section_id`);
  return new Map(rows.rows.map((row) => [row.section_id, Number(row.n)]));
}

/**
 * Статья на место выше или ниже в своём разделе либо сразу на указанное место. Места статей списка переписываются подряд с 0 в порядке экрана: первая
 * перестановка в разделе с прежними равными местами нумерует статьи так, как их видел управляющий. Первая вверх и
 * последняя вниз не двигаются: null, иначе новое место с 1. Права проверяет слой api и триггер базы (уровень 5).
 */
export async function shiftArticleTx(tx: Tx, section: { spaceId: string; sectionId: string }, articleId: string, to: MoveTo, locale: Locale): Promise<number | null> {
  await lockArticleOrderTx(tx, section.sectionId);
  await tx.execute(sql`select article_id from hdk_articles where space_id = ${section.spaceId}::uuid and section_id = ${section.sectionId}::uuid for update`);
  const list = await sectionArticlesTx(tx, section, locale);
  const moved = movedOrder(list, list.findIndex((row) => row.articleId === articleId), to);
  if (!moved) return null;
  for (const [position, row] of moved.order.entries()) {
    if (row.position !== position) await tx.update(kbArticles).set({ sectionPosition: position }).where(eq(kbArticles.articleId, row.articleId));
  }
  return moved.place;
}

/** Архив базы (дата) или возврат (null). Кто может, решает триггер базы t_hdk_spaces_archive_guard. */
export async function setSpaceArchivedTx(tx: Tx, spaceId: string, archived: boolean): Promise<void> {
  await tx.update(kbSpaces).set({ archivedOn: archived ? sql`now()` : null }).where(eq(kbSpaces.spaceId, spaceId));
}

/** Действующие статьи базы: столько перестанут открываться читателям. */
export async function activeArticlesTx(tx: Tx, spaceId: string): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`select count(*)::int as n from hdk_articles where space_id = ${spaceId}::uuid and status = 'active'`);
  return Number(rows.rows[0]?.n ?? 0);
}

export async function deleteSectionTx(tx: Tx, sectionId: string): Promise<boolean> {
  const rows = await tx.delete(kbSections).where(eq(kbSections.sectionId, sectionId)).returning({ sectionId: kbSections.sectionId });
  return rows.length > 0;
}

// --- Распределение решений по разделам модулей (KB-35; решение 0188, пункт 6) ---

/** Названия модуля на языках, обрезанные до предела названия раздела. */
export function moduleSectionNames(name: Record<string, unknown>): Names {
  const names: Names = {};
  for (const locale of ['ru', 'uz', 'en'] as const) {
    const value = name[locale];
    const clean = typeof value === 'string' ? value.trim().slice(0, 120).trim() : '';
    if (clean) names[locale] = clean;
  }
  return names;
}

/** Отметка "пространство разложено" (решение 0199). false: отметка уже была, пространство раскладывать не нужно. */
export async function markDistributedTx(tx: Tx, spaceId: string): Promise<boolean> {
  const rows = await tx.insert(kbSpaceDistributions).values({ spaceId }).onConflictDoNothing().returning({ spaceId: kbSpaceDistributions.spaceId });
  return rows.length > 0;
}

/** Статьи пространства с модулем и без раздела в раздел своего модуля. Возвращает число перенесённых. */
export async function placeByModuleTx(tx: Tx, spaceId: string): Promise<number> {
  const rows = await tx.execute<{ article_id: string }>(sql`
    update hdk_articles a set section_id = app.kb_module_section(a.space_id, a.module_id)
     where a.space_id = ${spaceId}::uuid and a.section_id is null and a.module_id is not null
       and app.kb_module_section(a.space_id, a.module_id) is not null
    returning a.article_id`);
  return rows.rows.length;
}
