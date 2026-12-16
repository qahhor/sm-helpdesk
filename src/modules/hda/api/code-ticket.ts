import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext } from '@/modules/hdc/api';
import { createSolutionFromCodeEntryTx } from '@/modules/hdk/api/from-code';
import type { TemplateLabels } from '@/modules/hdk/api/doc';
import { templateCandidateLines, templateMatchCode } from '@/modules/hdk/api/signature-text';
import { canBindSolutions, canBindSolutionsTx } from '@/modules/hdk/api/levels';
import { type TicketCodeFacts, ticketCodeFactsTx } from '@/modules/hdt/api/solution-source';
import { isTicketFacts, type TicketFacts } from '@/modules/hdt/api/ticket-facts';
import { LOCALES } from '@/i18n/locales';
import { codeEntryKey } from '../code/report';
import { codeTemplateMatchesTx } from './code-match';
import { HdaError } from '../error';
import { CODE_READER_ROLES, type CodeLocation } from '../pref';
import { codeErrorEntries, codeErrorTemplates } from '../schema';
import { requireReader, parse } from './code-access';
import { entryByKeyTx } from './code-catalog';

// Модуль hda, слой api: блок "Что известно по коду" в обращении и решение из записи каталога (веха M8c, задача 6;
// FR-CODE-06, 07, 11; решения 16, 17). Отдельный файл с HDA1 (часть К, К7).

// --- Блок "Что известно по коду" и решение из записи (задача 6; FR-CODE-06, 07, 11; решения 16, 17) ---

export type TicketCodeEntry = {
  key: string;
  code: string | null;
  status: 'draft' | 'approved';
  conditions: string;
  whatToCheck: string[];
  raisedIn: CodeLocation[];
  /** Как запись найдена: по сигнатуре обращения или по совпадению шаблона со строкой обращения. */
  match: 'signature' | 'template';
};

export type TicketCodeKnowledge =
  | { view: 'full'; entries: TicketCodeEntry[]; canCreateSolution: boolean }
  | { view: 'checks'; checks: { key: string; whatToCheck: string[] }[] }
  | { view: 'none' };

/** Сколько записей показывает блок. */
const TICKET_ENTRIES_MAX = 5;

/**
 * Блок "Что известно по коду" (FR-CODE-06, 11): agent_l2, care, admin видят утверждённую запись по сигнатуре обращения
 * и записи, чьи шаблоны совпали со строками обращения (черновики с пометкой "не проверено"); первая линия только "что
 * проверить" утверждённой записи по сигнатуре; product ничего.
 */
export async function ticketCodeKnowledge(ctx: StaffContext, input: unknown): Promise<TicketCodeKnowledge> {
  const { number } = parse(z.strictObject({ number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }), input);
  const view = codeViewOf(ctx);
  if (view === 'none') return { view: 'none' };
  return withActor(ctx.actor, async (tx) => {
    const facts = await ticketCodeFactsTx(tx, number);
    if (!facts) throw new HdaError('not_found');
    return codeKnowledgeTx(tx, facts, view);
  });
}

/**
 * То же по сведениям, которые страница уже прочитала (getAgentTicket под тем же актором; аудит удобства 06.12.2026,
 * П3; решение 0319): обращение не перечитывается, записи кода читаются под актором сотрудника, как раньше. Права те
 * же: agent_l2, care, admin целиком, первая линия только "что проверить", product ничего.
 */
export async function ticketCodeKnowledgeFor(ctx: StaffContext, facts: TicketFacts): Promise<TicketCodeKnowledge> {
  if (!isTicketFacts(facts)) throw new HdaError('invalid_input');
  const view = codeViewOf(ctx);
  if (view === 'none') return { view: 'none' };
  return withActor(ctx.actor, (tx) => codeKnowledgeTx(tx, facts, view));
}

/** Что из знаний кода видит роль: всё, только "что проверить" или ничего. Не сотрудник: forbidden. */
function codeViewOf(ctx: StaffContext): 'full' | 'checks' | 'none' {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
  const role = ctx.actor.staffRole;
  if ((CODE_READER_ROLES as readonly string[]).includes(role)) return 'full';
  return role === 'agent_l1' ? 'checks' : 'none';
}

async function codeKnowledgeTx(tx: Tx, facts: TicketCodeFacts, view: 'full' | 'checks'): Promise<TicketCodeKnowledge> {
  if (view === 'checks') {
    if (!facts.errorSignature) return { view: 'checks', checks: [] };
    const rows = await tx.execute<{ key: string; what_to_check: string[] }>(sql`select key, what_to_check from hda_code_checks where signature = ${facts.errorSignature} order by key limit ${TICKET_ENTRIES_MAX}`);
    return { view: 'checks', checks: rows.rows.map((row) => ({ key: row.key, whatToCheck: row.what_to_check })) };
  }
  const lines = templateCandidateLines({ errorText: facts.errorText, description: facts.description });
  // Код и строки те же, что у сигнатуры обращения, и то же сопоставление базы (находка M2).
  const code = templateMatchCode({ text: facts.description, errorCode: facts.errorCode, errorText: facts.errorText });
  const columns = { key: codeErrorEntries.key, code: codeErrorEntries.code, status: codeErrorEntries.status, conditions: codeErrorEntries.conditions, whatToCheck: codeErrorEntries.whatToCheck, raisedIn: codeErrorEntries.raisedIn, signature: codeErrorEntries.signature };
  const bySignature = facts.errorSignature
    ? await tx.select(columns).from(codeErrorEntries).where(and(eq(codeErrorEntries.signature, facts.errorSignature), eq(codeErrorEntries.status, 'approved'))).limit(1)
    : [];
  const matched = (await codeTemplateMatchesTx(tx, { code, lines, statuses: ['draft', 'approved'] }))
    .sort((a, b) => Number(b.status === 'approved') - Number(a.status === 'approved') || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, TICKET_ENTRIES_MAX);
  const found = matched.length > 0 ? await tx.select(columns).from(codeErrorEntries).where(inArray(codeErrorEntries.entryId, matched.map((m) => m.entryId))) : [];
  const byTemplate = matched.flatMap((m) => found.filter((row) => row.key === m.key));
  const seen = new Set<string>();
  const entries: TicketCodeEntry[] = [];
  for (const [row, match] of [...bySignature.map((r) => [r, 'signature'] as const), ...byTemplate.map((r) => [r, 'template'] as const)]) {
    if (seen.has(row.key) || entries.length >= TICKET_ENTRIES_MAX) continue;
    seen.add(row.key);
    entries.push({ key: row.key, code: row.code, status: row.status as 'draft' | 'approved', conditions: row.conditions, whatToCheck: row.whatToCheck, raisedIn: row.raisedIn, match });
  }
  // Черновик из записи ложится во "Внутреннее" и привязывает сигнатуру записи: кнопка у того, у кого там есть право
  // app.kb_can_bind (уровень пространства вместо роли: решения 0221 и 0224).
  return { view: 'full', entries, canCreateSolution: await canBindSolutionsTx(tx, 'internal') };
}

const solutionInput = z.strictObject({ key: codeEntryKey, locale: z.enum(LOCALES) });
/** Подстановка в заголовке решения: место значения, которое у каждого клиента своё. */
const PLACEHOLDER_TEXT = '...';

/**
 * "Создать решение из записи" (FR-CODE-07): черновик решения для клиентов из утверждённой записи. В черновик идут
 * только заголовок из шаблона (подстановки заменены многоточием), причина у пользователя и "что проверить"; ключ,
 * код ошибки, условия и место в коде не попадают. Сигнатура записи привязывается к решению.
 */
export async function createSolutionFromCodeEntry(ctx: StaffContext, input: unknown, labels: TemplateLabels, newId: () => string): Promise<{ number: number; signature: 'bound' | 'taken' }> {
  requireReader(ctx);
  if (!(await canBindSolutions(ctx, 'internal'))) throw new HdaError('forbidden');
  const data = parse(solutionInput, input);
  return withActor(ctx.actor, async (tx) => {
    const row = await entryByKeyTx(tx, data.key, { lock: true });
    if (!row || row.status !== 'approved') throw new HdaError('not_found');
    const templates = await tx.select({ locale: codeErrorTemplates.locale, template: codeErrorTemplates.template }).from(codeErrorTemplates).where(eq(codeErrorTemplates.entryId, row.entryId));
    const template = templates.find((t) => t.locale === data.locale) ?? templates.find((t) => t.locale === 'ru') ?? templates[0];
    const title = (template?.template ?? row.userCause).replace(/\{[A-Za-z_][A-Za-z0-9_]{0,39}\}/g, PLACEHOLDER_TEXT).replace(/\s+/g, ' ').trim().slice(0, 140);
    const outcome = await createSolutionFromCodeEntryTx(
      tx,
      ctx.actor,
      {
        locale: data.locale,
        title,
        problem: row.userCause,
        steps: row.whatToCheck.slice(0, 12),
        moduleId: row.moduleId,
        entryId: row.entryId,
        entryKey: row.key,
        signature: row.signature,
        sampleCode: row.code ?? '',
        sample: title.slice(0, 300),
      },
      labels,
      newId,
    );
    return { number: outcome.number, signature: outcome.signature };
  });
}
