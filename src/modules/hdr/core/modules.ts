import 'server-only';
import { asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { HdrError } from '../error';
import { type LocalizedText, productModules } from '../schema';
import { stable } from '../util';

// Модуль hdr, слой core: справочник модулей продукта с экрана настроек (FR-ADM-04; план HDR2, 0.1). Роль проверяет слой
// api, база повторяет проверку политикой. Удаления нет: на модуль ссылаются обращения и статьи, он скрывается.

export type ModuleDirectoryRow = { moduleId: string; code: string; name: LocalizedText; parentId: string | null; screens: number; state: 'active' | 'passive' };

/** Порядок справочника во всех списках портала. */
export const inModuleOrder = [asc(productModules.orderNo), asc(productModules.code)] as const;

const columns = {
  moduleId: productModules.moduleId,
  code: productModules.code,
  name: productModules.name,
  parentId: productModules.parentId,
  screens: sql<number>`jsonb_array_length(${productModules.screens})`,
  state: productModules.state,
};

/** Изменения справочника идут по одному: занятый код, круг родителей и порядок проверяются под этой блокировкой. */
export async function lockModulesTx(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hdr.modules'))`);
}

/** Место после последнего модуля. */
export async function nextOrderTx(tx: Tx): Promise<number> {
  const [last] = await tx.select({ orderNo: sql<number>`coalesce(max(${productModules.orderNo}), 0)::int` }).from(productModules);
  return (last?.orderNo ?? 0) + 1;
}

const listTx = (tx: Tx): Promise<ModuleDirectoryRow[]> => tx.select(columns).from(productModules).orderBy(...inModuleOrder);

export function listDirectoryTx(actor: StaffActor): Promise<ModuleDirectoryRow[]> {
  return withActor(actor, listTx);
}

/** Код родителя для журнала. Родителя нет в справочнике или он вложен в сам модуль: ошибка у поля. */
function parentCode(list: readonly ModuleDirectoryRow[], parentId: string | null, moduleId?: string): string | null {
  if (parentId === null) return null;
  const byId = new Map(list.map((row) => [row.moduleId, row]));
  const seen = new Set<string>();
  for (let next: string | null = parentId; next && !seen.has(next); next = byId.get(next)?.parentId ?? null) {
    if (next === moduleId) throw new HdrError('invalid_input', ['parentId']);
    seen.add(next);
  }
  const parent = byId.get(parentId);
  if (!parent) throw new HdrError('invalid_input', ['parentId']);
  return parent.code;
}

export async function createModuleTx(actor: StaffActor, input: { code: string; name: LocalizedText; parentId: string | null }): Promise<{ moduleId: string }> {
  return withActor(actor, async (tx) => {
    await lockModulesTx(tx);
    const list = await listTx(tx);
    // Разбор обращения сверяет код без учёта регистра: два кода, отличающиеся регистром, он бы не различил.
    if (list.some((row) => row.code.toLowerCase() === input.code.toLowerCase())) throw new HdrError('code_taken');
    const parent = parentCode(list, input.parentId);
    const [created] = await tx.insert(productModules).values({ ...input, orderNo: await nextOrderTx(tx) }).returning({ moduleId: productModules.moduleId });
    if (!created) throw new Error('hdr: модуль не добавлен');
    await writeAudit(tx, { action: 'modules.created', objectType: 'module', objectId: created.moduleId, diff: { code: input.code, name: input.name, parent } });
    return created;
  });
}

export async function updateModuleTx(actor: StaffActor, input: { moduleId: string; name: LocalizedText; parentId: string | null }): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockModulesTx(tx);
    const list = await listTx(tx);
    const before = list.find((row) => row.moduleId === input.moduleId);
    if (!before) throw new HdrError('not_found');
    const parent = parentCode(list, input.parentId, input.moduleId);
    const diff = {
      ...(stable(before.name) === stable(input.name) ? {} : { name: { from: before.name, to: input.name } }),
      ...(before.parentId === input.parentId ? {} : { parent: { from: list.find((row) => row.moduleId === before.parentId)?.code ?? null, to: parent } }),
    };
    if (Object.keys(diff).length === 0) return;
    await tx.update(productModules).set({ name: input.name, parentId: input.parentId }).where(eq(productModules.moduleId, input.moduleId));
    await writeAudit(tx, { action: 'modules.updated', objectType: 'module', objectId: input.moduleId, diff: { code: before.code, ...diff } });
  });
}

/** Скрыть или вернуть. Записи, которые ссылаются на модуль, не меняются. */
export async function setModuleStateTx(actor: StaffActor, moduleId: string, state: 'active' | 'passive'): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockModulesTx(tx);
    const before = (await listTx(tx)).find((row) => row.moduleId === moduleId);
    if (!before) throw new HdrError('not_found');
    if (before.state === state) return;
    await tx.update(productModules).set({ state }).where(eq(productModules.moduleId, moduleId));
    await writeAudit(tx, { action: state === 'active' ? 'modules.restored' : 'modules.hidden', objectType: 'module', objectId: moduleId, diff: { code: before.code } });
  });
}

/**
 * Поменять местами с соседним действующим модулем: скрытые в списках не видны, шаг через них выглядел бы пустым.
 * Справочник нумеруется подряд. Край списка и скрытый модуль: ничего.
 */
export async function moveModuleTx(actor: StaffActor, moduleId: string, direction: 'up' | 'down'): Promise<void> {
  await withActor(actor, async (tx) => {
    await lockModulesTx(tx);
    const list = await tx.select({ moduleId: productModules.moduleId, code: productModules.code, state: productModules.state, orderNo: productModules.orderNo }).from(productModules).orderBy(...inModuleOrder);
    const index = list.findIndex((row) => row.moduleId === moduleId);
    const moved = list[index];
    if (!moved) throw new HdrError('not_found');
    if (moved.state !== 'active') return;
    const step = direction === 'up' ? -1 : 1;
    let target = index + step;
    while (list[target] && list[target]!.state !== 'active') target += step;
    const other = list[target];
    if (!other) return;
    list[index] = other;
    list[target] = moved;
    for (const [position, row] of list.entries())
      if (row.orderNo !== position + 1) await tx.update(productModules).set({ orderNo: position + 1 }).where(eq(productModules.moduleId, row.moduleId));
    await writeAudit(tx, { action: 'modules.moved', objectType: 'module', objectId: moduleId, diff: { code: moved.code, direction } });
  });
}
