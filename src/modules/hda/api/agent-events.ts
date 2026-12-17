import 'server-only';
import { requireSystem } from './guards';
import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { logEvent } from '@/lib/log';
import { type DomainEvent } from '@/modules/hdc/api';
import { moduleCodesTx } from '@/modules/hdr/api';
import { agentEventTicketsTx } from '@/modules/hdt/api/agent-events';
import { agentEventOrgsTx } from '@/modules/hdu/api/automation';
import { type AgentEventKind, type AgentEventSource, type AgentEventTicket, agentEventBody, agentEventHeaders } from '../agent/events';
import { issueTicketRunTokenTx, revokeTicketRunTokenTx, type RunToken } from '../agent/run-token';
import { createHttpAgentEventSender } from '../agent/sender/http';
import type { AgentEventSender } from '../agent/sender/types';
import { signatureTicketIdsTx } from '@/modules/hdt/api/known-problems';
import { agentEvents, agentTokens } from '../schema';

// Модуль hda, слой api: события для AI-сотрудника (задача 9 вехи M8b; FR-AGT-08, 10, 12; план M8b, решения 26, 27).
// Разбор событий предметной области ставит строку очереди, задача отправки шлёт её агенту с подписью, ночная очистка
// убирает старые события, журнал вызовов и токены запуска. Выделено из agent-jobs.ts (HDA2, К15; решение 0568).

export type DetectedSpike = { spikeId: string; signature: string; orgCount: number; ticketCount: number; windowMinutes: number; detectedOn: Date };


/** Настройки приёма событий: адрес, секрет и отправитель. Без адреса события агенту не ставятся. */
export type AgentEventSettings = { url: string; secret: string; sender: AgentEventSender };

let eventsOverride: AgentEventSettings | null | undefined;
let realSender: { url: string; sender: AgentEventSender } | undefined;

/** Подмена настроек событий для тестов: объект, null (нет адреса) или undefined (окружение). */
export function setAgentEventsForTests(settings: AgentEventSettings | null | undefined): void {
  eventsOverride = settings;
}

export function agentEventSettings(): AgentEventSettings | null {
  if (eventsOverride !== undefined) return eventsOverride;
  const env = getEnv();
  if (!env.AGENT_WEBHOOK_URL || !env.AGENT_WEBHOOK_SECRET) return null;
  if (realSender?.url !== env.AGENT_WEBHOOK_URL) realSender = { url: env.AGENT_WEBHOOK_URL, sender: createHttpAgentEventSender(env.HUB_URL) };
  return { url: env.AGENT_WEBHOOK_URL, secret: env.AGENT_WEBHOOK_SECRET, sender: realSender.sender };
}

const TICKET_KINDS: ReadonlySet<string> = new Set(['ai_handoff', 'line_transferred', 'sla_breached', 'code_analysis_requested']);
/** Виды, которые несут токен запуска по обращению (решение 27; анализ по коду: веха M8c, решение 19). */
const RUN_TOKEN_KINDS: ReadonlySet<string> = new Set(['ai_handoff', 'line_transferred', 'code_analysis_requested']);
const RETRY_MINUTES = [1, 5, 15, 60] as const;
const MAX_ATTEMPTS = 5;
/** Пока событие отправляется, строка не берётся повторно столько минут. */
const LEASE_MINUTES = 5;

async function ticketSourceTx(tx: Tx, ticketIds: readonly string[]): Promise<Map<string, AgentEventTicket>> {
  const facts = await agentEventTicketsTx(tx, ticketIds);
  const orgs = await agentEventOrgsTx(
    tx,
    facts.map((f) => f.orgId),
  );
  const modules = await moduleCodesTx(
    tx,
    facts.flatMap((f) => (f.moduleId ? [f.moduleId] : [])),
  );
  const out = new Map<string, AgentEventTicket>();
  for (const f of facts) {
    const org = orgs.get(f.orgId);
    if (!org) continue;
    out.set(f.ticketId, { id: f.ticketId, number: f.number, priority: f.priority, queue: f.queue, module: f.moduleId ? (modules.get(f.moduleId) ?? null) : null, orgId: f.orgId, orgCategory: org.category });
  }
  return out;
}

const optionalText = z.string().max(200).nullish().catch(null);
/** Данные события предметной области по виду (HDA2, К15). Лишние поля отбрасываются. */
const eventPayload = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('code_analysis_requested'), requestId: z.uuid() }),
  z.object({ kind: z.enum(['ai_handoff', 'line_transferred', 'sla_breached']), reason: optionalText, deadline: optionalText }),
]);

async function enqueueTx(tx: Tx, row: { kind: AgentEventKind; ticketId?: string; spikeId?: string; source: AgentEventSource }): Promise<void> {
  const body = agentEventBody(row.source);
  await tx.insert(agentEvents).values({ eventId: row.source.eventId, kind: row.kind, ticketId: row.ticketId ?? null, spikeId: row.spikeId ?? null, body });
}

/**
 * Обработчик разбора событий предметной области: передача помощником, передача на вторую линию, нарушение SLA ставят
 * строку очереди. Точка сохранения: сбой здесь не откатывает событие, правила и другие обработчики.
 */
export async function handleAgentEvent(tx: Tx, event: DomainEvent): Promise<void> {
  if (!TICKET_KINDS.has(event.kind) || !agentEventSettings()) return;
  try {
    await tx.transaction(async (point) => {
      const ticket = (await ticketSourceTx(point, [event.ticketId])).get(event.ticketId);
      // Организация без AI-обработки и "Неопознанные": события нет (решение 6).
      if (!ticket) return;
      // Схема по виду события (HDA2, К15): запрос анализа без requestId не ставится, остальные поля строкой или null.
      const parsed = eventPayload.safeParse({ kind: event.kind, ...(typeof event.payload === 'object' && event.payload !== null ? event.payload : {}) });
      if (!parsed.success) {
        logEvent('warn', 'agent.event_invalid', { eventId: event.eventId, kind: event.kind });
        return;
      }
      const payload = parsed.data;
      const source: AgentEventSource =
        payload.kind === 'code_analysis_requested'
          ? { eventId: randomUUID(), kind: 'code_analysis_requested', occurredOn: event.createdOn, ticket, analysisRequestId: payload.requestId }
          : { eventId: randomUUID(), kind: payload.kind, occurredOn: event.createdOn, ticket, reason: payload.reason ?? null, deadline: payload.deadline ?? null };
      await enqueueTx(point, { kind: event.kind as AgentEventKind, ticketId: event.ticketId, source });
    });
  } catch (error) {
    logEvent('error', 'agent.event_enqueue_failed', { eventId: event.eventId, kind: event.kind, error: error instanceof Error ? error.name : 'ошибка' });
  }
}

/** Событие всплеска в транзакции задачи всплесков: номера обращений окна только из организаций, видимых агенту. */
export async function enqueueSpikeEventTx(tx: Tx, spike: DetectedSpike): Promise<void> {
  if (!agentEventSettings()) return;
  const ids = await signatureTicketIdsTx(tx, { signature: spike.signature, since: new Date(spike.detectedOn.getTime() - spike.windowMinutes * 60_000), until: spike.detectedOn });
  const visible = [...(await ticketSourceTx(tx, ids)).values()].map((t) => t.number).sort((a, b) => a - b);
  await enqueueTx(tx, {
    kind: 'signature_spike',
    spikeId: spike.spikeId,
    source: {
      eventId: randomUUID(),
      kind: 'signature_spike',
      occurredOn: spike.detectedOn,
      spike: { signature: spike.signature, orgCount: spike.orgCount, ticketCount: spike.ticketCount, windowMinutes: spike.windowMinutes, ticketNumbers: visible.slice(0, 50) },
    },
  });
}

type Claimed = { eventId: string; kind: AgentEventKind; ticketId: string | null; body: Record<string, unknown>; attempts: number; runToken: RunToken | null };

/** Захват одной строки: срок захвата, при необходимости новый токен запуска. Значение токена только в памяти. */
async function claimTx(system: SystemActor, now: Date): Promise<Claimed | null> {
  return withActor(system, async (tx) => {
    const [row] = await tx
      .select()
      .from(agentEvents)
      .where(and(eq(agentEvents.status, 'queued'), lte(agentEvents.nextAttemptOn, now)))
      .orderBy(agentEvents.createdOn)
      .limit(1)
      .for('update', { skipLocked: true });
    if (!row) return null;
    let runToken: RunToken | null = null;
    if (RUN_TOKEN_KINDS.has(row.kind) && row.ticketId) {
      const [parent] = await tx
        .select({ tokenId: agentTokens.tokenId })
        .from(agentTokens)
        .where(and(eq(agentTokens.isEventParent, true), isNull(agentTokens.revokedAt), isNull(agentTokens.parentTokenId), gt(agentTokens.expiresAt, now)))
        .limit(1);
      if (parent)
        runToken = await issueTicketRunTokenTx(tx, system, { parentTokenId: parent.tokenId, ticketId: row.ticketId, eventId: row.eventId, ...(row.kind === 'code_analysis_requested' ? { purpose: 'code_analysis' as const } : {}) }, now);
    }
    await tx
      .update(agentEvents)
      .set({ nextAttemptOn: new Date(now.getTime() + LEASE_MINUTES * 60_000), runTokenId: runToken?.tokenId ?? row.runTokenId })
      .where(eq(agentEvents.eventId, row.eventId));
    return { eventId: row.eventId, kind: row.kind as AgentEventKind, ticketId: row.ticketId, body: row.body, attempts: row.attempts, runToken };
  });
}

/** Бюджет времени одного запуска отправки: задача идёт раз в минуту, следующий запуск не должен догнать этот. */
export const AGENT_DISPATCH_BUDGET_MS = 50_000;

/**
 * Отправка очереди: задача agent.events_dispatch раз в минуту. До пяти попыток с паузами 1, 5, 15, 60 минут.
 * Запуск ограничен бюджетом времени и останавливается, если адрес не ответил (проверка качества, Q4): адрес один на
 * все события, и 50 событий по 10 секунд тайм-аута держали бы задачу больше восьми минут. Остальные события ждут
 * следующей минуты без потраченной попытки. Ответ с кодом ошибки отправку не останавливает: адрес отвечает.
 */
export async function dispatchAgentEvents(system: SystemActor, opts: { now?: Date; batch?: number; budgetMs?: number; clock?: () => number } = {}): Promise<{ sent: number; failed: number }> {
  requireSystem(system);
  const settings = agentEventSettings();
  const result = { sent: 0, failed: 0 };
  if (!settings) return result;
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? AGENT_DISPATCH_BUDGET_MS);
  for (let i = 0; i < (opts.batch ?? 50); i += 1) {
    if (clock() >= deadline) {
      logEvent('warn', 'agent.events_budget', { sent: result.sent, failed: result.failed });
      break;
    }
    const now = opts.now ?? new Date();
    const claimed = await claimTx(system, now);
    if (!claimed) break;
    const body = claimed.runToken
      ? { ...claimed.body, run_token: { value: claimed.runToken.value, tools: [...claimed.runToken.tools], expires_on: claimed.runToken.expiresAt.toISOString() } }
      : claimed.body;
    const raw = JSON.stringify(body);
    const outcome = await settings.sender.send({ url: settings.url, body: raw, headers: agentEventHeaders({ secret: settings.secret, rawBody: raw, eventId: claimed.eventId, kind: claimed.kind, now }) });
    await withActor(system, async (tx) => {
      if (outcome.ok) {
        await tx.update(agentEvents).set({ status: 'sent', sentOn: new Date(), lastStatus: outcome.status }).where(eq(agentEvents.eventId, claimed.eventId));
        return;
      }
      // Токен запуска неотправленного события не должен жить: агент его не получил.
      if (claimed.runToken) await revokeTicketRunTokenTx(tx, system, { tokenId: claimed.runToken.tokenId });
      const attempts = claimed.attempts + 1;
      const done = attempts >= MAX_ATTEMPTS;
      await tx
        .update(agentEvents)
        .set({
          attempts,
          status: done ? 'failed' : 'queued',
          lastStatus: outcome.status,
          nextAttemptOn: new Date(now.getTime() + (RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)] ?? 60) * 60_000),
        })
        .where(eq(agentEvents.eventId, claimed.eventId));
    });
    if (outcome.ok) result.sent += 1;
    else result.failed += 1;
    logEvent(outcome.ok ? 'info' : 'warn', 'agent.event_sent', { eventId: claimed.eventId, kind: claimed.kind, ok: outcome.ok, status: outcome.status });
    // Адрес не ответил (тайм-аут, обрыв сети): следующие события ждали бы столько же.
    if (!outcome.ok && outcome.status === null) {
      logEvent('warn', 'agent.events_unreachable', { eventId: claimed.eventId });
      break;
    }
  }
  return result;
}

/** Ночная очистка: журнал вызовов старше 365 суток, события старше 30 суток, токены запуска, истёкшие больше 7 суток назад. */
export async function cleanupAgentData(system: SystemActor, now: Date = new Date()): Promise<{ calls: number; events: number; runTokens: number }> {
  requireSystem(system);
  // Журнал и события пачками по CLEANUP_BATCH в отдельных транзакциях, число строк по rowCount: раньше одна транзакция
  // удаляла всё и возвращала все идентификаторы (HDA2, М14).
  const callsBefore = new Date(now.getTime() - 365 * 86_400_000).toISOString();
  const eventsBefore = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const calls = await deleteInBatches(system, (tx) =>
    tx.execute(sql`delete from hda_agent_tool_calls where call_id in (select call_id from hda_agent_tool_calls where created_on < ${callsBefore}::timestamptz limit ${CLEANUP_BATCH})`),
  );
  const events = await deleteInBatches(system, (tx) =>
    tx.execute(sql`delete from hda_agent_events where event_id in (select event_id from hda_agent_events where created_on < ${eventsBefore}::timestamptz limit ${CLEANUP_BATCH})`),
  );
  return withActor(system, async (tx) => {
    // Токен со строками журнала вызовов или событий держит внешний ключ: он уйдёт после их очистки.
    const runTokens = await tx
      .delete(agentTokens)
      .where(
        and(
          isNotNull(agentTokens.parentTokenId),
          lt(agentTokens.expiresAt, new Date(now.getTime() - 7 * 86_400_000)),
          sql`not exists (select 1 from hda_agent_tool_calls c where c.token_id = ${agentTokens.tokenId})`,
          sql`not exists (select 1 from hda_agent_events e where e.run_token_id = ${agentTokens.tokenId})`,
        ),
      )
      .returning({ id: agentTokens.tokenId });
    return { calls, events, runTokens: runTokens.length };
  });
}

/** Строк в одной пачке ночной очистки (HDA2, М14; как cleanupAiRuns). */
const CLEANUP_BATCH = 5000;

/** Удаляет пачками, пока пачка полная; не больше 200 пачек за запуск, остаток уйдёт следующей ночью. */
async function deleteInBatches(system: SystemActor, step: (tx: Tx) => Promise<{ rowCount: number | null }>): Promise<number> {
  let total = 0;
  for (let batch = 0; batch < 200; batch++) {
    const removed = (await withActor(system, step)).rowCount ?? 0;
    total += removed;
    if (removed < CLEANUP_BATCH) break;
  }
  return total;
}
