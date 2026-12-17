import 'server-only';
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { READER_TYPES } from '../pref';
import { kbPublished } from '../schema';
import { publicArticlePath, publicReleasePath, publicSectionPath } from '../urls';

export type DiscoveryPage = { key: string; locale: Locale; path: string; title: string; modified?: Date };

/**
 * Пространства в карте сайта и llms.txt (EXT1-4d, решение 0347): only, только справка партнёров; except, общая справка без
 * отдельных справок. Не задано: все открытые копии, как раньше.
 */
export type SpaceScope = { only?: readonly string[]; except?: readonly string[] };

export function copyScope(scope: SpaceScope | undefined) {
  return and(
    scope?.only ? inArray(kbPublished.spaceId, [...scope.only]) : undefined,
    scope?.except && scope.except.length > 0 ? notInArray(kbPublished.spaceId, [...scope.except]) : undefined,
  );
}

function sqlScope(scope: SpaceScope | undefined) {
  const only = scope?.only ? sql` and p.space_id = any(${sql.param([...scope.only])}::uuid[])` : sql``;
  const except = scope?.except && scope.except.length > 0 ? sql` and not (p.space_id = any(${sql.param([...scope.except])}::uuid[]))` : sql``;
  return sql`${only}${except}`;
}

export async function articleLocationsTx(tx: Tx, number?: number, scope?: SpaceScope): Promise<DiscoveryPage[]> {
  const rows = await tx.select({
    number: kbPublished.articleNumber, locale: kbPublished.locale, slug: kbPublished.slug,
    title: kbPublished.title, modified: kbPublished.publishedOn,
  }).from(kbPublished).where(and(eq(kbPublished.audience, 'public'), eq(kbPublished.isMachine, false),
    inArray(kbPublished.type, [...READER_TYPES]), number === undefined ? undefined : eq(kbPublished.articleNumber, number), copyScope(scope)))
    .orderBy(asc(kbPublished.articleNumber), asc(kbPublished.locale));
  return rows.map(row => ({ key: 'article-' + row.number, locale: row.locale, path: publicArticlePath(row.locale, row.number, row.slug), title: row.title, modified: row.modified }));
}

/**
 * Открытые статьи для llms.txt и llms-full.txt (план IMP2, решение 9): те же копии, что в карте сайта (для всех, без
 * машинного перевода, виды для чтения), с "Коротко" и документом. Видимость задают политики hdk_published посетителя.
 */
export async function llmsCopiesTx(tx: Tx, scope?: SpaceScope) {
  return tx.select({
    number: kbPublished.articleNumber, locale: kbPublished.locale, slug: kbPublished.slug, title: kbPublished.title,
    summary: kbPublished.summary, doc: kbPublished.doc, productVersion: kbPublished.productVersion, publishedOn: kbPublished.publishedOn,
  }).from(kbPublished).where(and(eq(kbPublished.audience, 'public'), eq(kbPublished.isMachine, false), inArray(kbPublished.type, [...READER_TYPES]), copyScope(scope)))
    .orderBy(asc(kbPublished.articleNumber), asc(kbPublished.locale));
}

/** Only named sections with a confirmed public article in this language in their subtree. */
export async function sectionLocationsTx(tx: Tx, number?: number, scope?: SpaceScope): Promise<DiscoveryPage[]> {
  const { rows } = await tx.execute<{ number: number; locale: Locale; slug: string; title: string }>(sql`
    with recursive visible(section_id, locale) as (
      select distinct s.section_id, p.locale from hdk_published p
      join hdk_sections s on s.section_id = p.section_key and s.space_id = p.space_id
      where p.audience = 'public' and not p.is_machine and p.type = any(${sql.param([...READER_TYPES])}::text[])${sqlScope(scope)}
      union
      select s.parent_id, v.locale from visible v join hdk_sections s using (section_id) where s.parent_id is not null
    )
    select s.number::float8 as number, t.locale, t.slug, t.name as title
    from visible v join hdk_sections s using (section_id)
    join hdk_section_translations t on t.section_id = s.section_id and t.locale = v.locale
    ${number === undefined ? sql`` : sql`where s.number = ${number}`}
    order by s.number, t.locale`);
  return rows.map(row => ({ key: 'section-' + row.number, locale: row.locale, title: row.title, path: publicSectionPath(row.locale, row.number, row.slug) }));
}

// Only releases open to everyone: the filter does not rely on the actor's rights, as for articles and sections (0256).
export async function releaseLocationsTx(tx: Tx, version?: string): Promise<DiscoveryPage[]> {
  const { rows } = await tx.execute<{ version: string; locale: Locale; title: string; released: string }>(sql`
    select r.version, t.locale, t.title, r.released_at::text as released from hdk_releases r
    join hdk_release_translations t using (release_id)
    where r.status = 'published' and r.audience = 'public' and btrim(t.title) <> '' ${version === undefined ? sql`` : sql`and r.version = ${version}`}
    order by r.released_at, r.version, t.locale`);
  return rows.map(row => ({ key: 'release-' + row.version, locale: row.locale, title: row.title,
    path: publicReleasePath(row.locale, row.version), modified: new Date(row.released) }));
}
