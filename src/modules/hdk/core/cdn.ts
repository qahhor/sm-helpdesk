import 'server-only';
import { and, asc, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { LOCALES } from '@/i18n/locales';
import type { CdnPurger } from '@/modules/hdc/api';
import { kbCdnPurges, kbHelpSites } from '../schema';
import { absoluteUrl, publicArticlePath, publicFeedPath, publicHomePath, publicLlmsFullPath, publicLlmsPath, publicPrintPath, publicReleaseFeedPath, publicReleasePath, publicReleasesPath, publicSectionPath, publicSiteLlmsPath } from '../urls';

// Модуль hdk, слой core: очередь сброса кеша Cloudflare для открытой справки (веха K3, задача Г1; решение 11 плана K3,
// решение 0233). Строки кладут триггеры базы (миграция 0194) в транзакции изменения; здесь адреса строки и порция
// задачи kb.cdn_purge. Адреса строит только urls.ts: адрес входит в ключ кеша.

/** На пятой неудаче строка брошена, дежурные получают сигнал (hdk_cdn_purges_c4). */
export const CDN_PURGE_ATTEMPTS = 5;
/** Сколько хранятся сброшенные строки и брошенные строки (разбор сбоев). */
const DONE_KEEP_DAYS = 7;
const FAILED_KEEP_DAYS = 30;

export type CdnPurgeRow = {
  kind: 'article' | 'section' | 'home' | 'release';
  releaseVersion: string | null;
  articleNumber: number | null;
  slug: string | null;
  sectionNumber: number | null;
  sectionSlug: string | null;
};

/**
 * Полные адреса строки очереди. Статья: страница и печать на всех языках (запасной язык показывает копию с её slug и
 * там), главная и лента всех языков. Раздел: страница на всех языках (название на запасном языке берёт его slug) и
 * главная. Главная: главная всех языков. Адреса без slug (номер) отвечают перенаправлением, его кеш не хранит.
 * llms.txt перечисляет разделы и статьи, llms-full.txt несёт текст статей: оба в кеше Cloudflare, поэтому статья
 * сбрасывает оба, раздел только llms.txt (HDK1 Б7, решение 0513; ТЗ 18.10 п. 6).
 */
export function purgeUrlsOf(row: CdnPurgeRow, base: string): string[] {
  const paths: string[] = [];
  if (row.kind === 'release' && row.releaseVersion !== null) {
    for (const locale of LOCALES) paths.push(publicReleasesPath(locale), publicReleasePath(locale, row.releaseVersion), publicReleaseFeedPath(locale));
    return paths.map((path) => absoluteUrl(base, path));
  }
  if (row.kind === 'article' && row.articleNumber !== null && row.slug !== null)
    for (const locale of LOCALES) paths.push(publicArticlePath(locale, row.articleNumber, row.slug), publicPrintPath(locale, row.articleNumber, row.slug));
  if (row.kind === 'section' && row.sectionNumber !== null && row.sectionSlug !== null)
    for (const locale of LOCALES) paths.push(publicSectionPath(locale, row.sectionNumber, row.sectionSlug));
  for (const locale of LOCALES) paths.push(publicHomePath(locale));
  if (row.kind === 'article') for (const locale of LOCALES) paths.push(publicFeedPath(locale));
  if (row.kind === 'article' || row.kind === 'section') paths.push(publicLlmsPath());
  if (row.kind === 'article') paths.push(publicLlmsFullPath());
  return [...new Set(paths.map((path) => absoluteUrl(base, path)))];
}

export type DrainResult = { taken: number; purged: number; failed: number; gaveUp: number };

/**
 * Одна порция очереди: до limit ждущих строк по порядку появления (строки, занятые другим процессом, пропускаются),
 * один вызов CdnPurger на все их адреса без повторов. Успех: строки сброшены. Временный сбой: попытка учтена, на пятой
 * строка брошена. Сбой без повтора (неверный токен, отказ API): строки брошены сразу. Брошенные считает gaveUp, сигнал
 * дежурным поднимает задача. Строки держатся заблокированными до конца транзакции: вызов идёт внутри неё, поэтому
 * сбой процесса посреди вызова оставляет строки ждущими. Старые обработанные строки удаляются.
 */
export async function drainPurgesTx(tx: Tx, purger: CdnPurger, limit: number, base: string, now: Date = new Date()): Promise<DrainResult> {
  const rows = await tx
    .select({
      purgeId: kbCdnPurges.purgeId,
      kind: kbCdnPurges.kind,
      releaseVersion: kbCdnPurges.releaseVersion,
      articleNumber: kbCdnPurges.articleNumber,
      slug: kbCdnPurges.slug,
      sectionNumber: kbCdnPurges.sectionNumber,
      sectionSlug: kbCdnPurges.sectionSlug,
      attempts: kbCdnPurges.attempts,
    })
    .from(kbCdnPurges)
    .where(and(isNull(kbCdnPurges.doneOn), isNull(kbCdnPurges.failedOn)))
    .orderBy(asc(kbCdnPurges.createdOn))
    .limit(limit)
    .for('update', { skipLocked: true });
  await tx
    .delete(kbCdnPurges)
    .where(
      or(
        lt(kbCdnPurges.doneOn, new Date(now.getTime() - DONE_KEEP_DAYS * 86_400_000)),
        lt(kbCdnPurges.failedOn, new Date(now.getTime() - FAILED_KEEP_DAYS * 86_400_000)),
      ),
    );
  if (rows.length === 0) return { taken: 0, purged: 0, failed: 0, gaveUp: 0 };
  const ids = rows.map((row) => row.purgeId);
  const urls = new Set(rows.flatMap((row) => purgeUrlsOf(row, base)));
  // В HTML версии есть заголовки и адреса связанных публичных статей. Снимаем прежние ссылки, в том числе после архива статьи.
  const numbers = rows.flatMap((row) => row.kind === 'article' && row.articleNumber !== null ? [row.articleNumber] : []);
  if (numbers.length) {
    // The HTML of every published translation names its counterparts in hreflang.
    const siblings = await tx.execute<{ number: number; slug: string; locale: (typeof LOCALES)[number] }>(sql`
      select article_number::float8 as number, slug, locale from hdk_published
      where audience = 'public' and article_number = any(${sql.param(numbers)}::bigint[])`);
    for (const copy of siblings.rows) urls.add(absoluteUrl(base, publicArticlePath(copy.locale, copy.number, copy.slug)));
    const linked = await tx.execute<{ version: string }>(sql`select distinct r.version from hdk_releases r
      join hdk_release_items i using (release_id) join hdk_articles a on a.article_id = i.article_id
      where r.status = 'published' and r.audience = 'public' and a.number = any(${sql.param(numbers)}::bigint[])`);
    for (const { version } of linked.rows) for (const locale of LOCALES) urls.add(absoluteUrl(base, publicReleasePath(locale, version)));
  }
  // llms.txt отдельных справок тоже перечисляет их статьи и разделы (HDK1 Б7).
  if (rows.some((row) => row.kind === 'article' || row.kind === 'section')) {
    const sites = await tx.select({ code: kbHelpSites.code }).from(kbHelpSites);
    for (const { code } of sites) urls.add(absoluteUrl(base, publicSiteLlmsPath(code)));
  }
  const result = await purger.purge([...urls]);
  if (result.ok) {
    await tx.update(kbCdnPurges).set({ doneOn: now }).where(inArray(kbCdnPurges.purgeId, ids));
    return { taken: rows.length, purged: result.purged, failed: 0, gaveUp: 0 };
  }
  const last = result.retryable ? rows.filter((row) => row.attempts + 1 >= CDN_PURGE_ATTEMPTS) : rows;
  await tx
    .update(kbCdnPurges)
    .set({ attempts: sql`least(${kbCdnPurges.attempts} + 1, ${CDN_PURGE_ATTEMPTS})` })
    .where(inArray(kbCdnPurges.purgeId, ids));
  if (last.length > 0)
    await tx
      .update(kbCdnPurges)
      .set({ failedOn: now })
      .where(inArray(kbCdnPurges.purgeId, last.map((row) => row.purgeId)));
  return { taken: rows.length, purged: 0, failed: rows.length, gaveUp: last.length };
}
