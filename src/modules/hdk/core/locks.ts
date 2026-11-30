import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { LOCK_TTL_MS } from '../pref';
import type { ArticleRow } from './editor';

// Модуль hdk, слой core: блокировка черновика статьи на языке (веха K1, задача 3; KB-45; решение 0203). Работает внутри
// withActor сотрудника; что можно менять в строке, проверяет ещё раз триггер t_hdk_draft_locks_guard, запись черновика
// при живой чужой блокировке отклоняет триггер на версиях (55P03). Время берётся у базы (now()), не у приложения.
// Взятие и продление в журнал не пишутся (это не изменение прав); передача пишет kb.lock_handed_over.
// Принудительное снятие управляющим пространством (решение владельца 0220, пункт 5; решение 0209) оставляет строку с
// прежним держателем, сроком в прошлом и отметкой снявшего; держатель встречает отметку при следующем сигнале или
// сохранении (released), строка с отметкой тогда удаляется, и после обновления страницы он берёт черновик как обычно.
// Журнал kb.lock_force_released той же транзакцией.

export type LockRow = {
  userId: string;
  lockedOn: Date;
  expiresAt: Date;
  /** Блокировка жива (срок не прошёл по часам базы). */
  alive: boolean;
  requestedBy: string | null;
  requestedOn: Date | null;
  /** Блокировку принудительно снял управляющий пространством (решение 0209); null: не снималась. */
  releasedBy: string | null;
};

type Raw = { user_id: string; locked_on: Date; expires_at: Date; alive: boolean; requested_by: string | null; requested_on: Date | null; released_by: string | null };

const COLUMNS = sql`user_id, locked_on, expires_at, expires_at >= now() as alive, requested_by, requested_on, released_by`;

const ttl = sql`make_interval(secs => ${LOCK_TTL_MS / 1000})`;

const toRow = (raw: Raw): LockRow => ({
  userId: raw.user_id,
  lockedOn: new Date(raw.locked_on),
  expiresAt: new Date(raw.expires_at),
  alive: raw.alive,
  requestedBy: raw.requested_by,
  requestedOn: raw.requested_on ? new Date(raw.requested_on) : null,
  releasedBy: raw.released_by,
});

/** Строка блокировки языка; lock: до конца транзакции (взятие и передача идут по очереди). */
export async function lockRowTx(tx: Tx, articleId: string, locale: Locale, opts: { lock?: boolean } = {}): Promise<LockRow | null> {
  const result = await tx.execute<Raw>(sql`
    select ${COLUMNS}
      from hdk_draft_locks where article_id = ${articleId}::uuid and locale = ${locale}
      ${opts.lock ? sql`for update` : sql``}`);
  const raw = result.rows[0];
  return raw ? toRow(raw) : null;
}

export type AcquireResult = { status: 'held'; lock: LockRow } | { status: 'locked'; lock: LockRow } | { status: 'released'; lock: LockRow };

/**
 * Взять или продлить блокировку языка за userId: свободную, свою или истёкшую чужую. Живая чужая: locked с её строкой,
 * ничего не меняется. Одновременное взятие двумя сотрудниками упирается в первичный ключ: второй читает строку первого.
 * Свою блокировку снял управляющий: released с отметкой, строка удаляется (держатель узнал о снятии один раз), блокировка
 * не берётся. takeReleased: держатель сам начинает правку заново ("Править"), отметка снимается и блокировка берётся.
 */
export async function acquireLockTx(tx: Tx, articleId: string, locale: Locale, userId: string, opts: { takeReleased?: boolean } = {}): Promise<AcquireResult> {
  const current = await lockRowTx(tx, articleId, locale, { lock: true });
  if (current && current.userId === userId && current.releasedBy) {
    await tx.execute(sql`delete from hdk_draft_locks where article_id = ${articleId}::uuid and locale = ${locale} and user_id = ${userId}::uuid`);
    if (!opts.takeReleased) return { status: 'released', lock: current };
  }
  await tx.execute(sql`
    insert into hdk_draft_locks (article_id, locale, user_id, expires_at)
    values (${articleId}::uuid, ${locale}, ${userId}::uuid, now() + ${ttl})
    on conflict (article_id, locale) do nothing`);
  const row = (await lockRowTx(tx, articleId, locale, { lock: true }))!;
  if (row.userId === userId) {
    const result = await tx.execute<Raw>(sql`
      update hdk_draft_locks set expires_at = now() + ${ttl}
       where article_id = ${articleId}::uuid and locale = ${locale}
      returning user_id, locked_on, expires_at, true as alive, requested_by, requested_on, released_by`);
    return { status: 'held', lock: toRow(result.rows[0]!) };
  }
  if (row.alive) return { status: 'locked', lock: row };
  // Истёкшая чужая: новый держатель с этого момента, просьба прежнего держателя не переходит.
  const result = await tx.execute<Raw>(sql`
    update hdk_draft_locks set user_id = ${userId}::uuid, locked_on = now(), expires_at = now() + ${ttl}, requested_by = null, requested_on = null,
           released_by = null, released_on = null
     where article_id = ${articleId}::uuid and locale = ${locale}
    returning user_id, locked_on, expires_at, true as alive, requested_by, requested_on, released_by`);
  return { status: 'held', lock: toRow(result.rows[0]!) };
}

export type HeartbeatResult = { status: 'held'; lock: LockRow } | { status: 'locked'; lock: LockRow } | { status: 'released'; lock: LockRow } | { status: 'free' };

/**
 * Сигнал открытого редактора: продлевает только свою блокировку, свободную не берёт (её берут "Править" и первое
 * сохранение). Своя истёкшая, которую никто не взял, продлевается. Ответ несёт просьбу передать, если она есть.
 */
export async function heartbeatTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<HeartbeatResult> {
  const row = await lockRowTx(tx, articleId, locale, { lock: true });
  if (!row) return { status: 'free' };
  if (row.userId !== userId) return row.alive ? { status: 'locked', lock: row } : { status: 'free' };
  return acquireLockTx(tx, articleId, locale, userId);
}

/** Просьба передать черновик держателю живой чужой блокировки. Нет живой чужой: free; своя: mine. */
export async function requestHandoverTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<'requested' | 'free' | 'mine'> {
  const row = await lockRowTx(tx, articleId, locale, { lock: true });
  if (!row || !row.alive) return 'free';
  if (row.userId === userId) return 'mine';
  await tx.execute(sql`
    update hdk_draft_locks set requested_by = ${userId}::uuid, requested_on = now()
     where article_id = ${articleId}::uuid and locale = ${locale}`);
  return 'requested';
}

/**
 * "Передать" (KB-45): держатель отдаёт блокировку просившему. Черновик к этому моменту сохранён экраном: передаётся
 * только право правки, текст остаётся в базе. Журнал той же транзакцией.
 */
export async function handOverTx(tx: Tx, article: ArticleRow, locale: Locale, userId: string): Promise<'handed_over' | 'not_holder' | 'no_request'> {
  const row = await lockRowTx(tx, article.articleId, locale, { lock: true });
  if (!row || row.userId !== userId) return 'not_holder';
  if (!row.requestedBy) return 'no_request';
  await tx.execute(sql`
    update hdk_draft_locks set user_id = requested_by, locked_on = now(), expires_at = now() + ${ttl}, requested_by = null, requested_on = null
     where article_id = ${article.articleId}::uuid and locale = ${locale}`);
  await writeAudit(tx, {
    action: 'kb.lock_handed_over',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale, from: userId, to: row.requestedBy },
  });
  return 'handed_over';
}

/** "Продолжить": держатель снимает просьбу и оставляет блокировку себе. */
export async function declineHandoverTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<'declined' | 'not_holder' | 'no_request'> {
  const row = await lockRowTx(tx, articleId, locale, { lock: true });
  if (!row || row.userId !== userId) return 'not_holder';
  if (!row.requestedBy) return 'no_request';
  await tx.execute(sql`update hdk_draft_locks set requested_by = null, requested_on = null where article_id = ${articleId}::uuid and locale = ${locale}`);
  return 'declined';
}

/** Держатель отпускает блокировку (закрыл редактор): строка удаляется. */
export async function releaseLockTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<void> {
  await tx.execute(sql`delete from hdk_draft_locks where article_id = ${articleId}::uuid and locale = ${locale} and user_id = ${userId}::uuid`);
}

/**
 * Принудительное снятие (решение владельца 0220, пункт 5; решение 0209): управляющий пространством снимает живую чужую
 * блокировку. Уровень проверяет вызывающий и ещё раз триггер. Строка остаётся с отметкой снявшего и сроком в прошлом:
 * держатель узнает о снятии при следующем сигнале или сохранении. Журнал той же транзакцией.
 */
export async function forceReleaseTx(tx: Tx, article: ArticleRow, locale: Locale, userId: string): Promise<'released' | 'free' | 'mine'> {
  const row = await lockRowTx(tx, article.articleId, locale, { lock: true });
  if (!row || !row.alive) return 'free';
  if (row.userId === userId) return 'mine';
  await tx.execute(sql`
    update hdk_draft_locks set expires_at = now() - interval '1 second', released_by = ${userId}::uuid, released_on = now(), requested_by = null, requested_on = null
     where article_id = ${article.articleId}::uuid and locale = ${locale}`);
  await writeAudit(tx, {
    action: 'kb.lock_force_released',
    objectType: 'solution',
    objectId: article.articleId,
    diff: { number: article.number, locale, holder: row.userId },
  });
  return 'released';
}
