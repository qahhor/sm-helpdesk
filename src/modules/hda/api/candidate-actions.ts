import 'server-only';
import { parse } from './guards';
import { DEFAULT_LOCALE, isLocale, LOCALES } from '@/i18n/locales';
import { and, count, desc, eq, inArray, or, type SQL, sql } from 'drizzle-orm';
import { searchText } from '@/db/search';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { HdkError } from '@/modules/hdk/api/errors';
import { addSolutionSourcesTx, createSolutionFromCandidateTx } from '@/modules/hdk/api/from-candidate';
import { bumpStaffUseful, nearestPublished } from '@/modules/hdk/api/similar';
import { articleNumbersForStaff } from '@/modules/hdk/api/article-numbers';
import { readPublishedSolution } from '@/modules/hdk/api/articles';
import { canBindSolutions } from '@/modules/hdk/api/levels';
import type { TemplateLabels } from '@/modules/hdk/api/doc';
import { TICKET_PREFIX } from '@/lib/ticket-ref';
import { sourceByNumberTx, sourceTitlesTx } from '@/modules/hdt/api/candidate-sources';
import { candidatePosition, CANDIDATE_FOCUS, CANDIDATE_SORTS, type CandidateSort } from './candidate-queue';
import { HdaError } from '../error';
import { candidateWithSourcesTx, decideCandidateTx, openCandidateTx } from '../core/candidates';
import { candidateConfig } from '../candidates/run';
import { CANDIDATE_REJECT_REASONS, CANDIDATE_STATUSES, type CandidateRejectReason, type CandidateStatus } from '../pref';
import { type CandidateFinding, candidateSources, solutionCandidates } from '../schema';

// Модуль hda, слой api: очередь кандидатов и решение из кандидата (ТЗ FR-CAND-04, 06, 09; план M5c, задача 10,
// решение 29). Читают и решают сотрудники с правом app.kb_can_bind во "Внутреннем", куда ложится черновик из кандидата
// (уровень пространства вместо роли: решения 0221 и 0224), каждое действие с записью журнала аудита. Источники кандидата видят только сотрудники. Кандидат не попадает в поиск: подсказка и помощник находят
// решение только после публикации обычным порядком.

/** Право на очередь кандидатов: тот же ответ базы, что в политиках hda_solution_candidates. */
export const canWorkCandidates = (ctx: StaffContext): Promise<boolean> => canBindSolutions(ctx, 'internal');

async function requireWriter(ctx: StaffContext): Promise<void> {
  if (!(await canWorkCandidates(ctx))) throw new HdaError('forbidden');
}

export type CandidateRow = {
  candidateId: string; title: string; moduleId: string | null; status: CandidateStatus; sourceCount: number;
  orgCount: number; createdOn: Date; locale: string; findingCount: number;
};

const listInput = z.strictObject({
  moduleId: z.uuid().optional(),
  q: z.string().trim().max(200).optional(),
  status: z.enum([...CANDIDATE_STATUSES, 'all']).default('new'),
  locale: z.enum(LOCALES).optional(),
  focus: z.enum(CANDIDATE_FOCUS).optional(),
  sort: z.enum(CANDIDATE_SORTS).default('sources'),
  after: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export { isCandidateCursor } from './candidate-queue';

export type CandidatePage = { rows: CandidateRow[]; next: string | null; counts: Record<CandidateStatus, number> };

const c = solutionCandidates;
const findingCount = sql<number>`jsonb_array_length(${c.findings})`;
const created = sql`date_trunc('milliseconds', ${c.createdOn})`;
const orderKeys = {
  sources: ['sources', 'orgs', 'on', 'id'],
  orgs: ['orgs', 'sources', 'on', 'id'],
  recent: ['on', 'id'],
} as const;
const columns = { sources: sql`${c.sourceCount}`, orgs: sql`${c.orgCount}`, on: created, id: sql`${c.candidateId}` };

export function candidateCursor(row: CandidateRow, sort: CandidateSort): string {
  const prefix = sort === 'sources' ? '' : sort + ':';
  return prefix + [row.sourceCount, row.orgCount, row.createdOn.toISOString(), row.candidateId].join(',');
}

/** Счётчики по всему отбору. Только список ограничен статусом и курсором (FR-CAND-04). */
export async function listCandidates(ctx: StaffContext, input: unknown): Promise<CandidatePage> {
  await requireWriter(ctx);
  const data = parse(listInput, input ?? {});
  const limit = data.limit ?? 100;
  const position = candidatePosition(data.after);
  if (data.after !== undefined && position?.sort !== data.sort) throw new HdaError('invalid_input');
  const keys = orderKeys[data.sort];
  return withActor(ctx.actor, async (tx) => {
    const where: SQL[] = [];
    if (data.moduleId) where.push(eq(c.moduleId, data.moduleId));
    if (data.locale) where.push(eq(c.locale, data.locale));
    if (data.focus === 'findings') where.push(sql`${findingCount} > 0`);
    if (data.focus === 'many') where.push(sql`${c.orgCount} > 1`);
    if (data.focus === 'single') where.push(eq(c.sourceCount, 1));
    if (data.q) {
      const ref = data.q.toUpperCase().startsWith(TICKET_PREFIX) ? data.q.slice(TICKET_PREFIX.length) : '';
      if (/^\d{1,12}$/.test(ref)) {
        const id = await sourceByNumberTx(tx, Number(ref));
        where.push(id ? inArray(c.candidateId, tx.select({ id: candidateSources.candidateId }).from(candidateSources).where(eq(candidateSources.ticketId, id))) : sql`false`);
      } else {
        for (const word of new Set(data.q.split(/\s+/))) where.push(or(searchText(c.title, word), searchText(c.problem, word))!);
      }
    }
    const totals = await tx.select({ status: c.status, total: count() }).from(c).where(and(...where)).groupBy(c.status);
    const counts = { new: 0, accepted: 0, merged: 0, rejected: 0 };
    for (const item of totals) counts[item.status] = item.total;
    if (data.status !== 'all') where.push(eq(c.status, data.status));
    if (position) {
      const values = { sources: sql`${position.sources}`, orgs: sql`${position.orgs}`, on: sql`${position.on}::timestamptz`, id: sql`${position.id}::uuid` };
      // Те же ключи, что в ORDER BY. Время в базе хранится точнее курсора.
      const tuple = (fields: typeof columns) => sql.join(keys.map((key) => fields[key]), sql`, `);
      where.push(sql`(${tuple(columns)}) < (${tuple(values)})`);
    }
    const rows = await tx.select({
      candidateId: c.candidateId, title: c.title, moduleId: c.moduleId, status: c.status, locale: c.locale,
      sourceCount: c.sourceCount, orgCount: c.orgCount, createdOn: c.createdOn, findingCount,
    }).from(c).where(and(...where)).orderBy(...keys.map((key) => desc(columns[key]))).limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { rows: page, counts, next: rows.length > limit && last ? candidateCursor(last, data.sort) : null };
  });
}

export type CandidateCard = CandidateRow & {
  articleNumber: number | null;
  rejectComment: string | null;
  decidedOn: Date | null;
  newSources: number;
  sources: { number: number; title: string }[];
  problem: string;
  steps: string[];
  findings: CandidateFinding[];
  rejectReason: CandidateRejectReason | null;
  articleId: string | null;
  /** Номера обращений-источников: только сотрудникам. */
  sourceTickets: number[];
  /**
   * Ближайшее опубликованное решение по вектору, если вектор есть: идентификатор, сходство, номер и заголовок на языке
   * кандидата для ссылки и подстановки номера в "Объединить" (HDA1, часть Г). Номера не видно сотруднику: null.
   */
  similar: { articleId: string; similarity: number; number: number | null; title: string | null } | null;
  /**
   * Сходство с опубликованным решением не ниже порога candidates.published_similarity (HDA2, У10): кандидат, скорее
   * всего, повторяет решение, и основное действие экрана "Объединить", а не новый черновик.
   */
  similarAbove: boolean;
};

const idInput = z.strictObject({ id: z.uuid() });

/** Карточка кандидата: текст с находками, источники, похожее решение. Нет кандидата: null. */
export async function candidateCard(ctx: StaffContext, input: unknown): Promise<CandidateCard | null> {
  await requireWriter(ctx);
  const { id } = parse(idInput, input);
  const loaded = await withActor(ctx.actor, async (tx) => {
    const found = await candidateWithSourcesTx(tx, id);
    if (!found) return null;
    return { row: found.row, sources: await sourceTitlesTx(tx, found.ticketIds) };
  });
  if (!loaded) return null;
  const { row } = loaded;
  const nearest = row.embedding ? await nearestPublished(ctx.actor, { vector: row.embedding }) : null;
  const numbers = await articleNumbersForStaff(ctx, [...(nearest ? [nearest.articleId] : []), ...(row.articleId ? [row.articleId] : [])]);
  const number = nearest ? numbers.get(nearest.articleId) ?? null : null;
  const title = number ? ((await readPublishedSolution(ctx, { number, locale: row.locale }).catch(() => null))?.title ?? null) : null;
  const similar = nearest ? { ...nearest, number, title } : null;
  const similarAbove = nearest !== null && nearest.similarity >= (await candidateConfig()).publishedSimilarity;
  return {
    candidateId: row.candidateId,
    title: row.title,
    moduleId: row.moduleId,
    status: row.status,
    sourceCount: row.sourceCount,
    orgCount: row.orgCount,
    createdOn: row.createdOn,
    locale: row.locale,
    problem: row.problem,
    steps: row.steps,
    findings: row.findings,
    rejectReason: row.rejectReason,
    articleId: row.articleId,
    articleNumber: row.articleId ? numbers.get(row.articleId) ?? null : null,
    rejectComment: row.rejectComment,
    decidedOn: row.decidedOn,
    newSources: Math.max(0, row.sourceCount - (row.rejectedAtSourceCount ?? row.sourceCount)),
    findingCount: row.findings.length,
    sources: loaded.sources,
    sourceTickets: loaded.sources.map((item) => item.number),
    similar,
    similarAbove,
  };
}

/**
 * "Сделать черновиком решения" (решение 29): решение-черновик с аудиторией internal, текстом кандидата в заготовке,
 * всеми источниками и признаком недоверенного текста; кандидат accepted. Одна транзакция с журналом.
 */
export async function candidateToDraft(ctx: StaffContext, input: unknown, labels: TemplateLabels, newId: () => string): Promise<{ articleNumber: number }> {
  await requireWriter(ctx);
  const { id } = parse(idInput, input);
  return withActor(ctx.actor, async (tx) => {
    const { row, sources } = await openCandidateTx(tx, id);
    if (sources.length === 0) throw new HdaError('invalid_input');
    const article = await createSolutionFromCandidateTx(
      tx,
      ctx.actor as Extract<StaffContext['actor'], { type: 'staff' }>,
      { locale: isLocale(row.locale) ? row.locale : DEFAULT_LOCALE, title: row.title, problem: row.problem, steps: row.steps, moduleId: row.moduleId, sources },
      labels,
      newId,
    );
    await decideCandidateTx(tx, id, { status: 'accepted', articleId: article.articleId }, { userId: ctx.actor.userId });
    await writeAudit(tx, { action: 'candidate.accepted', objectType: 'candidate', objectId: id, diff: { articleNumber: article.number, sources: sources.length } });
    return { articleNumber: article.number };
  });
}

const mergeInput = z.strictObject({ id: z.uuid(), articleNumber: z.int().positive().max(999_999_999_999) });

/** "Объединить с решением" (решение 29): источники к решению, кандидат merged, "пригодилось сотрудникам" растёт. */
export async function mergeCandidate(ctx: StaffContext, input: unknown): Promise<void> {
  await requireWriter(ctx);
  const data = parse(mergeInput, input);
  const { articleId, count } = await withActor(ctx.actor, async (tx) => {
    const { sources } = await openCandidateTx(tx, data.id);
    // Только "нет такого решения" от hdk становится not_found; сбой базы уходит как есть (HDA2, К6).
    const { articleId } = await addSolutionSourcesTx(tx, { articleNumber: data.articleNumber, sources }).catch((error: unknown) => {
      if (error instanceof HdkError && error.code === 'not_found') throw new HdaError('not_found');
      throw error;
    });
    await decideCandidateTx(tx, data.id, { status: 'merged', articleId }, { userId: ctx.actor.userId });
    await writeAudit(tx, { action: 'candidate.merged', objectType: 'candidate', objectId: data.id, diff: { articleNumber: data.articleNumber, sources: sources.length } });
    return { articleId, count: sources.length };
  });
  if (count > 0) await bumpStaffUseful(ctx.actor, { articleId, by: count });
}

const rejectInput = z.strictObject({ id: z.uuid(), reason: z.enum(CANDIDATE_REJECT_REASONS), comment: z.string().trim().max(1000).optional() });

/** "Отклонить" с причиной из списка (решение 29): запоминается число источников, на пятом новом кандидат вернётся. */
export async function rejectCandidate(ctx: StaffContext, input: unknown): Promise<void> {
  await requireWriter(ctx);
  const data = parse(rejectInput, input);
  await withActor(ctx.actor, async (tx) => {
    const { row } = await openCandidateTx(tx, data.id);
    // Отклоняется только новый: повтор сбросил бы счётчик возврата и стёр первую причину (HDA2, Б10).
    if (row.status !== 'new') throw new HdaError('conflict');
    const comment = data.comment ? cleanUserText(data.comment).trim() : '';
    await decideCandidateTx(tx, data.id, { status: 'rejected', rejectReason: data.reason, rejectComment: comment || null, rejectedAtSourceCount: row.sourceCount }, { userId: ctx.actor.userId });
    await writeAudit(tx, { action: 'candidate.rejected', objectType: 'candidate', objectId: data.id, diff: { reason: data.reason, sources: row.sourceCount } });
  });
}

export { CANDIDATE_REJECT_REASONS, type CandidateRejectReason } from '../pref';
