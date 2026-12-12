import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { READER_TYPES } from '../pref';
import { type HelpSiteAccent, kbHelpSites, kbPublished, kbSpaces } from '../schema';

// Модуль hdk, слой core: отдельные справки (план EXT1-4, шаг 4d, KX-2; миграция 0327, решение 0347). Справка это
// открытое пространство со своим адресом главной и цветом полосы. Что актору видно, решают политики 0327: посетитель и
// клиент видят справку, если видят её пространство; менять может только менеджер пространства (уровень 5).

export type HelpSiteRow = { siteId: string; spaceId: string; spaceCode: string; code: string; accent: HelpSiteAccent };

const siteColumns = { siteId: kbHelpSites.siteId, spaceId: kbHelpSites.spaceId, spaceCode: kbSpaces.code, code: kbHelpSites.code, accent: kbHelpSites.accent };

/** Видимые актору справки по порядку пространств. */
export async function helpSitesTx(tx: Tx): Promise<HelpSiteRow[]> {
  return tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).orderBy(asc(kbSpaces.position), asc(kbHelpSites.code));
}

/** Справка по адресу, если она видна актору. */
export async function helpSiteByCodeTx(tx: Tx, code: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbHelpSites.code, code)).limit(1);
  return row ?? null;
}

/** Справка пространства (по коду пространства), если она есть и видна актору. */
export async function helpSiteOfSpaceCodeTx(tx: Tx, spaceCode: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbSpaces.code, spaceCode)).limit(1);
  return row ?? null;
}

/** Справка по идентификатору (профиль чата сайта читает система). */
export async function helpSiteByIdTx(tx: Tx, siteId: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbHelpSites.siteId, siteId)).limit(1);
  return row ?? null;
}

/** Завести или изменить справку пространства. Возвращает прежнее значение для журнала (null: справки не было). */
export async function upsertHelpSiteTx(tx: Tx, spaceId: string, input: { code: string; accent: HelpSiteAccent }): Promise<{ siteId: string; before: { code: string; accent: HelpSiteAccent } | null }> {
  const [before] = await tx.select({ siteId: kbHelpSites.siteId, code: kbHelpSites.code, accent: kbHelpSites.accent }).from(kbHelpSites).where(eq(kbHelpSites.spaceId, spaceId)).for('update');
  if (before) {
    await tx.update(kbHelpSites).set({ code: input.code, accent: input.accent }).where(eq(kbHelpSites.siteId, before.siteId));
    return { siteId: before.siteId, before: { code: before.code, accent: before.accent } };
  }
  const [row] = await tx.insert(kbHelpSites).values({ spaceId, code: input.code, accent: input.accent }).returning({ siteId: kbHelpSites.siteId });
  return { siteId: row!.siteId, before: null };
}

/** Убрать справку пространства: статьи возвращаются в общую справку. Возвращает убранную строку. */
export async function deleteHelpSiteTx(tx: Tx, spaceId: string): Promise<{ siteId: string; code: string } | null> {
  const [row] = await tx.delete(kbHelpSites).where(eq(kbHelpSites.spaceId, spaceId)).returning({ siteId: kbHelpSites.siteId, code: kbHelpSites.code });
  return row ?? null;
}

/** Идентификаторы статей с видимой актору копией для чтения в этих пространствах ("Популярное" общей справки). */
export async function articleIdsInSpacesTx(tx: Tx, spaceIds: readonly string[]): Promise<Set<string>> {
  if (spaceIds.length === 0) return new Set();
  const rows = await tx
    .selectDistinct({ articleId: kbPublished.articleId })
    .from(kbPublished)
    .where(and(inArray(kbPublished.spaceId, [...spaceIds]), inArray(kbPublished.type, [...READER_TYPES])));
  return new Set(rows.map((row) => row.articleId));
}
