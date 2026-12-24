import 'server-only';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { HdrError } from '../error';
import type { ModuleRecord } from '../input';
import { type LocalizedText, type ModuleScreen, productModules } from '../schema';
import { stable } from '../util';
import { inModuleOrder, lockModulesTx } from './modules';

// Модуль hdr, слой core: загрузка справочника модулей файлом одной транзакцией. Модули сверяются по коду. Сначала
// считается план (что добавится, изменится и скроется), запись идёт строго по нему: предпросмотр и загрузка не
// расходятся (план HDR2, 0.1).
//
// replace: файл это весь справочник. Отсутствующие в файле скрываются, порядок берётся из файла.
// merge: файл дополняет справочник. Ничего не скрывается; не названные в записи родитель, экраны и переводы остаются.

export type ImportCounts = { added: number; updated: number; passive: number };
export type ImportSource = 'cli' | 'screen';
export type ImportMode = 'merge' | 'replace';
/** Запись файла. omitted: поля, которых в записи не было (схема подставляет им пустые значения). */
export type FileModule = ModuleRecord & { omitted?: readonly ('parentCode' | 'screens')[] };

export type PlanField = 'name' | 'parent' | 'screens' | 'state';
export type ImportPlan = {
  added: { code: string; name: string }[];
  updated: { code: string; name: string; fields: PlanField[] }[];
  hidden: { code: string; name: string }[];
  same: number;
  /** Порядок действующих модулей станет другим. */
  reordered: boolean;
  /** Отпечаток плана: загрузка с экрана выполняет ровно то, что показал предпросмотр. */
  digest: string;
};
type Row = { moduleId: string; code: string; parentCode: string | null; name: LocalizedText; screens: ModuleScreen[]; state: 'active' | 'passive'; orderNo: number };
type Resolved = { code: string; parentCode: string | null; name: LocalizedText; screens: ModuleScreen[]; row: Row | undefined; fields: PlanField[]; orderNo: number };

/**
 * Ошибка файла кодом: консоль и экран говорят о ней своими словами. record и first: номер записи с 1; line: строка файла;
 * module: код модуля или ненайденного родителя; detail: пояснение схемы для консоли.
 */
export type ModuleProblem = { code: 'json' | 'list' | 'field' | 'duplicate' | 'parent_missing' | 'parent_cycle'; record?: number; line?: number; field?: string; module?: string; first?: number; detail?: string };

/** Повторы кодов, родитель вне файла и циклы родителей. known: модули справочника, на которые файл может ссылаться. */
export function structureProblems(records: readonly Pick<ModuleRecord, 'code' | 'parentCode'>[], known: readonly { code: string; parentCode: string | null }[] = []): ModuleProblem[] {
  const problems: ModuleProblem[] = [];
  const index = new Map<string, number>();
  records.forEach((record, i) => {
    const first = index.get(record.code);
    if (first !== undefined) problems.push({ code: 'duplicate', record: i + 1, module: record.code, first: first + 1 });
    else index.set(record.code, i);
  });
  const parent = new Map([...known, ...records].map((r) => [r.code, r.parentCode ?? null]));
  records.forEach((record, i) => {
    if (record.parentCode && !parent.has(record.parentCode)) problems.push({ code: 'parent_missing', record: i + 1, module: record.parentCode });
  });
  records.forEach((record, i) => {
    const seen = new Set<string>([record.code]);
    for (let next = parent.get(record.code); next; next = parent.get(next) ?? null) {
      if (seen.has(next)) {
        problems.push({ code: 'parent_cycle', record: i + 1, module: record.code });
        break;
      }
      seen.add(next);
    }
  });
  return problems;
}

async function catalogTx(tx: Tx): Promise<Row[]> {
  const rows = await tx.select().from(productModules).orderBy(...inModuleOrder);
  const codeOf = new Map(rows.map((row) => [row.moduleId, row.code]));
  return rows.map((row) => ({ moduleId: row.moduleId, code: row.code, parentCode: row.parentId ? (codeOf.get(row.parentId) ?? null) : null, name: row.name, screens: row.screens, state: row.state, orderNo: row.orderNo }));
}

/** Записи файла в виде будущих строк справочника. */
function resolve(catalog: readonly Row[], records: readonly FileModule[], mode: ImportMode): Resolved[] {
  const byCode = new Map(catalog.map((row) => [row.code, row]));
  let last = Math.max(0, ...catalog.map((row) => row.orderNo));
  return records.map((record, index) => {
    const row = byCode.get(record.code);
    const keep = mode === 'merge' ? row : undefined;
    const next = {
      code: record.code,
      parentCode: keep && record.omitted?.includes('parentCode') ? keep.parentCode : (record.parentCode ?? null),
      name: keep ? { ...keep.name, ...record.name } : record.name,
      screens: keep && record.omitted?.includes('screens') ? keep.screens : record.screens,
    };
    const fields: PlanField[] = [];
    if (row) {
      if (stable(row.name) !== stable(next.name)) fields.push('name');
      if (row.parentCode !== next.parentCode) fields.push('parent');
      if (stable(row.screens) !== stable(next.screens)) fields.push('screens');
      if (row.state !== 'active') fields.push('state');
    }
    return { ...next, row, fields, orderNo: mode === 'replace' ? index + 1 : (row?.orderNo ?? ++last) };
  });
}

function planOf(catalog: readonly Row[], resolved: readonly Resolved[], mode: ImportMode): ImportPlan {
  const inFile = new Set(resolved.map((r) => r.code));
  const kept = catalog.filter((row) => row.state === 'active' && inFile.has(row.code)).map((row) => row.code);
  const keptSet = new Set(kept);
  const plan = {
    added: resolved.filter((r) => !r.row).map((r) => ({ code: r.code, name: r.name.ru })),
    updated: resolved.filter((r) => r.fields.length > 0).map((r) => ({ code: r.code, name: r.name.ru, fields: r.fields })),
    hidden: mode === 'replace' ? catalog.filter((row) => row.state === 'active' && !inFile.has(row.code)).map((row) => ({ code: row.code, name: row.name.ru })) : [],
    same: resolved.filter((r) => r.row && r.fields.length === 0).length,
    reordered: mode === 'replace' && kept.join('\n') !== resolved.filter((r) => keptSet.has(r.code)).map((r) => r.code).join('\n'),
  };
  return { ...plan, digest: createHash('sha256').update(stable([mode, plan, resolved.map((r) => [r.code, r.parentCode, r.name, r.screens])])).digest('hex') };
}

export type ImportOutcome = { ok: true; plan: ImportPlan } | { ok: false; problems: ModuleProblem[] };
export type ImportRequest = { records: readonly FileModule[]; mode: ImportMode };

async function prepareTx(tx: Tx, { records, mode }: ImportRequest) {
  const catalog = await catalogTx(tx);
  const resolved = resolve(catalog, records, mode);
  const problems = structureProblems(resolved, mode === 'merge' ? catalog : []);
  return { catalog, resolved, problems, plan: planOf(catalog, resolved, mode) };
}

/** Что сделает загрузка. Ничего не пишет. */
export async function previewImportTx(actor: StaffActor, request: ImportRequest): Promise<ImportOutcome> {
  return withActor(actor, async (tx) => {
    const { problems, plan } = await prepareTx(tx, request);
    return problems.length > 0 ? { ok: false, problems } : { ok: true, plan };
  });
}

/**
 * source: откуда пришла загрузка; журнал аудита называет и администратора, и путь (консоль или экран). digest: отпечаток
 * показанного плана; справочник с тех пор изменился: changed, ничего не записано.
 */
export async function importModulesTx(actor: StaffActor, request: ImportRequest, source: ImportSource, digest?: string): Promise<ImportOutcome> {
  return withActor(actor, async (tx): Promise<ImportOutcome> => {
    await lockModulesTx(tx);
    const { catalog, resolved, problems, plan } = await prepareTx(tx, request);
    if (problems.length > 0) return { ok: false, problems };
    if (digest !== undefined && digest !== plan.digest) throw new HdrError('changed');
    const ids = new Map(catalog.map((row) => [row.code, row.moduleId]));
    for (const item of resolved) {
      if (item.row) {
        if (item.fields.length === 0 && item.row.orderNo === item.orderNo) continue;
        await tx.update(productModules).set({ name: item.name, screens: item.screens, state: 'active', orderNo: item.orderNo }).where(eq(productModules.moduleId, item.row.moduleId));
        continue;
      }
      const [row] = await tx.insert(productModules).values({ code: item.code, name: item.name, screens: item.screens, orderNo: item.orderNo }).returning({ moduleId: productModules.moduleId });
      if (!row) throw new Error('hdr: модуль не добавлен');
      ids.set(item.code, row.moduleId);
    }
    // Родитель вторым проходом: он может стоять в файле ниже.
    for (const item of resolved)
      if (item.row ? item.fields.includes('parent') : item.parentCode)
        await tx
          .update(productModules)
          .set({ parentId: item.parentCode ? (ids.get(item.parentCode) ?? null) : null })
          .where(eq(productModules.code, item.code));
    for (const { code } of plan.hidden) await tx.update(productModules).set({ state: 'passive' }).where(eq(productModules.code, code));
    const counts: ImportCounts = { added: plan.added.length, updated: plan.updated.length, passive: plan.hidden.length };
    await writeAudit(tx, { action: 'modules.imported', objectType: 'module', objectId: 'catalog', diff: { ...counts, source, ...(source === 'screen' ? { mode: request.mode } : {}) } });
    return { ok: true, plan };
  });
}
