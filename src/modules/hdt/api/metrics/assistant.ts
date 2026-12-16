import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { readSlaConfig } from '@/modules/hdr/api';
import type { StaffContext } from '@/modules/hdu/api';
import { assistantStatsTx } from '../../core/metrics-ai';
import { HdtError } from '../../error';
import {
  average,
  median,
  parsePeriod,
  percent,
  type Period,
} from '../../metrics-util';
import { requireStaff, resolvePeriod } from './shared';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Показатели AI-помощника.

/** Показатели AI-помощника (план M5b, задача 10; FR-MET-06, FR-AI-18) по обращениям, созданным в периоде. */
export type AssistantMetrics = {
  period: Period;
  /** Обращения, которые вёл помощник (ai_state не none). */
  handled: number;
  resolvedByAi: number;
  /** Доля решённых без сотрудника от обращений помощника. */
  resolvedByAiPercent: number | null;
  handoffs: { reason: string; count: number }[];
  /** Время первого ответа помощника в секундах (настенное время: помощник отвечает круглосуточно). */
  firstReply: {
    count: number;
    averageSeconds: number | null;
    medianSeconds: number | null;
  };
  /** Оценки клиентов по обращениям, решённым помощником. */
  csat: { count: number; average: number | null };
  /** Открыты заново после "Помогло". */
  reopenedAfterHelped: number;
};

/**
 * Показатели помощника для инструмента assistant_metrics сервера MCP (веха M8b, задача 5; план M8b, решение 17): те же
 * числа, что на /agent/metrics, за период "с даты по дату" по календарю SLA. Только числа, без текстов; только система.
 */
export async function assistantMetricsForAgent(
  system: SystemActor,
  input: { from: string; to: string },
  now: Date = new Date(),
): Promise<
  Omit<AssistantMetrics, 'period'> & { period: { from: Date; to: Date } }
> {
  if (system.type !== 'system') throw new HdtError('forbidden');
  const config = await withActor(system, readSlaConfig);
  const period = parsePeriod(
    { period: 'custom', from: input.from, to: input.to },
    now,
    config.calendar.timeZone,
  );
  if (!period) throw new HdtError('invalid_input');
  const stats = await withActor(system, (tx) =>
    assistantStatsTx(tx, { from: period.from, to: period.to }),
  );
  return {
    period: { from: period.from, to: period.to },
    handled: stats.handled,
    resolvedByAi: stats.resolvedByAi,
    resolvedByAiPercent: percent(stats.resolvedByAi, stats.handled),
    handoffs: stats.handoffs,
    firstReply: {
      count: stats.firstReplySeconds.length,
      averageSeconds: average(stats.firstReplySeconds),
      medianSeconds: median(stats.firstReplySeconds),
    },
    csat: {
      count: stats.csatCount,
      average: stats.csatCount > 0 ? stats.csatSum / stats.csatCount : null,
    },
    reopenedAfterHelped: stats.reopenedAfterHelped,
  };
}

export async function getAssistantMetrics(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<AssistantMetrics> {
  requireStaff(ctx);
  const { period } = await resolvePeriod(ctx, input, now);
  const stats = await withActor(ctx.actor, (tx) =>
    assistantStatsTx(tx, { from: period.from, to: period.to }),
  );
  return {
    period,
    handled: stats.handled,
    resolvedByAi: stats.resolvedByAi,
    resolvedByAiPercent: percent(stats.resolvedByAi, stats.handled),
    handoffs: stats.handoffs,
    firstReply: {
      count: stats.firstReplySeconds.length,
      averageSeconds: average(stats.firstReplySeconds),
      medianSeconds: median(stats.firstReplySeconds),
    },
    csat: {
      count: stats.csatCount,
      average: stats.csatCount > 0 ? stats.csatSum / stats.csatCount : null,
    },
    reopenedAfterHelped: stats.reopenedAfterHelped,
  };
}
