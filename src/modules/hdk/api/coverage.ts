import 'server-only';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { kbArticles, kbArticleSources, kbPublished } from '../schema';

// Модуль hdk, слой api: факты о решениях для второго числа решения ТЗ 83 (план W9, задача 4, решение 0184). Только
// решения для клиентов с опубликованной копией: номер, первая публикация из действующих копий и обращения, из которых
// решение выросло (источники, записанные не позже первой публикации). Текстов и заголовков нет. Только сотрудники.

/** Номеров и идентификаторов за один вызов: вызывающий делит длинный список на части. */
export const COVERAGE_BATCH = 1000;

export type SolutionCoverage = { articleId: string; number: number; firstPublishedOn: Date; sourceTicketIds: string[] };

const input = z.strictObject({
  numbers: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).max(COVERAGE_BATCH).default([]),
  articleIds: z.array(z.uuid()).max(COVERAGE_BATCH).default([]),
});

/**
 * Решения для клиентов по номерам (ссылки в ответах сотрудников) и идентификаторам (ответ помощника, кандидат,
 * отметка сотрудника). Внутреннее, неопубликованное и снятое с публикации решение в ответ не попадает. Первая
 * публикация: самая ранняя из действующих копий языков; повторная публикация языка сдвигает её позже (решение 0184).
 */
export async function helpLinkArticles(ctx: StaffContext, raw: { numbers?: readonly number[]; articleIds?: readonly string[] }): Promise<SolutionCoverage[]> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = input.safeParse({ numbers: [...new Set(raw?.numbers ?? [])], articleIds: [...new Set(raw?.articleIds ?? [])] });
  if (!parsed.success) throw new HdkError('invalid_input');
  const { numbers, articleIds } = parsed.data;
  if (numbers.length === 0 && articleIds.length === 0) return [];
  return withActor(ctx.actor, async (tx) => {
    const rows = await tx
      .select({ articleId: kbPublished.articleId, number: kbPublished.articleNumber, firstPublishedOn: sql<Date>`min(${kbPublished.publishedOn})` })
      .from(kbPublished)
      .innerJoin(kbArticles, eq(kbArticles.articleId, kbPublished.articleId))
      .where(
        and(
          eq(kbPublished.audience, 'clients'),
          eq(kbArticles.audience, 'clients'),
          eq(kbArticles.type, 'solution'),
          or(numbers.length > 0 ? inArray(kbPublished.articleNumber, numbers) : undefined, articleIds.length > 0 ? inArray(kbPublished.articleId, articleIds) : undefined),
        ),
      )
      .groupBy(kbPublished.articleId, kbPublished.articleNumber);
    if (rows.length === 0) return [];
    const sources = await tx
      .select({ articleId: kbArticleSources.articleId, ticketId: kbArticleSources.ticketId, createdOn: kbArticleSources.createdOn })
      .from(kbArticleSources)
      .where(inArray(kbArticleSources.articleId, rows.map((r) => r.articleId)));
    return rows.map((r) => {
      const firstPublishedOn = new Date(r.firstPublishedOn);
      return {
        articleId: r.articleId,
        number: Number(r.number),
        firstPublishedOn,
        // Происхождение: источник записан не позже первой публикации. Объединение кандидата с уже опубликованным
        // решением добавляет источник позже, и такое обращение не считается тем, из которого решение выросло.
        sourceTicketIds: sources.filter((s) => s.articleId === r.articleId && new Date(s.createdOn).getTime() <= firstPublishedOn.getTime()).map((s) => s.ticketId),
      };
    });
  });
}
