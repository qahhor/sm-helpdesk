import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { KB_LEVELS, type SpaceCode } from '../pref';

// Модуль hdk, слой api: может ли сотрудник писать черновики (веха K2, задача 3; ТЗ 18.5; решение 0211). Страницы и
// другие модули (hda: кандидаты, каталог кода) спрашивают уровень автора здесь, тем же app.kb_level, что политики
// базы, а не роль: кнопка "Создать решение" есть ровно у того, чью запись база примет.

/** Уровень автора (2) в пространстве по умолчанию с кодом или, без кода, хотя бы в одном видимом пространстве. */
export async function canWriteSolutions(ctx: StaffContext, spaceCode?: SpaceCode): Promise<boolean> {
  if (ctx.actor.type !== 'staff') return false;
  return withActor(ctx.actor, (tx) => canWriteSolutionsTx(tx, spaceCode));
}

/** То же в транзакции вызывающего (модуль hda внутри своей транзакции актора). */
export async function canWriteSolutionsTx(tx: Tx, spaceCode?: SpaceCode): Promise<boolean> {
  const rows = spaceCode
    ? await tx.execute<{ level: number | null }>(sql`select app.kb_level(app.kb_space_by_code(${spaceCode})) as level`)
    : await tx.execute<{ level: number | null }>(sql`select max(app.kb_level(space_id)) as level from hdk_spaces`);
  return Number(rows.rows[0]?.level ?? 0) >= KB_LEVELS.author;
}

/**
 * Право на сигнатуры ошибок, решение из обращения и очередь кандидатов (волна W15, строка A1.1; решения 0221 и 0224):
 * уровень 3 в пространстве или уровень автора с ролью черновика этапа 1. Отвечает функция базы app.kb_can_bind, та же,
 * что в политиках сигнатур и кандидатов. С кодом: в пространстве по умолчанию; без кода: хотя бы в одном пространстве.
 */
export async function canBindSolutions(ctx: StaffContext, spaceCode?: SpaceCode): Promise<boolean> {
  if (ctx?.actor?.type !== 'staff') return false;
  return withActor(ctx.actor, (tx) => canBindSolutionsTx(tx, spaceCode));
}

/** То же в транзакции вызывающего. */
export async function canBindSolutionsTx(tx: Tx, spaceCode?: SpaceCode): Promise<boolean> {
  const rows = spaceCode
    ? await tx.execute<{ ok: boolean | null }>(sql`select app.kb_can_bind(app.kb_space_by_code(${spaceCode})) as ok`)
    : await tx.execute<{ ok: boolean | null }>(sql`select cardinality(app.kb_bind_spaces()) > 0 as ok`);
  return rows.rows[0]?.ok === true;
}

/** То же в пространстве по идентификатору (пространство статьи). */
export async function canBindInSpaceTx(tx: Tx, spaceId: string): Promise<boolean> {
  const rows = await tx.execute<{ ok: boolean | null }>(sql`select app.kb_can_bind(${spaceId}::uuid) as ok`);
  return rows.rows[0]?.ok === true;
}

/**
 * Что показать в меню рабочего места одним запросом: "Пространства" управляющему (уровень 5 хотя бы в одном
 * пространстве) и "Кандидаты" тому, у кого есть право на очередь во "Внутреннем" (решения 0221 и 0224).
 */
export async function knowledgeNavRights(ctx: StaffContext): Promise<{ manager: boolean; candidates: boolean }> {
  if (ctx?.actor?.type !== 'staff') return { manager: false, candidates: false };
  return withActor(ctx.actor, async (tx) => {
    const rows = await tx.execute<{ manager: boolean | null; candidates: boolean | null }>(
      sql`select (select coalesce(max(app.kb_level(space_id)), 0) from hdk_spaces) >= ${KB_LEVELS.manager} as manager, app.kb_can_bind(app.kb_space_by_code('internal')) as candidates`,
    );
    return { manager: rows.rows[0]?.manager === true, candidates: rows.rows[0]?.candidates === true };
  });
}
