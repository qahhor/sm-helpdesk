import 'server-only';
import { and, asc, count, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { containsText } from '@/db/contains';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { CODE_TEMPLATE_LOCALES, codeEntryKey, normalizeCodeText, templateViolations, textViolations } from '../code/report';
import { HdaError } from '../error';
import { CODE_CHANGE_KINDS, CODE_ENTRY_STATUSES, CODE_KINDS, type CodeChangeKind, type CodeEntryStatus, type CodeKind, type CodeLocation } from '../pref';
import { codeErrorEntries, codeErrorTemplates, codeScans } from '../schema';
import { requireReader, parse } from './code-access';

// Модуль hda, слой api: очередь "Знания из кода" и карточка записи каталога ошибок (веха M8c, задача 4; ТЗ 7.22
// FR-CODE-03, 11, 8.12; план M8c, решения 9, 23, 26). Видят и решают agent_l2, care, admin. Каждое решение пишет
// журнал аудита той же транзакцией. База проверяет права второй раз (политики и триггеры миграции 0118). Отдельный
// файл с HDA1 (часть К, К7).

export const CODE_ENTRIES_PAGE = 50;

export type CodeEntryListItem = {
  key: string;
  code: string | null;
  repository: string;
  moduleCode: string | null;
  kind: CodeKind;
  confidence: number;
  status: CodeEntryStatus;
  changeKind: CodeChangeKind;
  /** Новое или изменённое в последнем сканировании и ещё не решённое: выделяется в очереди. */
  highlighted: boolean;
  modifiedOn: Date;
};

export type CodeEntryCard = CodeEntryListItem & {
  entryId: string;
  /** Версия записи для утверждения и правки: изменилась, пока страница открыта, будет conflict (находка I7). */
  version: string;
  signature: string;
  conditions: string;
  userCause: string;
  whatToCheck: string[];
  raisedIn: CodeLocation[];
  rejectReason: string | null;
  approvedBy: { id: string } | null;
  approvedOn: Date | null;
  templates: { locale: string; template: string }[];
  scan: { scanKey: string; commit: string; receivedOn: Date } | null;
};

const listColumns = {
  key: codeErrorEntries.key,
  code: codeErrorEntries.code,
  repository: codeErrorEntries.repository,
  moduleCode: codeErrorEntries.moduleCode,
  kind: codeErrorEntries.kind,
  confidence: codeErrorEntries.confidence,
  status: codeErrorEntries.status,
  changeKind: codeErrorEntries.changeKind,
  modifiedOn: codeErrorEntries.modifiedOn,
};

type ListRow = Omit<CodeEntryListItem, 'confidence' | 'highlighted'> & { confidence: string };

function listItem(row: ListRow): CodeEntryListItem {
  return {
    key: row.key,
    code: row.code,
    repository: row.repository,
    moduleCode: row.moduleCode,
    kind: row.kind,
    confidence: Number(row.confidence),
    status: row.status,
    changeKind: row.changeKind,
    highlighted: row.status === 'draft' && row.changeKind !== 'same',
    modifiedOn: row.modifiedOn,
  };
}

const listInput = z.strictObject({
  status: z.enum([...CODE_ENTRY_STATUSES, 'all']).optional(),
  page: z.number().int().min(0).max(1000).optional(),
  module: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,79}$/).optional(),
  kind: z.enum(CODE_KINDS).optional(),
  change: z.enum(CODE_CHANGE_KINDS).optional(),
  q: z.string().trim().max(200).optional(),
});

type ResultRow = CodeEntryListItem & { templates: Record<string, string> };
type Counts = Record<CodeEntryStatus | 'all', number>;

// Слова могут находиться в разных полях. Подзапрос не размножает строки при совпадении нескольких переводов.
// Ограничиваем число предикатов для вставленного сообщения, остаток ищем одной фразой.
function searchTerms(tx: Tx, q = '') {
  const words = q.split(/\s+/u).filter(Boolean);
  if (words.length > 8) words.splice(7, words.length, words.slice(7).join(' '));
  return words.map((word) => or(
    ...[codeErrorEntries.key, codeErrorEntries.code, codeErrorEntries.moduleCode, codeErrorEntries.conditions, codeErrorEntries.userCause].map(column => containsText(column, word)),
    inArray(codeErrorEntries.entryId, tx.select({ id: codeErrorTemplates.entryId }).from(codeErrorTemplates).where(containsText(codeErrorTemplates.template, word))),
  ));
}

/** Счётчики используют все отборы кроме статуса. Общий показатель черновиков от отбора не зависит. */
export async function listCodeEntries(ctx: StaffContext, input: unknown): Promise<{
  items: ResultRow[]; hasMore: boolean; drafts: number; counts: Counts; modules: string[];
}> {
  requireReader(ctx);
  const data = parse(listInput, input ?? {});
  const status = data.status ?? 'draft';
  const page = data.page ?? 0;
  return withActor(ctx.actor, async (tx) => {
    const match = and(
      data.module ? eq(codeErrorEntries.moduleCode, data.module) : undefined,
      data.kind ? eq(codeErrorEntries.kind, data.kind) : undefined,
      data.change ? eq(codeErrorEntries.changeKind, data.change) : undefined,
      ...searchTerms(tx, data.q),
    );
    const rows = await tx
      .select({ ...listColumns, id: codeErrorEntries.entryId })
      .from(codeErrorEntries)
      .where(and(match, status === 'all' ? undefined : eq(codeErrorEntries.status, status)))
      .orderBy(sql`case ${codeErrorEntries.changeKind} when 'same' then 1 else 0 end`, desc(codeErrorEntries.modifiedOn), asc(codeErrorEntries.key))
      .limit(CODE_ENTRIES_PAGE + 1)
      .offset(page * CODE_ENTRIES_PAGE);
    const items = rows.slice(0, CODE_ENTRIES_PAGE);
    const texts = items.length ? await tx
      .select({ id: codeErrorTemplates.entryId, locale: codeErrorTemplates.locale, text: codeErrorTemplates.template })
      .from(codeErrorTemplates).where(inArray(codeErrorTemplates.entryId, items.map(row => row.id))).orderBy(asc(codeErrorTemplates.locale)) : [];
    const groups = await tx.select({ status: codeErrorEntries.status, n: count() }).from(codeErrorEntries).where(match).groupBy(codeErrorEntries.status);
    const counts: Counts = { all: 0, draft: 0, approved: 0, rejected: 0, removed: 0 };
    for (const group of groups) {
      counts[group.status] = group.n;
      counts.all += group.n;
    }
    const modules = await tx.selectDistinct({ code: codeErrorEntries.moduleCode }).from(codeErrorEntries).orderBy(asc(codeErrorEntries.moduleCode));
    const drafts = match ? (await tx.select({ n: count() }).from(codeErrorEntries).where(eq(codeErrorEntries.status, 'draft')))[0]?.n ?? 0 : counts.draft;
    return {
      items: items.map(row => ({ ...listItem(row), templates: Object.fromEntries(texts.filter(t => t.id === row.id).map(t => [t.locale, t.text])) })),
      hasMore: rows.length > CODE_ENTRIES_PAGE, drafts, counts, modules: modules.flatMap(row => row.code ? [row.code] : []),
    };
  });
}

/**
 * Версия записи, которую видел сотрудник (независимая проверка M8c, находка I7): начало отпечатка содержимого от агента
 * и момент последнего изменения строки в микросекундах. Любое сканирование или правка меняют её.
 */
const versionColumn = sql<string>`left(${codeErrorEntries.scanDigest}, 16) || '-' || (extract(epoch from ${codeErrorEntries.modifiedOn}) * 1000000)::bigint::text`;
const codeEntryVersion = z.string().regex(/^[0-9a-f]{16}-\d{1,20}$/);

export async function entryByKeyTx(tx: Tx, key: string, opts: { lock?: boolean } = {}) {
  const query = tx
    .select({ row: codeErrorEntries, version: versionColumn })
    .from(codeErrorEntries)
    .where(eq(codeErrorEntries.key, key))
    .limit(1);
  const [found] = opts.lock ? await query.for('update') : await query;
  return found ? { ...found.row, version: found.version } : null;
}

const keyInput = z.strictObject({ key: codeEntryKey });
const versionedInput = z.strictObject({ key: codeEntryKey, version: codeEntryVersion });

/** Карточка записи: шаблоны, условия, что проверить, место в коде ссылкой. Кода в портале нет. */
export async function codeEntryCard(ctx: StaffContext, input: unknown): Promise<CodeEntryCard> {
  requireReader(ctx);
  const { key } = parse(keyInput, input);
  return withActor(ctx.actor, async (tx) => {
    const row = await entryByKeyTx(tx, key);
    if (!row) throw new HdaError('not_found');
    const templates = await tx
      .select({ locale: codeErrorTemplates.locale, template: codeErrorTemplates.template })
      .from(codeErrorTemplates)
      .where(eq(codeErrorTemplates.entryId, row.entryId))
      .orderBy(asc(codeErrorTemplates.locale));
    const [scan] = await tx.select({ scanKey: codeScans.scanKey, commit: codeScans.commitRef, receivedOn: codeScans.receivedOn }).from(codeScans).where(eq(codeScans.scanId, row.scanId)).limit(1);
    return {
      ...listItem(row),
      entryId: row.entryId,
      version: row.version,
      signature: row.signature,
      conditions: row.conditions,
      userCause: row.userCause,
      whatToCheck: row.whatToCheck,
      raisedIn: row.raisedIn,
      rejectReason: row.rejectReason,
      approvedBy: row.approvedBy ? { id: row.approvedBy } : null,
      approvedOn: row.approvedOn,
      templates,
      scan: scan ?? null,
    };
  });
}

/** Утвердить запись от своего имени: черновик или отклонённую. Повтор ничего не меняет. */
export async function approveCodeEntry(ctx: StaffContext, input: unknown): Promise<void> {
  requireReader(ctx);
  const { key, version } = parse(versionedInput, input);
  await withActor(ctx.actor, async (tx) => {
    const row = await entryByKeyTx(tx, key, { lock: true });
    if (!row || row.status === 'removed') throw new HdaError('not_found');
    if (row.status === 'approved') return;
    // Запись изменилась, пока страница была открыта: утверждается только то, что сотрудник видел (находка I7).
    if (row.version !== version) throw new HdaError('conflict');
    await tx.update(codeErrorEntries).set({ status: 'approved', approvedBy: ctx.actor.userId, approvedOn: sql`now()`, rejectReason: null }).where(eq(codeErrorEntries.entryId, row.entryId));
    await writeAudit(tx, { action: 'code.entry_approved', objectType: 'code_entry', objectId: row.entryId, diff: { entry: key } });
  });
}

const rejectInput = z.strictObject({
  key: codeEntryKey,
  version: codeEntryVersion,
  reason: z
    .string()
    .transform(normalizeCodeText)
    .pipe(
      z
        .string()
        .trim()
        .max(500)
        .refine((text) => textViolations(text).filter((rule) => rule !== 'line_too_long' && rule !== 'code_like').length === 0),
    )
    .optional(),
});

/** Отклонить запись: черновик или утверждённую. Утверждённая перестаёт давать точную сигнатуру. */
export async function rejectCodeEntry(ctx: StaffContext, input: unknown): Promise<void> {
  requireReader(ctx);
  const data = parse(rejectInput, input);
  await withActor(ctx.actor, async (tx) => {
    const row = await entryByKeyTx(tx, data.key, { lock: true });
    if (!row || row.status === 'removed') throw new HdaError('not_found');
    if (row.status === 'rejected') return;
    // Отклоняется то, что сотрудник видел, как у утверждения (HDA2, К16).
    if (row.version !== data.version) throw new HdaError('conflict');
    await tx
      .update(codeErrorEntries)
      .set({ status: 'rejected', approvedBy: null, approvedOn: null, rejectReason: data.reason || null })
      .where(eq(codeErrorEntries.entryId, row.entryId));
    await writeAudit(tx, { action: 'code.entry_rejected', objectType: 'code_entry', objectId: row.entryId, diff: { entry: data.key, ...(data.reason ? { reason: data.reason } : {}) } });
  });
}

// Поля правки по тем же правилам, что у отчёта (находки C2, I1): переводы строк формы \r\n как \n, без
// невидимых знаков; управляющие знаки, больше 10 строк, строка длиннее 300 знаков и похожее на код отклоняются.
const multiline = (max: number) =>
  z
    .string()
    .transform(normalizeCodeText)
    .pipe(
      z
        .string()
        .trim()
        .min(1)
        .max(max)
        .refine((text) => textViolations(text).length === 0),
    );
const templateText = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((text) => templateViolations(text).length === 0)
  .transform(normalizeCodeText);

const editInput = z.strictObject({
  key: codeEntryKey,
  version: codeEntryVersion,
  conditions: multiline(2000),
  userCause: multiline(2000),
  whatToCheck: z.array(multiline(300)).min(1).max(10),
  kind: z.enum(CODE_KINDS),
  templates: z
    .strictObject(Object.fromEntries(CODE_TEMPLATE_LOCALES.map((locale) => [locale, templateText.optional()])) as Record<(typeof CODE_TEMPLATE_LOCALES)[number], z.ZodOptional<typeof templateText>>)
    .refine((value) => Object.values(value).some((text) => typeof text === 'string')),
});

/** Правка записи сотрудником: тексты, род и шаблоны по тем же правилам, что у отчёта. Статус не меняется. */
export async function editCodeEntry(ctx: StaffContext, input: unknown): Promise<void> {
  requireReader(ctx);
  const data = parse(editInput, input);
  await withActor(ctx.actor, async (tx) => {
    const row = await entryByKeyTx(tx, data.key, { lock: true });
    if (!row || row.status === 'removed') throw new HdaError('not_found');
    if (row.version !== data.version) throw new HdaError('conflict');
    await tx.update(codeErrorEntries).set({ conditions: data.conditions, userCause: data.userCause, whatToCheck: data.whatToCheck, kind: data.kind }).where(eq(codeErrorEntries.entryId, row.entryId));
    const templates = Object.entries(data.templates).flatMap(([locale, template]) => (typeof template === 'string' ? [{ entryId: row.entryId, locale, template }] : []));
    await tx.delete(codeErrorTemplates).where(eq(codeErrorTemplates.entryId, row.entryId));
    await tx.insert(codeErrorTemplates).values(templates);
    await writeAudit(tx, { action: 'code.entry_edited', objectType: 'code_entry', objectId: row.entryId, diff: { entry: data.key, locales: templates.map((t) => t.locale) } });
  });
}
