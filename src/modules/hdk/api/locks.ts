import 'server-only';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { staffRoster } from '@/modules/hdu/api/automation';
import { articleByNumberTx, type ArticleRow } from '../core/editor';
import { declineHandoverTx, forceReleaseTx, handOverTx, heartbeatTx, type LockRow, lockRowTx, requestHandoverTx } from '../core/locks';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import { ARTICLE_NUMBER_MAX, KB_LEVELS } from '../pref';

// Модуль hdk, слой api: блокировка черновика (веха K1, задача 3; KB-45; решение 0203). Новые точки входа K1
// проверяют уровень в пространстве статьи: состояние блокировки видит сотрудник, которому видна статья (уровень 1,
// RLS), сигнал, просьбу и передачу делает автор (уровень 2) в коде и в базе. Пользователь только из актора: держатель
// и просивший это всегда сам сотрудник запроса. Принудительно снять чужую блокировку может управляющий пространством
// (уровень 5; решение владельца 0220, пункт 5; решение 0209), журнал kb.lock_force_released.

/** Держатель блокировки для экрана: имя из справочника, с какого времени правит, это ли сам сотрудник. */
export type LockHolder = { userId: string; name: string; since: string; mine: boolean };
export type LockState = {
  holder: LockHolder | null;
  requested: { userId: string; name: string; on: string } | null;
  /** Чужую живую блокировку может снять сотрудник запроса: управляющий пространством статьи (уровень 5). */
  canForceRelease: boolean;
};
/** Кто снял блокировку держателя (решение 0209). */
export type LockReleasedBy = { userId: string; name: string };
export type HeartbeatOutcome =
  | { status: 'held'; requested: { userId: string; name: string } | null }
  | { status: 'locked'; holder: LockHolder }
  | { status: 'released'; by: LockReleasedBy }
  | { status: 'free' };

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

const ref = z.strictObject({ number: z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX), locale: z.enum(LOCALES) });

function requireStaff(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

/** Статья по номеру и проверка уровня в её пространстве. */
async function articleAtTx(tx: Tx, number: number, minLevel: number): Promise<ArticleRow> {
  const article = await articleByNumberTx(tx, number);
  if (!article) throw new HdkError('not_found');
  if ((await levelTx(tx, article.spaceId)) < minLevel) throw new HdkError('forbidden');
  return article;
}

/**
 * Имена сотрудников из справочника (держатель и просивший всегда сотрудники). Справочник, а не профиль пользователя:
 * общий файл модуля hdu тянул бы библиотеку входа в сборку команды hub (tests/integration/cli.test.ts).
 */
async function staffNames(userIds: string[]): Promise<Map<string, string>> {
  const wanted = new Set(userIds);
  return new Map((await staffRoster()).filter((member) => wanted.has(member.userId)).map((member) => [member.userId, member.name]));
}

/** Держатель строки блокировки с именем; null, если блокировки нет или она истекла. */
export async function lockHolderOf(ctx: StaffContext, row: LockRow | null): Promise<LockHolder | null> {
  if (!row || !row.alive) return null;
  const names = await staffNames([row.userId]);
  return { userId: row.userId, name: names.get(row.userId) ?? '', since: row.lockedOn.toISOString(), mine: row.userId === ctx.actor.userId };
}

/** Кто правит черновик языка, есть ли просьба передать и может ли сотрудник снять чужую блокировку (экран редактора). */
export async function lockStatus(ctx: StaffContext, input: unknown): Promise<LockState> {
  requireStaff(ctx);
  const data = parse(ref, input);
  const { row, level } = await withActor(ctx.actor, async (tx) => {
    const article = await articleAtTx(tx, data.number, KB_LEVELS.reader);
    return { row: await lockRowTx(tx, article.articleId, data.locale), level: await levelTx(tx, article.spaceId) };
  });
  const holder = await lockHolderOf(ctx, row);
  const canForceRelease = Boolean(holder && !holder.mine && level >= KB_LEVELS.manager);
  if (!holder || !row?.requestedBy || !row.requestedOn) return { holder, requested: null, canForceRelease };
  const names = await staffNames([row.requestedBy]);
  return { holder, requested: { userId: row.requestedBy, name: names.get(row.requestedBy) ?? '', on: row.requestedOn.toISOString() }, canForceRelease };
}

/** Кто снял блокировку: имя из справочника. */
export async function releasedByOf(userId: string): Promise<LockReleasedBy> {
  return { userId, name: (await staffNames([userId])).get(userId) ?? '' };
}

/** Сигнал открытого редактора раз в 30 секунд: продлевает свою блокировку и приносит просьбу передать. */
export async function heartbeatLock(ctx: StaffContext, input: unknown): Promise<HeartbeatOutcome> {
  requireStaff(ctx);
  const data = parse(ref, input);
  const result = await withActor(ctx.actor, async (tx) => {
    const article = await articleAtTx(tx, data.number, KB_LEVELS.author);
    return heartbeatTx(tx, article.articleId, data.locale, ctx.actor.userId);
  });
  if (result.status === 'free') return result;
  if (result.status === 'locked') return { status: 'locked', holder: (await lockHolderOf(ctx, result.lock))! };
  if (result.status === 'released') return { status: 'released', by: await releasedByOf(result.lock.releasedBy!) };
  const by = result.lock.requestedBy;
  return { status: 'held', requested: by ? { userId: by, name: (await staffNames([by])).get(by) ?? '' } : null };
}

/** "Попросить передать": просьба держателю живой чужой блокировки. */
export async function requestHandover(ctx: StaffContext, input: unknown): Promise<{ status: 'requested' | 'free' | 'mine' }> {
  requireStaff(ctx);
  const data = parse(ref, input);
  try {
    return {
      status: await withActor(ctx.actor, async (tx) => {
        const article = await articleAtTx(tx, data.number, KB_LEVELS.author);
        return requestHandoverTx(tx, article.articleId, data.locale, ctx.actor.userId);
      }),
    };
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
}

/** "Передать": держатель отдаёт черновик просившему, журнал kb.lock_handed_over. */
export async function handOverDraft(ctx: StaffContext, input: unknown): Promise<{ status: 'handed_over' | 'not_holder' | 'no_request' }> {
  requireStaff(ctx);
  const data = parse(ref, input);
  return {
    status: await withActor(ctx.actor, async (tx) => {
      const article = await articleAtTx(tx, data.number, KB_LEVELS.author);
      return handOverTx(tx, article, data.locale as Locale, ctx.actor.userId);
    }),
  };
}

/** "Продолжить": держатель снимает просьбу и правит дальше. */
export async function declineHandover(ctx: StaffContext, input: unknown): Promise<{ status: 'declined' | 'not_holder' | 'no_request' }> {
  requireStaff(ctx);
  const data = parse(ref, input);
  return {
    status: await withActor(ctx.actor, async (tx) => {
      const article = await articleAtTx(tx, data.number, KB_LEVELS.author);
      return declineHandoverTx(tx, article.articleId, data.locale, ctx.actor.userId);
    }),
  };
}

/**
 * "Снять блокировку" (решение владельца 0220, пункт 5; решение 0209): управляющий пространством статьи (уровень 5)
 * снимает живую чужую блокировку, журнал kb.lock_force_released той же транзакцией. Держатель узнаёт об этом при
 * следующем сигнале или сохранении. Блокировки нет или она истекла: free; своя: mine.
 */
export async function forceReleaseLock(ctx: StaffContext, input: unknown): Promise<{ status: 'released' | 'free' | 'mine' }> {
  requireStaff(ctx);
  const data = parse(ref, input);
  try {
    return {
      status: await withActor(ctx.actor, async (tx) => {
        const article = await articleAtTx(tx, data.number, KB_LEVELS.manager);
        return forceReleaseTx(tx, article, data.locale as Locale, ctx.actor.userId);
      }),
    };
  } catch (error) {
    if (pgCode(error) === '55P03' || pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
}
