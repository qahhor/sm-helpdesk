import 'server-only';
import { searchText } from '@/db/search';
import { and, asc, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { env } from '@/env';
import type { Locale } from '@/i18n/locales';
import type { ExtractedLink } from '../link-extract';
import { KB_AUDIENCES, type KbAudience, type LinkKind, type LinkState } from '../pref';
import { kbArticles, kbArticleTranslations, kbArticleVersions, kbLinkChecks, kbLinkSweeps, kbPublished } from '../schema';

// Модуль hdk, слой core: итоги проверки ссылок внутри withActor (веха K5, задача 12; UX-W-19, решение 18 плана K5).
// Пишет только система (политики миграции 0234), читает сотрудник с уровнем 1 в пространстве статьи. Внутренние ссылки
// сверяются здесь же по базе: статья действует и её копия видна читателям статьи со ссылкой.

export type LinkCheckRow = {
  blockId: string;
  url: string;
  kind: LinkKind;
  state: LinkState;
  httpStatus: number | null;
  locationHost: string | null;
  failCount: number;
  checkedOn: Date;
};

export type LinkResult = Omit<LinkCheckRow, 'checkedOn'>;

const rank = (audience: KbAudience) => KB_AUDIENCES.indexOf(audience);

/** Узлы самого портала (HUB_URL): полный адрес статьи на них считается внутренней ссылкой. */
export function portalHosts(): string[] {
  try {
    return [new URL(env.HUB_URL).hostname.toLowerCase()];
  } catch {
    return [];
  }
}

/**
 * Какие аудитории копии видят читатели ссылки: аудитория статьи со ссылкой (копия не уже статьи) и зона адреса
 * (/kb/a/ открытая справка: только public; /help/a/ кабинет клиента: clients и public). Блок "ссылка на статью" зоны не
 * задаёт: отрисовка ведёт читателя туда, где он читает.
 */
export function audiencesFor(source: KbAudience, href: string): KbAudience[] {
  const zone: KbAudience = /^(?:https?:\/\/[^/]+)?\/(?:(?:ru|uz|en)\/)?kb\/a\//.test(href) ? 'public' : /\/help\/a\//.test(href) ? 'clients' : 'internal';
  const floor = Math.max(rank(source), rank(zone));
  return KB_AUDIENCES.filter((audience) => rank(audience) >= floor);
}

/** Аудитории действующих копий статей по номерам (любой язык): то, что видно актору транзакции. */
export async function copyAudiencesTx(tx: Tx, numbers: readonly number[]): Promise<Map<number, Set<KbAudience>>> {
  const out = new Map<number, Set<KbAudience>>();
  if (numbers.length === 0) return out;
  const rows = await tx
    .select({ number: kbPublished.articleNumber, audience: kbPublished.audience })
    .from(kbPublished)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbPublished.articleId))
    .where(and(inArray(kbPublished.articleNumber, [...new Set(numbers)]), eq(kbArticles.status, 'active')));
  for (const row of rows) {
    const set = out.get(row.number) ?? new Set<KbAudience>();
    set.add(row.audience);
    out.set(row.number, set);
  }
  return out;
}

/** Действует ли внутренняя ссылка для читателей статьи с аудиторией source. */
export function internalLinkOk(link: ExtractedLink, source: KbAudience, copies: ReadonlyMap<number, ReadonlySet<KbAudience>>): boolean {
  if (link.articleNumber === null) return false;
  const have = copies.get(link.articleNumber);
  return have !== undefined && audiencesFor(source, link.href).some((audience) => have.has(audience));
}

export type VersionForCheck = { versionId: string; articleId: string; locale: Locale; doc: unknown; audience: KbAudience; status: string };

/** Версия и статья для проверки; нет такой: null. */
export async function versionForCheckTx(tx: Tx, versionId: string): Promise<VersionForCheck | null> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId, articleId: kbArticleVersions.articleId, locale: kbArticleVersions.locale, doc: kbArticleVersions.doc, audience: kbArticles.audience, status: kbArticles.status })
    .from(kbArticleVersions)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbArticleVersions.articleId))
    .where(eq(kbArticleVersions.versionId, versionId))
    .limit(1);
  return row ?? null;
}

/** Прежние итоги версии по ключу "блок, адрес": для счёта неудач подряд. */
export async function priorResultsTx(tx: Tx, versionId: string): Promise<Map<string, LinkCheckRow>> {
  const rows = await linkRowsTx(tx, versionId);
  return new Map(rows.map((row) => [`${row.blockId}\n${row.url}`, row]));
}

const rowColumns = {
  blockId: kbLinkChecks.blockId,
  url: kbLinkChecks.url,
  kind: kbLinkChecks.kind,
  state: kbLinkChecks.state,
  httpStatus: kbLinkChecks.httpStatus,
  locationHost: kbLinkChecks.locationHost,
  failCount: kbLinkChecks.failCount,
  checkedOn: kbLinkChecks.checkedOn,
};

/** Итоги версии по порядку блоков и адресов. */
export async function linkRowsTx(tx: Tx, versionId: string): Promise<LinkCheckRow[]> {
  return tx.select(rowColumns).from(kbLinkChecks).where(eq(kbLinkChecks.versionId, versionId)).orderBy(asc(kbLinkChecks.blockId), asc(kbLinkChecks.url));
}

/** Записывает итоги проверки версии одним разом; строки ссылок, которых в версии больше нет, удаляются. */
export async function saveLinkResultsTx(tx: Tx, version: Pick<VersionForCheck, 'versionId' | 'articleId' | 'locale'>, results: readonly LinkResult[]): Promise<void> {
  const keys = results.map((r) => `${r.blockId}\n${r.url}`);
  await tx
    .delete(kbLinkChecks)
    .where(and(eq(kbLinkChecks.versionId, version.versionId), keys.length > 0 ? notInArray(sql`${kbLinkChecks.blockId} || chr(10) || ${kbLinkChecks.url}`, keys) : sql`true`));
  if (results.length === 0) return;
  await tx
    .insert(kbLinkChecks)
    .values(results.map((r) => ({ ...r, articleId: version.articleId, locale: version.locale, versionId: version.versionId, checkedOn: sql`now()` })))
    .onConflictDoUpdate({
      target: [kbLinkChecks.versionId, kbLinkChecks.blockId, kbLinkChecks.url],
      set: {
        kind: sql`excluded.kind`,
        state: sql`excluded.state`,
        httpStatus: sql`excluded.http_status`,
        locationHost: sql`excluded.location_host`,
        failCount: sql`excluded.fail_count`,
        checkedOn: sql`excluded.checked_on`,
      },
    });
}

/**
 * Опубликованные версии для ночного обхода: дольше всего не обходившиеся первыми (никогда не обходившиеся раньше всех),
 * затем по времени публикации. Время обхода это отметка hdk_link_sweeps (пишется и при нуле ссылок, решение 0244,
 * B-I3) или последний итог ссылки версии (проверка по кнопке), что позже. Только действующие статьи баз вне архива.
 */
export async function nightlyVersionsTx(tx: Tx, limit: number): Promise<string[]> {
  const rows = await tx.execute<{ version_id: string }>(sql`
    select p.version_id::text
      from hdk_published p
      join hdk_articles a on a.article_id = p.article_id and a.status = 'active' and a.space_id <> all ((select app.kb_archived_spaces())::uuid[])
      left join hdk_link_sweeps s on s.version_id = p.version_id
      left join lateral (select max(c.checked_on) as last from hdk_link_checks c where c.version_id = p.version_id) c on true
     order by greatest(s.swept_on, c.last) asc nulls first, p.published_on asc, p.version_id
     limit ${limit}`);
  return rows.rows.map((row) => row.version_id);
}

/** Отметка ночного обхода версии: пройдена сейчас (в том числе без ссылок или со сбоем). */
export async function markSweptTx(tx: Tx, versionId: string): Promise<void> {
  await tx
    .insert(kbLinkSweeps)
    .values({ versionId, sweptOn: sql`now()` })
    .onConflictDoUpdate({ target: kbLinkSweeps.versionId, set: { sweptOn: sql`now()` } });
}

/** Плохие итоги внешних ссылок статьи (последняя проверка каждого адреса любой версии) среди адресов urls. */
export async function badExternalUrlsTx(tx: Tx, articleId: string, urls: readonly string[]): Promise<Set<string>> {
  if (urls.length === 0) return new Set();
  const rows = await tx.execute<{ url: string; state: LinkState }>(sql`
    select distinct on (c.url) c.url, c.state
      from hdk_link_checks c
     where c.article_id = ${articleId}::uuid and c.kind = 'external' and c.url = any(${sql.param([...new Set(urls)])}::text[])
     order by c.url, c.checked_on desc`);
  return new Set(rows.rows.filter((row) => row.state === 'broken' || row.state === 'redirect' || row.state === 'blocked').map((row) => row.url));
}

export type BrokenLinkRow = LinkCheckRow & { number: number; title: string; locale: Locale };

/** Нерабочие ссылки опубликованных версий, видимых актору: новые первыми, до limit. */
export async function brokenLinksTx(tx: Tx, input: { q?: string; spaceId?: string; limit: number }): Promise<BrokenLinkRow[]> {
  return tx
    .select({ ...rowColumns, number: kbArticles.number, title: kbArticleVersions.title, locale: kbLinkChecks.locale })
    .from(kbLinkChecks)
    .innerJoin(kbArticleTranslations, and(eq(kbArticleTranslations.articleId, kbLinkChecks.articleId), eq(kbArticleTranslations.publishedVersionId, kbLinkChecks.versionId)))
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbLinkChecks.articleId))
    .innerJoin(kbArticleVersions, eq(kbArticleVersions.versionId, kbLinkChecks.versionId))
    .where(and(input.q ? searchText(sql`concat_ws(' ',${kbArticles.number},${kbArticleVersions.title},${kbLinkChecks.url},${kbLinkChecks.locale})`,input.q) : undefined,
      inArray(kbLinkChecks.state, ['broken', 'redirect', 'blocked']), eq(kbArticles.status, 'active'), input.spaceId ? eq(kbArticles.spaceId, input.spaceId) : sql`true`))
    .orderBy(desc(kbLinkChecks.checkedOn), asc(kbArticles.number))
    .limit(input.limit);
}
