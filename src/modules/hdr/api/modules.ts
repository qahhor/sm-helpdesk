import 'server-only';
import * as z from 'zod';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import type { ImportCounts, ImportPlan, ModuleProblem } from '../core/import';
import { createModuleTx, listDirectoryTx, type ModuleDirectoryRow, moveModuleTx, setModuleStateTx, updateModuleTx } from '../core/modules';
import { HdrError } from '../error';
import { moduleCreateInput, moduleIdInput, moduleMoveInput, moduleStateInput, modulesImportInput, moduleUpdateInput } from '../input';
import { moduleCatalog } from '../api';
import { runModulesFile } from './import';

// Справочник модулей продукта для экрана настроек (FR-ADM-04; план HDR2, 0.1): список, правка, порядок, скрытие,
// загрузка с предпросмотром и выгрузка. Читает и меняет администратор, изменение требует свежего входа.

export type { ImportPlan, ModuleProblem, PlanField } from '../core/import';
export type { ModuleDirectoryRow } from '../core/modules';
export { MODULES_FILE_MAX_BYTES } from '../input';

function requireAdmin(ctx: StaffContext): void {
  if (ctx.actor.staffRole !== 'admin') throw new HdrError('forbidden');
}
function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdrError('stale_session');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdrError('invalid_input', [...new Set(parsed.error.issues.map((issue) => issue.path[0]).filter((key): key is string => typeof key === 'string'))]);
  return parsed.data;
}

/** Весь справочник, со скрытыми, в порядке показа. */
export async function listModuleDirectory(ctx: StaffContext): Promise<ModuleDirectoryRow[]> {
  requireAdmin(ctx);
  return listDirectoryTx(ctx.actor);
}

/** Модуль для страницы правки. Нет такого или идентификатор негоден: null. */
export async function readModule(ctx: StaffContext, moduleId: unknown): Promise<ModuleDirectoryRow | null> {
  requireAdmin(ctx);
  const id = moduleIdInput.safeParse({ moduleId });
  return id.success ? ((await listDirectoryTx(ctx.actor)).find((row) => row.moduleId === id.data.moduleId) ?? null) : null;
}

export async function createModule(ctx: StaffContext, input: unknown): Promise<{ moduleId: string }> {
  requireFreshAdmin(ctx);
  return createModuleTx(ctx.actor, parse(moduleCreateInput, input));
}

export async function updateModule(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  await updateModuleTx(ctx.actor, parse(moduleUpdateInput, input));
}

export async function setModuleState(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(moduleStateInput, input);
  await setModuleStateTx(ctx.actor, data.moduleId, data.state);
}

export async function moveModule(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(moduleMoveInput, input);
  await moveModuleTx(ctx.actor, data.moduleId, data.direction);
}

export type ImportPreview = ({ ok: true } & ImportPlan) | { ok: false; problems: ModuleProblem[] };

/** Что изменит файл. Ничего не пишет. */
export async function previewModulesImport(ctx: StaffContext, input: unknown): Promise<ImportPreview> {
  requireFreshAdmin(ctx);
  const data = parse(modulesImportInput, input);
  const outcome = await runModulesFile(ctx.actor, data.text, data.mode, false);
  return outcome.ok ? { ok: true, ...outcome.plan } : outcome;
}

/** Загрузка по показанному предпросмотру. Справочник с тех пор изменился: changed, ничего не записано. */
export async function applyModulesImport(ctx: StaffContext, input: unknown): Promise<({ ok: true } & ImportCounts) | { ok: false; problems: ModuleProblem[] }> {
  requireFreshAdmin(ctx);
  const { text, mode, digest } = parse(modulesImportInput.required({ digest: true }), input);
  const outcome = await runModulesFile(ctx.actor, text, mode, { source: 'screen', digest });
  if (!outcome.ok) return outcome;
  return { ok: true, added: outcome.plan.added.length, updated: outcome.plan.updated.length, passive: outcome.plan.hidden.length };
}

/**
 * Действующие модули в формате файла загрузки, в порядке показа. Скрытых в файле нет: загрузка вернула бы их в списки.
 * Скрытый родитель поэтому тоже не называется.
 */
export async function exportModules(ctx: StaffContext): Promise<string> {
  requireAdmin(ctx);
  const rows = (await moduleCatalog(ctx.actor)).filter((row) => row.state === 'active');
  const codes = new Set(rows.map((row) => row.code));
  const records = rows.map((row) => ({ code: row.code, parentCode: row.parentCode && codes.has(row.parentCode) ? row.parentCode : null, name: row.name, screens: row.screens }));
  return JSON.stringify(records, null, 2) + '\n';
}
