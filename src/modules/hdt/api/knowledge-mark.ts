import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import { getEnv } from '@/env';
import { aiAnsweredTickets } from '@/modules/hda/api/coverage';
import { withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { helpLinkArticles } from '@/modules/hdk/api/coverage';
import { solutionNumbersTx } from '@/modules/hdk/api/refs';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { helpLinkNumbers } from '../knowledge-share';
import { STAFF_WRITE_ROLES } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой api: отметка сотрудника "ответ уже был в знаниях" (волна W9, задача 4; ответ владельца на вопрос 2
// плана W9 от 28.11.2026; решение 0184). Признак (г) второго числа решения ТЗ 83 в сводке пилота. Ставит и снимает
// сотрудник, который ведёт обращения (все роли, кроме product), пока обращение не закрыто и не объединено. Решение
// только для клиентов, опубликованное раньше создания обращения и выросшее не из него. Каждое изменение пишется в
// журнал аудита той же транзакцией. Клиент отметку не видит: колонки не входят в запросы клиента.

export type KnowledgeMark = { solutionNumber: number; markedOn: Date; markedBy: { userId: string; name: string | null } };

/** Решение: номер или ссылка {HUB_URL}/{язык}/help/a/{номер}-{slug}, как её вставляет "Связанные решения". */
const solutionInput = z.union([
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  z
    .string()
    .trim()
    .min(1)
    .max(500)
    .transform((value, issue) => {
      const plain = /^([1-9]\d{0,11})$/.exec(value);
      const number = plain ? Number(plain[1]) : helpLinkNumbers(value, getEnv().HUB_URL)[0];
      if (number === undefined) {
        issue.addIssue({ code: 'custom', message: 'не номер решения' });
        return z.NEVER;
      }
      return number;
    }),
]);
const markInput = z.strictObject({ number: z.number().int().positive(), solution: solutionInput });
const unmarkInput = z.strictObject({ number: z.number().int().positive() });

function requireWriter(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || !(STAFF_WRITE_ROLES as readonly string[]).includes(ctx.actor.staffRole)) throw new HdtError('forbidden');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  return parsed.data;
}

const lockColumns = { ticketId: tickets.ticketId, createdOn: tickets.createdOn, status: tickets.status, mergedIntoId: tickets.mergedIntoId, knowledgeArticleId: tickets.knowledgeArticleId };

/** Отметить, каким решением уже можно было ответить. Решение не подходит: not_found; закрыто или объединено: transition_refused. */
export async function markKnowledge(ctx: StaffContext, input: unknown): Promise<void> {
  requireWriter(ctx);
  const data = parse(markInput, input);
  const [ticket] = await withActor(ctx.actor, (tx) => tx.select({ ticketId: tickets.ticketId, createdOn: tickets.createdOn }).from(tickets).where(eq(tickets.number, data.number)).limit(1));
  if (!ticket) throw new HdtError('not_found');
  const [fact] = await helpLinkArticles(ctx, { numbers: [data.solution] });
  if (!fact || fact.firstPublishedOn.getTime() >= ticket.createdOn.getTime() || fact.sourceTicketIds.includes(ticket.ticketId)) throw new HdtError('not_found');
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx.select(lockColumns).from(tickets).where(eq(tickets.ticketId, ticket.ticketId)).limit(1).for('update');
    if (!row) throw new HdtError('not_found');
    if (row.status === 'closed' || row.mergedIntoId !== null) throw new HdtError('transition_refused');
    if (row.knowledgeArticleId === fact.articleId) return;
    await tx.update(tickets).set({ knowledgeArticleId: fact.articleId, knowledgeMarkedBy: ctx.actor.userId, knowledgeMarkedOn: new Date() }).where(eq(tickets.ticketId, row.ticketId));
    await writeAudit(tx, { action: 'ticket.knowledge_marked', objectType: 'ticket', objectId: row.ticketId, diff: { number: data.number, solution: fact.number } });
  });
}

/** Снять отметку. Отметки нет: ничего не пишется. */
export async function unmarkKnowledge(ctx: StaffContext, input: unknown): Promise<void> {
  requireWriter(ctx);
  const data = parse(unmarkInput, input);
  await withActor(ctx.actor, async (tx) => {
    const [row] = await tx.select(lockColumns).from(tickets).where(eq(tickets.number, data.number)).limit(1).for('update');
    if (!row) throw new HdtError('not_found');
    if (row.status === 'closed' || row.mergedIntoId !== null) throw new HdtError('transition_refused');
    if (row.knowledgeArticleId === null) return;
    const numbers = await solutionNumbersTx(tx, [row.knowledgeArticleId]);
    await tx.update(tickets).set({ knowledgeArticleId: null, knowledgeMarkedBy: null, knowledgeMarkedOn: null }).where(eq(tickets.ticketId, row.ticketId));
    await writeAudit(tx, { action: 'ticket.knowledge_unmarked', objectType: 'ticket', objectId: row.ticketId, diff: { number: data.number, solution: numbers.get(row.knowledgeArticleId) ?? null } });
  });
}

/** Отметка обращения для страницы сотрудника; нет отметки: null. Читать может любой сотрудник. */
export async function knowledgeMarkOf(ctx: StaffContext, number: number): Promise<KnowledgeMark | null> {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
  const ticketNumber = parse(z.number().int().positive(), number);
  const found = await withActor(ctx.actor, async (tx) => {
    const [row] = await tx
      .select({ articleId: tickets.knowledgeArticleId, by: tickets.knowledgeMarkedBy, on: tickets.knowledgeMarkedOn })
      .from(tickets)
      .where(eq(tickets.number, ticketNumber))
      .limit(1);
    if (!row?.articleId || !row.by || !row.on) return null;
    const numbers = await solutionNumbersTx(tx, [row.articleId]);
    const solutionNumber = numbers.get(row.articleId);
    return solutionNumber === undefined ? null : { solutionNumber, markedOn: row.on, userId: row.by };
  });
  if (!found) return null;
  const names = await namesOf(ctx.actor, [found.userId]);
  return { solutionNumber: found.solutionNumber, markedOn: found.markedOn, markedBy: { userId: found.userId, name: names.get(found.userId) ?? null } };
}

/**
 * Нужно ли напоминание об отметке после решения (решение 0184, выбор владельца 28.11.2026): обращение-вопрос в статусе
 * "Решено", отметки нет и помощник не отвечал решением (признак (а)). Отказ "Не было в знаниях" нигде не хранится,
 * поэтому решает только состояние обращения; когда показывать, решает страница (сразу после смены статуса).
 */
export async function knowledgeReminderDue(ctx: StaffContext, number: number): Promise<boolean> {
  requireWriter(ctx);
  const ticketNumber = parse(z.number().int().positive(), number);
  const [row] = await withActor(ctx.actor, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId, type: tickets.type, status: tickets.status, solutionId: tickets.solutionId, knowledgeArticleId: tickets.knowledgeArticleId, mergedIntoId: tickets.mergedIntoId })
      .from(tickets)
      .where(eq(tickets.number, ticketNumber))
      .limit(1),
  );
  if (!row || row.type !== 'question' || row.status !== 'resolved' || row.knowledgeArticleId !== null || row.solutionId !== null || row.mergedIntoId !== null) return false;
  return !(await aiAnsweredTickets(ctx, { ticketIds: [row.ticketId] })).has(row.ticketId);
}
