import 'server-only';
import type { StaffActor } from '@/db/with-actor';
import { type FileModule, type ImportCounts, type ImportMode, type ImportPlan, type ImportSource, importModulesTx, type ModuleProblem, previewImportTx, structureProblems } from '../core/import';
import { type ModuleRecord, modulesFile } from '../input';

// Загрузка справочника модулей из выгрузки Smartup (команда hub modules:import, план M2, задача 10).
// Справочник меняет только администратор портала (политики RLS): команда консоли действует от его имени.
// Ошибки файла называют номер записи и строку, справочник при ошибке не меняется. Загрузка с экрана: api/modules.ts.

export type ImportResult = ({ ok: true; hidden: ImportPlan['hidden'] } & ImportCounts) | { ok: false; problems: string[] };

/** Номер строки (с 1) каждого элемента верхнего массива JSON: для сообщений об ошибках. */
export function elementLines(text: string): number[] {
  const lines: number[] = [];
  let line = 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let expectValue = false;
  for (const char of text) {
    if (char === '\n') line += 1;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (depth === 1 && expectValue && !/\s|,|\]/.test(char)) {
      lines.push(line);
      expectValue = false;
    }
    if (char === '"') inString = true;
    else if (char === '[' || char === '{') {
      depth += 1;
      if (depth === 1) expectValue = true;
    } else if (char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 1) expectValue = true;
  }
  return lines;
}

/** Строка ошибки разбора JSON: Node пишет "(line N column M)", иначе считается по позиции. */
function syntaxLine(text: string, message: string): number | null {
  const line = /line (\d+)/.exec(message)?.[1];
  if (line) return Number(line);
  const position = /position (\d+)/.exec(message)?.[1];
  return position ? text.slice(0, Number(position)).split('\n').length : null;
}

/** Сколько ошибок файла называется за раз. */
const PROBLEMS_SHOWN = 20;

/** Ошибка файла словами для консоли. */
function problemText(problem: ModuleProblem, where: string): string {
  switch (problem.code) {
    case 'json':
      return `Файл не JSON${problem.line ? `: строка ${problem.line}` : ''}`;
    case 'list':
      return problem.detail ?? 'ожидается массив модулей';
    case 'field':
      return `${where}: ${problem.field ?? 'запись'}: ${problem.detail ?? ''}`;
    case 'duplicate':
      return `${where}: код ${problem.module} уже был в записи ${problem.first}`;
    case 'parent_missing':
      return `${where}: родитель ${problem.module} не найден в файле`;
    case 'parent_cycle':
      return `${where}: родители модуля ${problem.module} замыкаются в круг`;
  }
}

const recordText = (problem: ModuleProblem) => `запись ${problem.record}${problem.line ? `, строка ${problem.line}` : ''}`;

/** Повторы кодов, родитель вне файла и циклы родителей словами: проверка файла начальных данных пилота. */
export function moduleStructureProblems(records: readonly ModuleRecord[], where: (index: number) => string): string[] {
  return structureProblems(records).map((problem) => problemText(problem, where((problem.record ?? 1) - 1)));
}

type Parsed = { ok: true; records: FileModule[]; lines: number[] } | { ok: false; problems: ModuleProblem[] };

/** Разбор файла: записи по схеме и номера их строк. */
function parseModulesFile(text: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const line = syntaxLine(text, error instanceof Error ? error.message : '');
    return { ok: false, problems: [{ code: 'json', ...(line ? { line } : {}) }] };
  }
  const parsed = modulesFile.safeParse(data);
  const lines = elementLines(text);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => {
        const [first, ...rest] = issue.path;
        if (typeof first !== 'number') return { code: 'list', detail: issue.message };
        const field = rest.join('.');
        return { code: 'field', record: first + 1, line: lines[first], ...(field ? { field } : {}), detail: issue.message };
      }),
    };
  const raw = data as Record<string, unknown>[];
  return { ok: true, lines, records: parsed.data.map((record, i) => ({ ...record, omitted: (['parentCode', 'screens'] as const).filter((key) => raw[i]?.[key] === undefined) })) };
}

export type FileOutcome = { ok: true; plan: ImportPlan } | { ok: false; problems: ModuleProblem[] };

/** Разбор файла и загрузка или предпросмотр (write: false). Ошибки с номерами строк, не больше PROBLEMS_SHOWN. */
export async function runModulesFile(actor: StaffActor, text: string, mode: ImportMode, write: { source: ImportSource; digest?: string } | false): Promise<FileOutcome> {
  const parsed = parseModulesFile(text);
  if (!parsed.ok) return { ok: false, problems: parsed.problems.slice(0, PROBLEMS_SHOWN) };
  const request = { records: parsed.records, mode };
  const outcome = write ? await importModulesTx(actor, request, write.source, write.digest) : await previewImportTx(actor, request);
  if (outcome.ok) return outcome;
  return { ok: false, problems: outcome.problems.slice(0, PROBLEMS_SHOWN).map((problem) => ({ ...problem, ...(problem.record ? { line: parsed.lines[problem.record - 1] } : {}) })) };
}

/** Загрузка из консоли: файл это весь справочник, отсутствующие модули скрываются. dryRun: только посчитать. */
export async function importModules(actor: StaffActor, text: string, source: ImportSource, opts: { dryRun?: boolean } = {}): Promise<ImportResult> {
  if (actor.type !== 'staff' || actor.staffRole !== 'admin') throw new Error('Справочник загружает только администратор');
  const outcome = await runModulesFile(actor, text, 'replace', opts.dryRun ? false : { source });
  if (!outcome.ok) return { ok: false, problems: outcome.problems.map((problem) => problemText(problem, recordText(problem))) };
  const { added, updated, hidden } = outcome.plan;
  return { ok: true, added: added.length, updated: updated.length, passive: hidden.length, hidden };
}
