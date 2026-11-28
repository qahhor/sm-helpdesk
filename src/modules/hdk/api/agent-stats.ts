import 'server-only';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { HdkError } from '../error';
import { kbArticles } from '../schema';

// Модуль hdk, слой api: черновики решений AI-сотрудника для блока "AI-сотрудник" страницы показателей (волна 9,
// задача 3; FR-MET-11; план W9, решение 8). Черновик периода: статья с is_agent_draft, созданная в периоде. Утверждён:
// у статьи есть опубликованная версия хотя бы на одном языке (черновик правки revises_article_id публикуется так же,
// как любой черновик, и считается так же); архив после публикации не отменяет утверждения. Отклонён: статья в архиве
// без публикации. Остальные ждут решения. Видят все сотрудники, только числа, кеша нет.

/** Период страницы показателей (366 суток) с запасом на сдвиг часового пояса, как у показателей знаний. */
const MAX_RANGE_MS = 367 * 86_400_000;
const rangeInput = z.strictObject({ from: z.date(), to: z.date() }).refine((r) => r.from < r.to && r.to.getTime() - r.from.getTime() <= MAX_RANGE_MS);

export type AgentDraftCounts = { created: number; approved: number; rejected: number; waiting: number };

export async function agentDraftStats(ctx: StaffContext, value: unknown): Promise<AgentDraftCounts> {
  if (ctx?.actor?.type !== 'staff') throw new HdkError('forbidden');
  const parsed = rangeInput.safeParse(value);
  if (!parsed.success) throw new HdkError('invalid_input');
  const { from, to } = parsed.data;
  return withActor(ctx.actor, async (tx) => {
    const published = sql`exists (select 1 from hdk_article_translations t where t.article_id = ${kbArticles.articleId} and t.published_version_id is not null)`;
    const [row] = await tx
      .select({
        created: sql<number>`count(*)::int`,
        approved: sql<number>`(count(*) filter (where ${published}))::int`,
        rejected: sql<number>`(count(*) filter (where ${kbArticles.status} = 'archived' and not ${published}))::int`,
      })
      .from(kbArticles)
      .where(and(eq(kbArticles.isAgentDraft, true), gte(kbArticles.createdOn, from), lt(kbArticles.createdOn, to)));
    const created = row?.created ?? 0;
    const approved = row?.approved ?? 0;
    const rejected = row?.rejected ?? 0;
    return { created, approved, rejected, waiting: created - approved - rejected };
  });
}

/**
 * Доля утверждённых черновиков AI-сотрудника, процентов: утверждённые среди всех черновиков периода (решений и
 * известных проблем вместе). Черновики, которые ещё ждут решения, входят в знаменатель: рядом показывается их число.
 * Черновиков нет: null.
 */
export function approvedShare(parts: readonly { created: number; approved: number }[]): number | null {
  const created = parts.reduce((sum, part) => sum + part.created, 0);
  if (created === 0) return null;
  return (parts.reduce((sum, part) => sum + part.approved, 0) / created) * 100;
}
