import 'server-only';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { writeAudit } from './audit';
import { HdcError } from './error';
import { readSetting, readSettingTx, writeSettingTx } from './settings';
import { adminGuards, type StaffContext } from './staff-session';

// Описание настроек портала (план HDC2, 1.1; решение 0658). Модуль описывает свои настройки в api/setting-defs.ts, сводит
// их src/settings-registry.ts. Ядро знает только вид описания: что это за код, чьё это, где меняется и чем грозит.
//
// Настройка-значение (срок, список, предел) описана кодом, владельцем и экраном: разбор значения остаётся у модуля.
// Функция (включено или выключено, один из режимов) описана целиком: умолчание, риск, способ изменения. Её состояние
// читает readFunction, поэтому экран "Функции" и сам портал видят одно и то же.

export type SettingOwner = 'hdc' | 'hdu' | 'hdr' | 'hdt' | 'hdk' | 'hdi' | 'hdn' | 'hdp' | 'hda' | 'hdw' | 'hdh';

type Base = {
  code: string;
  owner: SettingOwner;
  /** Экран, где значение меняют. null: экрана нет, меняют командой консоли или начальными данными. */
  screen: string | null;
};
export type ValueDef = Base & { kind: 'value' };

type FunctionBase = Base & {
  /** Ключ подписи: agent.settings.functions.items.<key>. */
  key: string;
  group: string;
  /** Ослабляет защиту, открывает данные модели или внешней системе, удаляет данные, звонит клиентам: подтверждение и сигнал. */
  sensitive: boolean;
  /**
   * here: на экране "Функции". screen: на своём экране, потому что вместе с функцией меняется другое (основание, пороги,
   * сессии). console: только командой hub settings:set, ошибка стоит слишком дорого.
   */
  edit: 'here' | 'screen' | 'console';
  /** Ключ функции, без которой эта не действует. */
  needs?: string;
};
export type SwitchDef = FunctionBase & {
  kind: 'switch';
  fallback: boolean;
  /** Составное значение: как понять, что функция включена. */
  on?: (raw: unknown) => boolean;
};
export type ModeDef = FunctionBase & { kind: 'mode'; options: readonly string[]; fallback: string };
export type FunctionDef = SwitchDef | ModeDef;
export type SettingDef = ValueDef | FunctionDef;

export const valueDefs = (owner: SettingOwner, screens: Record<string, string | null>): ValueDef[] =>
  Object.entries(screens).map(([code, screen]) => ({ kind: 'value', code, owner, screen }));

/** Состояние функции по сохранённому значению. Нет строки или значение непонятно: умолчание. */
export function functionValue(def: SwitchDef, raw: unknown): boolean;
export function functionValue(def: ModeDef, raw: unknown): string;
export function functionValue(def: FunctionDef, raw: unknown): boolean | string;
export function functionValue(def: FunctionDef, raw: unknown): boolean | string {
  if (def.kind === 'mode') return typeof raw === 'string' && def.options.includes(raw) ? raw : def.fallback;
  if (def.on) return def.on(raw);
  return typeof raw === 'boolean' ? raw : def.fallback;
}

export async function readFunction(def: SwitchDef): Promise<boolean> {
  return functionValue(def, await readSetting(def.code));
}

/** То же в транзакции вызывающего: только система или администратор (см. readSettingTx). */
export async function readFunctionTx(tx: Tx, def: SwitchDef): Promise<boolean> {
  return functionValue(def, await readSettingTx(tx, def.code));
}

const { requireFreshAdmin } = adminGuards(HdcError);

function checkedValue(def: FunctionDef, value: unknown): boolean | string {
  if (def.kind === 'mode' ? typeof value !== 'string' || !def.options.includes(value) : typeof value !== 'boolean' || def.on !== undefined) throw new HdcError('invalid_input');
  return value as boolean | string;
}

/**
 * Меняет функцию с экрана "Функции": администратор со свежим входом. Чувствительная требует подтверждения: экран
 * показывает последствия и передаёт confirmed. Функция, которую меняют в другом месте, отклоняется.
 */
export async function setFunction(ctx: StaffContext, def: FunctionDef, input: { value: unknown; confirmed: boolean }): Promise<void> {
  const actor = requireFreshAdmin(ctx);
  if (def.edit !== 'here') throw new HdcError('forbidden');
  const value = checkedValue(def, input.value);
  if (def.sensitive && !input.confirmed) throw new HdcError('invalid_input');
  if (functionValue(def, await readSetting(def.code)) === value) return;
  await withActor(actor, (tx) => writeSettingTx(tx, def.code, value));
}

export const CONSOLE_REASON_MIN = 5;

/**
 * Меняет функцию командой консоли: только те, что с экрана не меняются. Действует от имени администратора, которого
 * назвал человек у консоли, с основанием в журнале. Возвращает прежнее состояние.
 */
export async function setFunctionFromConsole(ctx: StaffContext, def: FunctionDef, value: unknown, reason: string): Promise<boolean | string> {
  const actor = requireFreshAdmin(ctx);
  if (def.edit !== 'console') throw new HdcError('forbidden');
  const next = checkedValue(def, value);
  const why = reason.trim();
  if ([...why].length < CONSOLE_REASON_MIN || why.length > 300) throw new HdcError('invalid_input');
  return withActor(actor, async (tx) => {
    const before = functionValue(def, await readSettingTx(tx, def.code));
    if (before === next) return before;
    await writeSettingTx(tx, def.code, next, { audit: false });
    await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: def.code, diff: { code: def.code, from: before, to: next, reason: why, via: 'console' } });
    return before;
  });
}
