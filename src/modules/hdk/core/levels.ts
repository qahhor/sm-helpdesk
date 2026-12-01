import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { HdkError } from '../error';
import type { SpaceCode } from '../pref';

// Модуль hdk, слой core: проверка уровня доступа в пространстве внутри withActor (веха K2, задача 3; ТЗ 18.5; решение
// 0211). Точки входа проверяют уровень в пространстве статьи или в пространстве, куда ляжет новый черновик, тем же
// app.kb_level, что и политики базы: код и база дают один ответ. Роли (KB_PUBLISHER_ROLES) остаются только у сводки
// промахов подсказки (решение 0191, п. 5); сигнатуры и кандидаты с волны W15 идут от уровня (api/levels.ts, 0224).

/** Уровень актора в пространстве (app.kb_level): у не сотрудника и в невидимом пространстве 0. */
export async function levelIn(tx: Tx, spaceId: string): Promise<number> {
  const rows = await tx.execute<{ level: number }>(sql`select app.kb_level(${spaceId}::uuid) as level`);
  return Number(rows.rows[0]?.level ?? 0);
}

/** Уровень не ниже n в пространстве, иначе "нет прав". */
export async function requireLevel(tx: Tx, spaceId: string, n: number): Promise<void> {
  if ((await levelIn(tx, spaceId)) < n) throw new HdkError('forbidden');
}

/** Уровень не ниже n в пространстве статьи. Статья не видна: "нет прав" (как отказ политики базы). */
export async function requireLevelForArticle(tx: Tx, articleId: string, n: number): Promise<void> {
  const rows = await tx.execute<{ level: number | null }>(sql`select app.kb_level(a.space_id) as level from hdk_articles a where a.article_id = ${articleId}::uuid`);
  if (Number(rows.rows[0]?.level ?? 0) < n) throw new HdkError('forbidden');
}

/**
 * Уровень не ниже n в пространстве по умолчанию с кодом (черновик из кандидата, каталога кода и обращения ложится в
 * пространство своей аудитории: триггер app.hdk_articles_space). Пространства нет: "нет прав".
 */
export async function requireLevelInDefault(tx: Tx, code: SpaceCode, n: number): Promise<void> {
  const rows = await tx.execute<{ level: number | null }>(sql`select app.kb_level(app.kb_space_by_code(${code})) as level`);
  if (Number(rows.rows[0]?.level ?? 0) < n) throw new HdkError('forbidden');
}

/** Код пространства по умолчанию для аудитории новой статьи без выбранного пространства (как триггер базы). */
export const defaultSpaceFor = (audience: 'internal' | 'clients' | 'public'): SpaceCode => (audience === 'internal' ? 'internal' : audience === 'public' ? 'help' : 'clients');
