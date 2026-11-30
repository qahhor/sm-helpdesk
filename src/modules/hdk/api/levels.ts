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
