import 'server-only';
import { and, asc, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { LOCALES } from '@/i18n/locales';
import type { CdnPurger } from '@/modules/hdc/api';
import { kbCdnPurges } from '../schema';
import { absoluteUrl, publicArticlePath, publicFeedPath, publicHomePath, publicPrintPath, publicSectionPath } from '../urls';

// Модуль hdk, слой core: очередь сброса кеша Cloudflare для открытой справки (веха K3, задача Г1; решение 11 плана K3,
// решение 0233). Строки кладут триггеры базы (миграция 0194) в транзакции изменения; здесь адреса строки и порция
// задачи kb.cdn_purge. Адреса строит только urls.ts: адрес входит в ключ кеша.

/** На пятой неудаче строка брошена, дежурные получают сигнал (hdk_cdn_purges_c4). */
export const CDN_PURGE_ATTEMPTS = 5;
/** Сколько хранятся сброшенные строки и брошенные строки (разбор сбоев). */
const DONE_KEEP_DAYS = 7;
const FAILED_KEEP_DAYS = 30;

export type CdnPurgeRow = {
  kind: 'article' | 'section' | 'home';
  articleNumber: number | null;
  slug: string | null;
  sectionNumber: number | null;
  sectionSlug: string | null;
};

/**
 * Полные адреса строки очереди. Статья: страница и печать на всех языках (запасной язык показывает копию с её slug и
 * там), главная и лента всех языков. Раздел: страница на всех языках (название на запасном языке берёт его slug) и
 * главная. Главная: главная всех языков. Адреса без slug (номер) отвечают перенаправлением, его кеш не хранит.
 */
export function purgeUrlsOf(row: CdnPurgeRow, base: string): string[] {
  const paths: string[] = [];
  if (row.kind === 'article' && row.articleNumber !== null && row.slug !== null)
    for (const locale of LOCALES) paths.push(publicArticlePath(locale, row.articleNumber, row.slug), publicPrintPath(locale, row.articleNumber, row.slug));
  if (row.kind === 'section' && row.sectionNumber !== null && row.sectionSlug !== null)
    for (const locale of LOCALES) paths.push(publicSectionPath(locale, row.sectionNumber, row.sectionSlug));
  for (const locale of LOCALES) paths.push(publicHomePath(locale));
  if (row.kind === 'article') for (const locale of LOCALES) paths.push(publicFeedPath(locale));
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
  const urls = [...new Set(rows.flatMap((row) => purgeUrlsOf(row, base)))];
  const result = await purger.purge(urls);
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
