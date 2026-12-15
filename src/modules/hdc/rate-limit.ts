import 'server-only';
import { rateKey } from './util';
import { eq, lt, sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import type { RateRule } from './pref';
import { deleteInBatches } from './cleanup';
import { rateLimits } from './schema';

// Ограничение частоты (ТЗ 14.5). Счётчики хранятся в PostgreSQL и работают одинаково
// для всех экземпляров приложения. Библиотека входа свои вызовы не считает (решение 0012): считает портал.

const SYSTEM = { type: 'system', job: 'rate-limit' } as const;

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
  const at = now.toISOString();
  const window = sql`make_interval(secs => ${rule.windowSec})`;
  const expired = sql`${rateLimits.windowOn} + ${window} <= ${at}::timestamptz`;
  // Начало окна после этой попытки: истекло или предел только что превышен, окно начинается заново.
  const nextWindowOn = sql`case when ${expired} then ${at}::timestamptz
                                 when ${rateLimits.hits} = ${rule.limit} then ${at}::timestamptz
                                 else ${rateLimits.windowOn} end`;
  const rows = await withActor(SYSTEM, (tx) =>
    tx
      .insert(rateLimits)
      .values({ code: key, windowOn: now, hits: 1, expiresOn: new Date(now.getTime() + rule.windowSec * 1000) })
      .onConflictDoUpdate({
        target: rateLimits.code,
        set: {
          hits: sql`case when ${expired} then 1 else ${rateLimits.hits} + 1 end`,
          windowOn: nextWindowOn,
          // Конец окна строки (план HDC1, шаг 2): по нему ночная очистка, а не по общему перечню правил.
          expiresOn: sql`(${nextWindowOn}) + ${window}`,
        },
      })
      .returning({ hits: rateLimits.hits, windowOn: rateLimits.windowOn }),
  );
  const row = rows[0];
  if (!row) throw new Error('Счётчик частоты не вернул строку');
  if (row.hits <= rule.limit) return { allowed: true, retryAfterSec: 0 };
  const until = row.windowOn.getTime() + rule.windowSec * 1000;
  return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((until - now.getTime()) / 1000)) };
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
