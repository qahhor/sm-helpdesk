import 'server-only';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { SiteDomainStatus, SiteFooterLink, SiteHomeBlock } from '../pref';
import { type HelpSiteAccent, kbHelpSites, kbSpaces } from '../schema';

// Модуль hdk, слой core: отдельные справки (план EXT1-4, шаг 4d, KX-2; миграция 0327, решение 0347). Справка это
// открытое пространство со своим адресом главной и цветом полосы. Что актору видно, решают политики 0327: посетитель и
// клиент видят справку, если видят её пространство; менять может только менеджер пространства (уровень 5).

export type HelpSiteRow = {
  siteId: string; spaceId: string; spaceCode: string; code: string; accent: HelpSiteAccent;
  /** План HDK3, Д2 и Д3 (миграция 0618). */
  domain: string | null; domainStatus: SiteDomainStatus | null; domainCheckedOn: Date | null; homeBlocks: SiteHomeBlock[]; footerLinks: SiteFooterLink[];
};
/** Домен, на который уже ведут адреса: пока он не проверен, главным остаётся адрес портала. */
export const activeDomain = (site: Pick<HelpSiteRow, 'domain' | 'domainStatus'>): string | null => (site.domainStatus === 'active' ? site.domain : null);

const siteColumns = { siteId: kbHelpSites.siteId, spaceId: kbHelpSites.spaceId, spaceCode: kbSpaces.code, code: kbHelpSites.code, accent: kbHelpSites.accent,
  domain: kbHelpSites.domain, domainStatus: kbHelpSites.domainStatus, domainCheckedOn: kbHelpSites.domainCheckedOn, homeBlocks: kbHelpSites.homeBlocks, footerLinks: kbHelpSites.footerLinks };

/** Видимые актору справки по порядку пространств. live: без баз в архиве, для системы (политики архива её не ограничивают). */
export async function helpSitesTx(tx: Tx, opts: { live?: boolean } = {}): Promise<HelpSiteRow[]> {
  return tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(opts.live ? isNull(kbSpaces.archivedOn) : undefined).orderBy(asc(kbSpaces.position), asc(kbHelpSites.code));
}

/** Справка по адресу, если она видна актору. */
export async function helpSiteByCodeTx(tx: Tx, code: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbHelpSites.code, code)).limit(1);
  return row ?? null;
}

/** Сайт базы по его домену, если база видна актору. Состояние домена не важно: по нему его и проверяют. */
export async function helpSiteByDomainTx(tx: Tx, domain: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbHelpSites.domain, domain)).limit(1);
  return row ?? null;
}

/** Домен сайта и его состояние; null снимает домен. Права проверяет политика (уровень 5). */
export async function setSiteDomainTx(tx: Tx, siteId: string, value: { domain: string | null; status: SiteDomainStatus | null; checked: boolean }): Promise<void> {
  await tx.update(kbHelpSites).set({ domain: value.domain, domainStatus: value.status, domainCheckedOn: value.checked ? new Date() : null }).where(eq(kbHelpSites.siteId, siteId));
}

/** Справка пространства (по коду пространства), если она есть и видна актору. */
export async function helpSiteOfSpaceCodeTx(tx: Tx, spaceCode: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(eq(kbSpaces.code, spaceCode)).limit(1);
  return row ?? null;
}

/** Справка по идентификатору (профиль чата сайта читает система). Базы в архиве нет: система политик архива не проходит. */
export async function helpSiteByIdTx(tx: Tx, siteId: string): Promise<HelpSiteRow | null> {
  const [row] = await tx.select(siteColumns).from(kbHelpSites).innerJoin(kbSpaces, eq(kbSpaces.spaceId, kbHelpSites.spaceId)).where(and(eq(kbHelpSites.siteId, siteId), isNull(kbSpaces.archivedOn))).limit(1);
  return row ?? null;
}

/** Завести или изменить справку пространства. Возвращает прежнее значение для журнала (null: справки не было). */
export async function upsertHelpSiteTx(tx: Tx, spaceId: string, input: { code: string; accent: HelpSiteAccent; homeBlocks?: SiteHomeBlock[]; footerLinks?: SiteFooterLink[] }): Promise<{ siteId: string; before: { code: string; accent: HelpSiteAccent } | null }> {
  const [before] = await tx.select({ siteId: kbHelpSites.siteId, code: kbHelpSites.code, accent: kbHelpSites.accent }).from(kbHelpSites).where(eq(kbHelpSites.spaceId, spaceId)).for('update');
  if (before) {
    await tx.update(kbHelpSites).set(input).where(eq(kbHelpSites.siteId, before.siteId));
    return { siteId: before.siteId, before: { code: before.code, accent: before.accent } };
  }
  const [row] = await tx.insert(kbHelpSites).values({ spaceId, ...input }).returning({ siteId: kbHelpSites.siteId });
  return { siteId: row!.siteId, before: null };
}

/** Убрать справку пространства: статьи возвращаются в общую справку. Возвращает убранную строку. */
export async function deleteHelpSiteTx(tx: Tx, spaceId: string): Promise<{ siteId: string; code: string } | null> {
  const [row] = await tx.delete(kbHelpSites).where(eq(kbHelpSites.spaceId, spaceId)).returning({ siteId: kbHelpSites.siteId, code: kbHelpSites.code });
  return row ?? null;
}
