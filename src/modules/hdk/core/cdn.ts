import 'server-only';
import { and, asc, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { LOCALES } from '@/i18n/locales';
import type { PurgeResult } from '@/modules/hdc/api';
import { kbCdnPurges } from '../schema';
import { absoluteUrl, publicArticlePath, publicFeedPath, publicHomePath, publicLlmsFullPath, publicLlmsPath, publicPrintPath, publicReleaseFeedPath, publicReleasePath, publicReleasesPath, publicSectionPath, publicSiteLlmsPath, publicSitePath } from '../urls';
import { shortSitePath, siteBaseUrl } from '../site-address';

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

/** Взятая порция очереди: строки и их адреса без повторов. */
export type PurgeBatch = { rows: { purgeId: string; attempts: number }[]; urls: string[] };

/**
 * Взять порцию очереди: до limit ждущих строк по порядку появления (строки, занятые другим процессом, пропускаются) и
 * их адреса без повторов. Старые обработанные строки удаляются. Вызов CdnPurger идёт после фиксации этой транзакции, а
 * итог пишет finishPurgesTx: соединение пула не держится на время запроса к Cloudflare (план HDK2, М26). Сброс
 * адреса повторяем без вреда, поэтому сбой процесса между транзакциями только повторит строки в следующую минуту.
 */
export async function takePurgesTx(tx: Tx, limit: number, base: string, now: Date = new Date()): Promise<PurgeBatch | null> {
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
  if (rows.length === 0) return null;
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
  // llms.txt отдельной справки перечисляет статьи и разделы её пространства (HDK1 Б7): сбрасываются только справки
  // пространств этих статей и разделов, а не все (план HDK2, М26).
  const sections = rows.flatMap((row) => row.kind === 'section' && row.sectionNumber !== null ? [row.sectionNumber] : []);
  if (numbers.length > 0 || sections.length > 0) {
    const sites = await tx.execute<{ code: string; domain: string | null; space_id: string }>(sql`
      select distinct s.code, s.space_id, case when s.domain_status = 'active' then s.domain end as domain from hdk_help_sites s
       where s.space_id in (select a.space_id from hdk_articles a where a.number = any(${sql.param(numbers)}::bigint[])
                            union select x.space_id from hdk_sections x where x.number = any(${sql.param(sections)}::bigint[]))`);
    // Главная отдельной справки показывает разделы и "Популярное" (пропуск найден планом HDK3, Д6). У базы со своим
    // доменом те же страницы лежат в кеше ещё и под коротким адресом домена.
    for (const { code, domain } of sites.rows) {
      const own = new Set<string>([absoluteUrl(base, publicSiteLlmsPath(code)), ...LOCALES.map((locale) => absoluteUrl(base, publicSitePath(locale, code)))]);
      for (const url of own) urls.add(url);
      if (!domain) continue;
      const site = siteBaseUrl(base, domain);
      for (const url of urls) if (url.startsWith(absoluteUrl(base, '/')) && !/\/kb\/feed\.xml$|\/llms(?:-full)?\.txt$/.test(url)) urls.add(absoluteUrl(site, shortSitePath(url.slice(absoluteUrl(base, '/').length - 1), { code, portal: site })));
      for (const path of ['/llms.txt', '/sitemap.xml', ...LOCALES.map(publicFeedPath)]) urls.add(absoluteUrl(site, path));
    }
  }
  return { rows: rows.map((row) => ({ purgeId: row.purgeId, attempts: row.attempts })), urls: [...urls] };
}

/**
 * Итог порции. Успех: строки сброшены. Временный сбой: попытка учтена, на пятой строка брошена. Сбой без повтора
 * (неверный токен, отказ API): строки брошены сразу. Брошенные считает gaveUp, сигнал дежурным поднимает задача.
 */
export async function finishPurgesTx(tx: Tx, batch: PurgeBatch, result: PurgeResult, now: Date = new Date()): Promise<DrainResult> {
  const { rows } = batch;
  const ids = rows.map((row) => row.purgeId);
  if (result.ok) {
    await tx.update(kbCdnPurges).set({ doneOn: now }).where(and(inArray(kbCdnPurges.purgeId, ids), isNull(kbCdnPurges.doneOn)));
    return { taken: rows.length, purged: result.purged, failed: 0, gaveUp: 0 };
  }
  const last = result.retryable ? rows.filter((row) => row.attempts + 1 >= CDN_PURGE_ATTEMPTS) : rows;
  await tx
    .update(kbCdnPurges)
    .set({ attempts: sql`least(${kbCdnPurges.attempts} + 1, ${CDN_PURGE_ATTEMPTS})` })
    .where(and(inArray(kbCdnPurges.purgeId, ids), isNull(kbCdnPurges.doneOn)));
  if (last.length > 0)
    await tx
      .update(kbCdnPurges)
      .set({ failedOn: now })
      .where(and(inArray(kbCdnPurges.purgeId, last.map((row) => row.purgeId)), isNull(kbCdnPurges.doneOn)));
  return { taken: rows.length, purged: 0, failed: rows.length, gaveUp: last.length };
}
