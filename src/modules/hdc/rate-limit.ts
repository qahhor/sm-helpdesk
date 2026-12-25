import 'server-only';
import { rateKey } from './util';
import { eq, lt, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, withActor } from '@/db/with-actor';
import type { RateRule } from './pref';
import { deleteInBatches } from './cleanup';
import { rateLimits } from './schema';

// Ограничение частоты (ТЗ 14.5). Счётчики хранятся в PostgreSQL и работают одинаково
// для всех экземпляров приложения. Библиотека входа свои вызовы не считает (решение 0012): считает портал.

const SYSTEM = { type: 'system', job: 'rate-limit', wide: 'portal' } as const;

/**
 * Ключ счётчика: вид действия и хеш того, кого считаем. Адрес, учётная запись и IP
 * в таблицу в открытом виде не попадают. Написание (регистр, пробелы) на ключ не влияет.
 */
export { rateKey };

/**
 * Учитывает попытку и говорит, укладывается ли она в предел.
 *
 * Окно истекло: счёт начинается заново. Попытка, которая первой превысила предел, начинает окно заново:
 * блокировка длится полное окно с этого момента. Следующие попытки во время блокировки её не продлевают.
 * Одна команда базы: одновременные попытки считаются без потерь.
 */
export async function consumeRateLimit(
  key: string,
  rule: RateRule,
  now: Date = new Date(),
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  return withActor(SYSTEM, tx => consumeRateLimitTx(tx, key, rule, now));
}

// В обоих путях excluded.window_on содержит время этой попытки. При смене
// правила срок проверяем по новому окну, как и до появления expires_on.
function updateCounter(rule: RateRule) {
  const window = sql`make_interval(secs => ${rule.windowSec})`;
  const expired = sql`${rateLimits.windowOn} + ${window} <= excluded.window_on`;
  const windowOn = sql`case when ${expired} or ${rateLimits.hits} = ${rule.limit}
                       then excluded.window_on else ${rateLimits.windowOn} end`;
  return {
    hits: sql`case when ${expired} then 1 else ${rateLimits.hits} + 1 end`,
    windowOn,
    expiresOn: sql`(${windowOn}) + ${window}`,
  };
}

function decision(hits: number, windowOn: Date, rule: RateRule, now: Date) {
  if (hits <= rule.limit) return { allowed: true, retryAfterSec: 0 };
  const until = windowOn.getTime() + rule.windowSec * 1000;
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((until - now.getTime()) / 1000)) };
}

function insertCounter(key: string, rule: RateRule, source: SQL, finished: SQL) {
  const next = updateCounter(rule);
  return sql`
    insert into ${rateLimits} (code, window_on, hits, expires_on)
    select ${key}, stamp, 1, stamp + make_interval(secs => ${rule.windowSec}) from ${source}
    on conflict (code) do update set
      hits = ${next.hits}, window_on = ${next.windowOn}, expires_on = ${next.expiresOn}
    returning hits, window_on, ${finished} as finished`;
}

/** Вначале расходуется квота пользователя. Отказ организации не отменяет эту попытку,
 * а при отказе пользователя строку организации не блокируем. В транзакции только счётчики.
 * Зависимость по RETURNING сохраняет порядок без сетевой паузы под блокировкой (0647). */
export function consumeClientRateLimits(
  scope: string,
  actor: ClientActor,
  perUser: RateRule,
  perOrg: RateRule,
  observe?: (stage: 'perUser' | 'perOrg', ms: number) => void,
) {
  const userKey = rateKey(scope + ':user', actor.userId);
  const orgKey = rateKey(scope + ':org', actor.orgId);
  const now = new Date();
  // Время организации берём после ожидания пользователя, с точностью Date.
  // Измерение отдельных команд внутри PostgreSQL включаем только при наблюдении.
  const mark = observe ? sql`clock_timestamp()` : sql`null::timestamptz`;
  return withActor(SYSTEM, async tx => {
    const { rows: [row] } = await tx.execute<{
      user_hits: number; org_hits: number | null; window_on: string; org_at: string;
      user_ms: number; org_ms: number | null;
    }>(sql`
      with attempt as materialized (
        select ${now.toISOString()}::timestamptz as stamp, ${mark} as started
      ), user_hit as (
        ${insertCounter(userKey, perUser, sql`attempt`, sql`clock_timestamp()`)}
      ), accepted as (
        select date_trunc('milliseconds', finished) as stamp from user_hit where hits <= ${perUser.limit}
      ), org_hit as (
        ${insertCounter(orgKey, perOrg, sql`accepted`, mark)}
      )
      select u.hits as user_hits, o.hits as org_hits, coalesce(o.window_on, u.window_on) as window_on,
             u.finished as org_at
             ${observe ? sql`, (extract(epoch from (u.finished - a.started)) * 1000)::float8 as user_ms,
                              (extract(epoch from (o.finished - u.finished)) * 1000)::float8 as org_ms` : sql``}
        from user_hit u cross join attempt a left join org_hit o on true
    `);
    if (!row || (row.org_hits === null) !== (row.user_hits > perUser.limit)) {
      throw new Error('Счётчик частоты не вернул ожидаемую строку');
    }
    observe?.('perUser', row.user_ms);
    if (row.org_hits === null) return decision(row.user_hits, new Date(row.window_on), perUser, now);
    if (row.org_ms !== null) observe?.('perOrg', row.org_ms);
    return decision(row.org_hits, new Date(row.window_on), perOrg, new Date(row.org_at));
  });
}

/** Для учёта попытки внутри уже открытой системной транзакции (решение 0644). */
export async function consumeRateLimitTx(tx: Tx, key: string, rule: RateRule, now: Date) {
  const rows = await tx
    .insert(rateLimits)
    .values({ code: key, windowOn: now, hits: 1, expiresOn: new Date(now.getTime() + rule.windowSec * 1000) })
    .onConflictDoUpdate({
      target: rateLimits.code,
      set: updateCounter(rule),
    })
    .returning({ hits: rateLimits.hits, windowOn: rateLimits.windowOn });
  const row = rows[0];
  if (!row) throw new Error('Счётчик частоты не вернул строку');
  return decision(row.hits, row.windowOn, rule, now);
}

/**
 * Закрыт ли счётчик, без учёта попытки: для пределов неудач (план M6, решение 14). Попытка проверяется до работы,
 * а неудача учитывается потом consumeRateLimit. Закрыт, когда в текущем окне набрано не меньше limit.
 */
export async function peekRateLimit(key: string, rule: RateRule, now: Date = new Date()): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const rows = await withActor(SYSTEM, (tx) =>
    tx.select({ hits: rateLimits.hits, windowOn: rateLimits.windowOn }).from(rateLimits).where(eq(rateLimits.code, key)).limit(1),
  );
  const row = rows[0];
  if (!row) return { allowed: true, retryAfterSec: 0 };
  const until = row.windowOn.getTime() + rule.windowSec * 1000;
  if (until <= now.getTime() || row.hits < rule.limit) return { allowed: true, retryAfterSec: 0 };
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((until - now.getTime()) / 1000)) };
}

/** Обнуляет счётчик, например после успешного входа. */
export async function resetRateLimit(key: string): Promise<void> {
  await withActor(SYSTEM, (tx) => tx.delete(rateLimits).where(eq(rateLimits.code, key)));
}

/**
 * Удаляет счётчики, окно которых закончилось больше суток назад (проверка main, Q8; план HDC1, шаг 2). Срок у каждой
 * строки свой (expires_on): отметки "раз в 7 суток" и "раз в месяц" вне общего перечня правил живут весь свой срок.
 * Возвращает число удалённых строк.
 */
export async function cleanupRateLimits(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - 86_400_000);
  return deleteInBatches(SYSTEM, { table: rateLimits, id: rateLimits.rateLimitId, where: lt(rateLimits.expiresOn, before) });
}
