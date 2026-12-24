import 'server-only';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { searchText } from '@/db/search';
import { withActor } from '@/db/with-actor';
import { cleanQuery } from '@/lib/search';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { applyModuleProposalTx, moduleScreensByCodesTx } from '@/modules/hdr/api';
import { HdaError } from '../error';
import { type CodeChangeKind, type CodeEntryStatus } from '../pref';
import { codeModuleNotes } from '../schema';
import { requireReader, requireFreshAdmin, parse } from './code-access';

// Модуль hda, слой api: заметки о модулях из сканирования (веха M8c, задача 4; ТЗ FR-CODE-13, 8.12; план M8c,
// решение 14). Применить к справочнику или отклонить может только администратор со свежим входом: применение меняет
// справочник модулей. Отдельный файл с HDA1 (часть К, К7).

export type ModuleNoteItem = {
  moduleCode: string;
  repository: string;
  name: Record<string, string>;
  summary: string;
  dependsOn: string[];
  screens: { code: string; name: Record<string, string> }[];
  status: CodeEntryStatus;
  changeKind: CodeChangeKind;
  /** Отличие от справочника: модуля нет, экраны отличаются, совпадает. */
  directory: 'missing' | 'screens_differ' | 'same';
};

const sameScreens = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Слова могут относиться к разным полям. Коды не исправляем, для переводов берём только значения.
function moduleTerm(term: string) {
  return or(
    searchText(codeModuleNotes.moduleCode, term, 'literal'),
    searchText(codeModuleNotes.summary, term, 'long'),
    sql`exists (select 1 from jsonb_each_text(${codeModuleNotes.name}) as title where ${searchText(sql`title.value`, term)})`,
    sql`exists (select 1 from jsonb_array_elements(${codeModuleNotes.screens}) as screen
      where ${searchText(sql`screen.value ->> 'code'`, term, 'literal')}
      or exists (select 1 from jsonb_each_text(screen.value -> 'name') as label where ${searchText(sql`label.value`, term)}))`,
  );
}

/** Заметки о модулях с отличием от справочника (FR-CODE-13). Читают agent_l2, care, admin. */
export async function listModuleNotes(ctx: StaffContext, input: unknown = {}): Promise<ModuleNoteItem[]> {
  requireReader(ctx);
  const { q } = parse(z.strictObject({ q: z.string().max(120).default('') }), input);
  const terms = [...new Set(cleanQuery(q).split(' ').filter(Boolean))];
  return withActor(ctx.actor, async (tx) => {
    const rows = await tx.select().from(codeModuleNotes).where(and(
      inArray(codeModuleNotes.status, ['draft', 'approved', 'rejected']),
      ...terms.map(moduleTerm),
    )).orderBy(asc(codeModuleNotes.moduleCode)).limit(500);
    const directory = await moduleScreensByCodesTx(
      tx,
      rows.map((row) => row.moduleCode),
    );
    return rows.map((row) => {
      const screens = directory.get(row.moduleCode);
      const normalized = row.screens.map((screen) => ({ code: screen.code, name: { ...screen.name, ru: screen.name.ru ?? screen.code } }));
      return {
        moduleCode: row.moduleCode,
        repository: row.repository,
        name: row.name,
        summary: row.summary,
        dependsOn: row.dependsOn,
        screens: row.screens,
        status: row.status,
        changeKind: row.changeKind,
        directory: screens === undefined ? 'missing' : sameScreens(screens, normalized) ? 'same' : 'screens_differ',
      };
    });
  });
}

const codeInput = z.strictObject({ code: z.string().min(1).max(80) });

/** Утвердить заметку о модуле: предложение применяется к справочнику модулей. Только администратор со свежим входом. */
export async function approveModuleNote(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const { code } = parse(codeInput, input);
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx.select().from(codeModuleNotes).where(eq(codeModuleNotes.moduleCode, code)).limit(1).for('update');
    if (!row || row.status === 'removed') throw new HdaError('not_found');
    const applied = await applyModuleProposalTx(tx, { code, name: row.name, screens: row.screens });
    if (row.status !== 'approved')
      await tx.update(codeModuleNotes).set({ status: 'approved', decidedBy: ctx.actor.userId, decidedOn: sql`now()` }).where(eq(codeModuleNotes.noteId, row.noteId));
    await writeAudit(tx, { action: 'code.module_approved', objectType: 'code_module_note', objectId: row.noteId, diff: { module: code, applied } });
  });
}

/** Отклонить заметку о модуле: справочник не меняется. Только администратор со свежим входом. */
export async function rejectModuleNote(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const { code } = parse(codeInput, input);
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx.select().from(codeModuleNotes).where(eq(codeModuleNotes.moduleCode, code)).limit(1).for('update');
    if (!row || row.status === 'removed') throw new HdaError('not_found');
    if (row.status === 'rejected') return;
    await tx.update(codeModuleNotes).set({ status: 'rejected', decidedBy: ctx.actor.userId, decidedOn: sql`now()` }).where(eq(codeModuleNotes.noteId, row.noteId));
    await writeAudit(tx, { action: 'code.module_rejected', objectType: 'code_module_note', objectId: row.noteId, diff: { module: code } });
  });
}
