import 'server-only';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { ClientActor, StaffActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { assistantUseCounts } from '@/modules/hda/api/metrics';
import { CLEANUP_BATCH, CLEANUP_MAX_BATCHES, consumeRateLimit, ipRateKey, problemResponse, rateKey, readLimited, type StaffContext } from '@/modules/hdc/api';
import { logEvent } from '@/lib/log';
import { errorCodeOf, HdkError } from '../error';
import { cleanupMetricsDailyTx, dailyMetricsTx, dayStart, missingMetricsDaysTx, rollupMetricsDayTx, utcDay } from '../core/metrics-daily';
import { ARTICLE_NUMBER_MAX, ARTICLE_VIEW_ZONES, ARTICLE_VIEWS_KEEP_MONTHS, type ArticleViewZone, METRICS_BACKFILL_DAYS, METRICS_LIVE_DAYS, METRICS_ROLLUP_DAYS } from '../pref';
import { kbAnswers, kbArticles, kbArticleViews, kbDeflectionEvents, kbFeedback, kbPublished } from '../schema';
import { publicViewArticleId } from './public';

// Модуль hdk, слой api: просмотры статей и статьи, открытые из подсказки (веха K8, часть 2а, поток А; ТЗ KB-53; план
// K8-2, решения 2-5; решение 0259). Видимость статьи проверяет актор читателя (политики hdk_published), просмотр пишет
// система, как журнал поиска: пользователя, организации и адреса в строке нет. Сотрудник пишет зону agent, клиент
// cabinet или widget; зону public пишет только сигнал из браузера (публичная страница отдаётся из кеша), видимость
// статьи посетителю проверяет public.ts. Запись вспомогательная: сбой не мешает чтению статьи, функции не бросают.
// Журналом аудита не дублируется (решение 14 плана). Кеша нет.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.article_views', wide: 'cross' };
/** Статей, открытых из подсказки за сессию, не больше этого (ограничение hdk_deflection_events_c6). */
export const OPENED_PER_SESSION_MAX = 50;
/**
 * Просмотр одной статьи одним сотрудником или клиентом считается раз в 30 минут (независимая проверка K8-2): иначе
 * перерисовки редактора, переключатель периода и возвраты после действий накручивают просмотры. Ключ по хешу
 * пользователя и статьи, в строку просмотра пользователь не попадает.
 */
export const VIEW_PER_READER = { limit: 1, windowSec: 1800 };
/** Сигналов просмотра с одного адреса: 60 в час (решение 3 плана). */
export const VIEW_BEACON_PER_IP = { limit: 60, windowSec: 3600 };
/** Просмотр одной статьи с одного адреса считается раз в 30 минут (решение 3 плана). */
export const VIEW_BEACON_PER_ARTICLE = { limit: 1, windowSec: 1800 };
const BEACON_BODY_LIMIT = 512;
/** Поисковые роботы и проверки ссылок по известным признакам в заголовке User-Agent. */
const ROBOT = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|preview|headless|lighthouse|curl|wget|python-requests/i;

/** Какую зону пишет вид актора. Зону public пишет только сигнал открытой справки (handleArticleViewBeacon). */
const ZONES_OF: Record<'staff' | 'client', readonly ArticleViewZone[]> = { staff: ['agent'], client: ['cabinet', 'widget'] };

const viewInput = z.strictObject({
  number: z.int().positive().max(ARTICLE_NUMBER_MAX),
  locale: z.enum(LOCALES),
  zone: z.enum(ARTICLE_VIEW_ZONES),
  sessionId: z.uuid().optional(),
});
const beaconInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

/**
 * Записать просмотр статьи по номеру и языку показанной копии. Статья должна быть видна актору (копия в
 * hdk_published по его политикам), зона должна подходить виду актора. С sessionId (сессия подсказки из адреса ?s=)
 * клиент отмечает статью открытой из подсказки: только в своей сессии и только из показанных в ней. Иначе тихо.
 * Повтор того же читателя за 30 минут просмотром не считается, отметка открытия из подсказки ставится и тогда.
 */
export async function noteArticleView(actor: StaffActor | ClientActor, input: unknown): Promise<void> {
  const parsed = viewInput.safeParse(input);
  if (!parsed.success || !actor || !(actor.type in ZONES_OF)) return;
  const { number, locale, zone, sessionId } = parsed.data;
  if (!ZONES_OF[actor.type].includes(zone)) return;
  try {
    const [copy] = await withActor(actor, (tx) =>
      tx
        .select({ articleId: kbPublished.articleId })
        .from(kbPublished)
        .where(and(eq(kbPublished.articleNumber, number), eq(kbPublished.locale, locale)))
        .limit(1),
    );
    if (!copy) return;
    const counted = (await consumeRateLimit(rateKey(`kb-view:${zone}`, `${actor.userId}:${copy.articleId}`), VIEW_PER_READER)).allowed;
    await withActor(SYSTEM, async (tx) => {
      if (counted) await addViewTx(tx, copy.articleId, locale, zone);
      if (sessionId && actor.type === 'client') {
        const e = kbDeflectionEvents;
        await tx
          .update(e)
          .set({ openedArticleIds: sql`array_append(${e.openedArticleIds}, ${copy.articleId}::uuid)` })
          .where(
            and(
              eq(e.sessionId, sessionId),
              eq(e.userId, actor.userId),
              eq(e.orgId, actor.orgId),
              // Статья, открытая после создания обращения, "после чтения" не считается.
              sql`${e.outcome} <> 'ticket_created'`,
              sql`${copy.articleId}::uuid = any(${e.shownArticleIds})`,
              sql`not (${copy.articleId}::uuid = any(${e.openedArticleIds}))`,
              sql`cardinality(${e.openedArticleIds}) < ${OPENED_PER_SESSION_MAX}`,
            ),
          );
      }
    });
  } catch (error) {
    // Просмотр вспомогательный: сбой записи не должен мешать чтению, но виден в журнале (HDK1 К3).
    logEvent('warn', 'kb.view_record_failed', { code: errorCodeOf(error) });
  }
}

/** Просмотр в строку дня: новая строка или число плюс один. Только система. */
async function addViewTx(tx: Tx, articleId: string, locale: Locale, zone: ArticleViewZone): Promise<void> {
  await tx
    .insert(kbArticleViews)
    .values({ articleId, locale, zone, day: sql`(now() at time zone 'UTC')::date` })
    .onConflictDoUpdate({ target: [kbArticleViews.articleId, kbArticleViews.day, kbArticleViews.zone, kbArticleViews.locale], set: { count: sql`${kbArticleViews.count} + 1` } });
}

/**
 * Обработчик POST /api/kb/view: сигнал просмотра с публичной страницы справки (решение 3 плана, ответ владельца 1).
 * Сессию не читает. Тело JSON до 512 байт, схема Zod. Роботы, сверх 60 сигналов в час с адреса и повтор статьи с
 * адреса за 30 минут не считаются; адрес не хранится, ключ предела строится по его хешу. Ответ 204 одинаков для
 * засчитанного, незасчитанного и невидимого просмотра.
 */
export async function handleArticleViewBeacon(request: Request): Promise<Response> {
  if (request.method !== 'POST') return problemResponse(405, 'method_not_allowed', { Allow: 'POST' });
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (type !== 'application/json') return problemResponse(415, 'unsupported_media_type');
  const text = await readLimited(request, BEACON_BODY_LIMIT);
  if (text === null) return problemResponse(413, 'too_large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return problemResponse(400, 'invalid_json');
  }
  const parsed = beaconInput.safeParse(body);
  if (!parsed.success) return problemResponse(400, 'invalid_input');
  const done = new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
  if (ROBOT.test(request.headers.get('user-agent') ?? '')) return done;
  const perIp = await consumeRateLimit(ipRateKey('kb-view:ip', request.headers), VIEW_BEACON_PER_IP);
  if (!perIp.allowed) return done;
  const perArticle = await consumeRateLimit(ipRateKey(`kb-view:${parsed.data.number}`, request.headers), VIEW_BEACON_PER_ARTICLE);
  if (!perArticle.allowed) return done;
  try {
    const articleId = await publicViewArticleId(parsed.data);
    if (articleId) await withActor(SYSTEM, (tx) => addViewTx(tx, articleId, parsed.data.locale, 'public'));
  } catch (error) {
    // Просмотр вспомогательный: сбой записи не меняет ответ, но виден в журнале (HDK1 К3).
    logEvent('warn', 'kb.view_beacon_failed', { code: errorCodeOf(error) });
  }
  return done;
}

/**
 * Ночная очистка: просмотры старше 13 месяцев удаляются пачками, каждая своей транзакцией (план HDK2, М30). Ключ
 * таблицы составной, поэтому пачка выбирается по ctid. Только система.
 */
export async function cleanupArticleViews(system: SystemActor, now: Date = new Date()): Promise<number> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - ARTICLE_VIEWS_KEEP_MONTHS);
  const day = cutoff.toISOString().slice(0, 10);
  let total = 0;
  for (let n = 0; n < CLEANUP_MAX_BATCHES; n++) {
    const removed = await withActor(system, (tx) =>
      tx.execute(sql`delete from hdk_article_views where ctid = any(array(select ctid from hdk_article_views where day < ${day}::date limit ${CLEANUP_BATCH}))`),
    );
    const count = removed.rowCount ?? 0;
    total += count;
    if (count < CLEANUP_BATCH) break;
  }
  return total;
}

// --- Показатели за период (задача 4; решения 5-7 плана) ---

/** Периоды показателей в сутках; null: всё время. По умолчанию 30 (решение 7 плана). */
export const METRIC_PERIODS = [7, 30, 90] as const;
export type MetricPeriod = (typeof METRIC_PERIODS)[number] | null;
export const METRIC_PERIOD_DEFAULT: MetricPeriod = 30;
/** Статей в одном запросе показателей не больше этого: столько показывает список решений. */
export const METRICS_ARTICLES_MAX = 500;

export type ArticleMetrics = {
  views: number;
  ratingsUp: number;
  ratingsDown: number;
  /** Показы в подсказке: сессии формы, где статья была среди показанных. */
  shown: number;
  /** Сессии с исходом "Помогло" по этой статье. */
  helpedInSuggest: number;
  /** Сессии с исходом "Создано обращение", где статья была открыта из подсказки (решение 5 плана). */
  ticketsAfterReading: number;
  /** Ответы первой линии AI этой статьёй. */
  aiFirstLine: number;
  /** Ответы справки AI с этой статьёй. */
  aiAnswers: number;
};

const metricsInput = z.strictObject({
  articleIds: z.array(z.uuid()).max(METRICS_ARTICLES_MAX),
  periodDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.null()]),
});

const uuidArray = (ids: readonly string[]): SQL => sql`ARRAY[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;
const count = (n: unknown): number => Number(n ?? 0);

/**
 * Показатели статей за последние 7, 30 или 90 суток или за всё время (null). Права: сотрудник с уровнем 2 в
 * пространстве статьи (проверка актором сотрудника); статьи без права в ответе отсутствуют. Числа считает система по
 * таблицам событий без пользователей. "Всё время": показы и оценки из прежних счётчиков статьи (события старше 13
 * месяцев удалены), остальное по всем хранимым событиям.
 */
export async function articleMetrics(ctx: StaffContext, input: unknown): Promise<Map<string, ArticleMetrics>> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = metricsInput.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { periodDays } = parsed.data;
  const requested = [...new Set(parsed.data.articleIds)];
  if (requested.length === 0) return new Map();
  const allowed = await withActor(ctx.actor, (tx) =>
    tx
      .select({ articleId: kbArticles.articleId, shown: kbArticles.shownCount, helped: kbArticles.helpedCount, notHelped: kbArticles.notHelpedCount })
      .from(kbArticles)
      .where(and(inArray(kbArticles.articleId, requested), sql`${kbArticles.spaceId} = any((select app.kb_spaces(2))::uuid[])`)),
  );
  if (allowed.length === 0) return new Map();
  const ids = allowed.map((row) => row.articleId);
  const since = (column: SQL | typeof kbFeedback.createdOn): SQL | undefined => (periodDays ? sql`${column} > now() - make_interval(days => ${periodDays})` : undefined);
  const out = new Map<string, ArticleMetrics>(
    allowed.map((row) => [
      row.articleId,
      { views: 0, ratingsUp: periodDays ? 0 : row.helped, ratingsDown: periodDays ? 0 : row.notHelped, shown: periodDays ? 0 : row.shown, helpedInSuggest: 0, ticketsAfterReading: 0, aiFirstLine: 0, aiAnswers: 0 },
    ]),
  );
  const ai = await assistantUseCounts(ctx, ids, periodDays);
  // План HDK2, М20: события с начала живого окна считаются здесь, более ранние берутся из ночного свода. Период
  // считается днями по UTC, как просмотры: сегодня и periodDays - 1 суток до него.
  const now = new Date();
  const liveFrom = utcDay(now, METRICS_LIVE_DAYS);
  const periodFrom = periodDays ? utcDay(now, periodDays - 1) : null;
  await withActor(SYSTEM, async (tx) => {
    const views = await tx
      .select({ articleId: kbArticleViews.articleId, n: sql<number>`sum(${kbArticleViews.count})::int` })
      .from(kbArticleViews)
      .where(and(inArray(kbArticleViews.articleId, ids), periodDays ? sql`${kbArticleViews.day} > (now() at time zone 'UTC')::date - ${periodDays}::int` : undefined))
      .groupBy(kbArticleViews.articleId);
    for (const row of views) out.get(row.articleId)!.views = count(row.n);
    const e = kbDeflectionEvents;
    const suggest = await tx.execute<{ article_id: string; shown: number; helped: number; after: number }>(sql`
      select a.id as article_id,
             count(*)::int as shown,
             count(*) filter (where ${e.outcome} = 'helped' and ${e.helpedArticleId} = a.id)::int as helped,
             count(*) filter (where ${e.outcome} = 'ticket_created' and a.id = any(${e.openedArticleIds}))::int as after
        from ${e}
        cross join lateral unnest(${e.shownArticleIds}) as a(id)
       where a.id = any(${uuidArray(ids)}) and ${e.createdOn} >= ${dayStart(liveFrom)}
       group by a.id`);
    for (const row of suggest.rows) {
      const m = out.get(row.article_id)!;
      if (periodDays) m.shown = count(row.shown);
      m.helpedInSuggest = count(row.helped);
      m.ticketsAfterReading = count(row.after);
    }
    if (periodDays) {
      const ratings = await tx
        .select({
          articleId: kbFeedback.articleId,
          up: sql<number>`count(*) filter (where ${kbFeedback.helpful})::int`,
          down: sql<number>`count(*) filter (where not ${kbFeedback.helpful})::int`,
        })
        .from(kbFeedback)
        .where(and(inArray(kbFeedback.articleId, ids), since(kbFeedback.createdOn)))
        .groupBy(kbFeedback.articleId);
      for (const row of ratings) Object.assign(out.get(row.articleId)!, { ratingsUp: count(row.up), ratingsDown: count(row.down) });
    }
    const answers = await tx.execute<{ article_id: string; n: number }>(sql`
      select a.id as article_id, count(*)::int as n
        from ${kbAnswers}
        cross join lateral unnest(${kbAnswers.articleIds}) as a(id)
       where a.id = any(${uuidArray(ids)}) and ${kbAnswers.createdOn} >= ${dayStart(liveFrom)}
       group by a.id`);
    for (const row of answers.rows) out.get(row.article_id)!.aiAnswers = count(row.n);
    for (const [articleId, day] of await dailyMetricsTx(tx, ids, periodFrom, liveFrom)) {
      const m = out.get(articleId);
      if (!m) continue;
      if (periodDays) m.shown += day.shown;
      m.helpedInSuggest += day.helped;
      m.ticketsAfterReading += day.after;
      m.aiAnswers += day.answers;
    }
  });
  for (const [id, n] of ai) {
    const m = out.get(id);
    if (m) m.aiFirstLine = n;
  }
  return out;
}

/**
 * Ночная задача kb.metrics_daily (план HDK2, М20): пересчитывает свод METRICS_ROLLUP_DAYS дней перед живым окном,
 * досчитывает пропущенные дни с событиями (первый запуск, пропущенные ночи) и удаляет свод старше срока хранения
 * событий. Каждый день своей транзакцией. Только система.
 */
export async function runMetricsDaily(system: SystemActor, now: Date = new Date()): Promise<{ days: number; removed: number }> {
  if (system?.type !== 'system') throw new HdkError('forbidden');
  const recent = Array.from({ length: METRICS_ROLLUP_DAYS }, (_, i) => utcDay(now, METRICS_LIVE_DAYS + 1 + i));
  const missing = await withActor(system, (tx) => missingMetricsDaysTx(tx, recent[recent.length - 1]!, METRICS_BACKFILL_DAYS));
  for (const day of [...recent, ...missing]) await withActor(system, (tx) => rollupMetricsDayTx(tx, day));
  const keep = new Date(now);
  keep.setUTCMonth(keep.getUTCMonth() - ARTICLE_VIEWS_KEEP_MONTHS);
  const removed = await withActor(system, (tx) => cleanupMetricsDailyTx(tx, keep.toISOString().slice(0, 10)));
  return { days: recent.length + missing.length, removed };
}
