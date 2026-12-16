import 'server-only';
import { and, asc, eq, gt, gte, isNotNull, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { distinctOrgCountTx } from '@/modules/hdt/api/known-problems';
import { serverOptions } from '@/modules/hdu/api/servers';
import { requireProblemTx } from '../core/problems';
import { HdpError } from '../error';
import { parseInput, problemNumberInput } from '../input';
import { OUTAGE_POSTMORTEM_MAX, OUTAGE_SERVERS_MAX, OUTAGE_SEVERITIES, type OutageSeverity, PROBLEM_KINDS, type ProblemKind } from '../pref';
import { announcements, announcementTranslations, problems } from '../schema';
import { pgErrorCode } from '../util';
import { isAnnouncer, requireProblemWriter } from './roles';

// Модуль hdp, слой api: сбой сервиса как вид известной проблемы (план SQ1, шаг SQ1-3, решение 0423). Сбой ведут те же
// сотрудники, что проблему (agent_l2, care, admin): вид, важность, затронутые серверы, начало, обнаружение,
// восстановление и разбор после сбоя. Объявление о сбое выпускается обычным объявлением со ссылкой на проблему
// (care и admin); при восстановлении действующие объявления сбоя заканчиваются, если восстановление отметил тот, кто
// ведёт объявления. Привязка обращений и рассылка обновлений общие с проблемой. Клиент полей сбоя не видит.

const moment = z.iso.datetime({ offset: true }).nullable();

const saveInput = z
  .strictObject({
    number: problemNumberInput,
    kind: z.enum(PROBLEM_KINDS),
    severity: z.enum(OUTAGE_SEVERITIES).nullable(),
    serverIds: z.array(z.uuid()).max(OUTAGE_SERVERS_MAX),
    startedOn: moment,
    detectedOn: moment,
    restoredOn: moment,
    postmortem: z.string().trim().max(OUTAGE_POSTMORTEM_MAX),
    /** Подтверждение "удалить поля сбоя" при смене вида на ошибку (план HDP1, В, Б5). */
    clearFields: z.boolean().optional(),
  })
  // Важность только у сбоя; обнаружение и восстановление не раньше начала, восстановление только при известном начале.
  .refine((v) => v.kind === 'outage' || v.severity === null)
  .refine((v) => {
    const start = v.startedOn ? Date.parse(v.startedOn) : null;
    if (v.restoredOn && start === null) return false;
    return [v.detectedOn, v.restoredOn].every((value) => !value || start === null || Date.parse(value) >= start);
  });

export type OutageAnnouncement = { announcementId: string; serverId: string | null; title: string | null; startsOn: Date; endsOn: Date; active: boolean };

export type Outage = {
  kind: ProblemKind;
  severity: OutageSeverity | null;
  serverIds: string[];
  startedOn: Date | null;
  detectedOn: Date | null;
  restoredOn: Date | null;
  postmortem: string | null;
  announcements: OutageAnnouncement[];
};

/** Поля сбоя проблемы и её объявления; нет проблемы: null. Читают все сотрудники. */
export async function outageOf(ctx: StaffContext, numberValue: unknown, now: Date = new Date()): Promise<Outage | null> {
  if (ctx.actor.type !== 'staff') throw new HdpError('forbidden');
  const parsed = problemNumberInput.safeParse(numberValue);
  if (!parsed.success) return null;
  return withActor(ctx.actor, async (tx) => {
    const [row] = await tx
      .select({
        problemId: problems.problemId,
        kind: problems.kind,
        severity: problems.severity,
        serverIds: problems.serverIds,
        startedOn: problems.startedOn,
        detectedOn: problems.detectedOn,
        restoredOn: problems.restoredOn,
        postmortem: problems.postmortem,
      })
      .from(problems)
      .where(eq(problems.number, parsed.data))
      .limit(1);
    if (!row) return null;
    const linked = await tx
      .select({ announcementId: announcements.announcementId, serverId: announcements.serverId, startsOn: announcements.startsOn, endsOn: announcements.endsOn, sourceLocale: announcements.sourceLocale })
      .from(announcements)
      .where(eq(announcements.problemId, row.problemId))
      .orderBy(asc(announcements.startsOn));
    const titles = linked.length
      ? await tx
          .select({ id: announcementTranslations.announcementId, locale: announcementTranslations.locale, title: announcementTranslations.title })
          .from(announcementTranslations)
          .where(sql`${announcementTranslations.announcementId} in (${sql.join(linked.map((a) => sql`${a.announcementId}::uuid`), sql`, `)})`)
      : [];
    return {
      kind: row.kind,
      severity: row.severity,
      serverIds: row.serverIds,
      startedOn: row.startedOn,
      detectedOn: row.detectedOn,
      restoredOn: row.restoredOn,
      postmortem: row.postmortem,
      announcements: linked.map((a) => ({
        announcementId: a.announcementId,
        serverId: a.serverId,
        title: titles.find((t) => t.id === a.announcementId && t.locale === a.sourceLocale)?.title ?? null,
        startsOn: a.startsOn,
        endsOn: a.endsOn,
        active: a.startsOn <= now && a.endsOn > now,
      })),
    };
  });
}

/** Действующие и будущие объявления сбоя заканчиваются сейчас (как досрочное окончание объявления). Возвращает их число. */
async function endOutageAnnouncementsTx(tx: Tx, problemId: string, now: Date): Promise<number> {
  const rows = await tx
    .select({ id: announcements.announcementId, startsOn: announcements.startsOn, kind: announcements.kind })
    .from(announcements)
    .where(and(eq(announcements.problemId, problemId), gt(announcements.endsOn, now)))
    .for('update');
  for (const row of rows) {
    const startsOn = row.startsOn < now ? row.startsOn : new Date(now.getTime() - 1000);
    await tx.update(announcements).set({ startsOn, endsOn: now }).where(eq(announcements.announcementId, row.id));
    await writeAudit(tx, { action: 'announcement.ended', objectType: 'announcement', objectId: row.id, diff: { kind: row.kind, reason: 'outage_restored' } });
  }
  return rows.length;
}

export type SaveOutageResult = { endedAnnouncements: number; activeAnnouncements: number };

/**
 * Сохранить вид и поля сбоя (решение 0423). Серверы только из справочника. Закрытая проблема не меняется (триггер
 * базы). Первая отметка восстановления заканчивает объявления сбоя, если её ставит care или admin; у второй линии
 * объявления остаются, страница предлагает закончить их в разделе объявлений. Журнал: problem.outage_saved без текста
 * разбора.
 */
export async function saveOutage(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<SaveOutageResult> {
  requireProblemWriter(ctx);
  const data = parseInput(saveInput, input);
  const serverIds = [...new Set(data.serverIds)];
  if (serverIds.length > 0) {
    const known = new Set((await serverOptions(ctx.actor)).map((s) => s.serverId));
    if (serverIds.some((id) => !known.has(id))) throw new HdpError('invalid_input');
  }
  const outage = data.kind === 'outage';
  const values = {
    kind: data.kind,
    severity: outage ? data.severity : null,
    serverIds: outage ? serverIds : [],
    startedOn: outage && data.startedOn ? new Date(data.startedOn) : null,
    detectedOn: outage && data.detectedOn ? new Date(data.detectedOn) : null,
    restoredOn: outage && data.restoredOn ? new Date(data.restoredOn) : null,
    postmortem: outage && data.postmortem ? data.postmortem : null,
  };
  try {
    return await withActor(ctx.actor, async (tx) => {
      const problem = await requireProblemTx(tx, { number: data.number }, { lock: true });
      if (problem.status === 'closed') throw new HdpError('problem_closed');
      const [before] = await tx
        .select({ kind: problems.kind, severity: problems.severity, serverIds: problems.serverIds, startedOn: problems.startedOn, detectedOn: problems.detectedOn, restoredOn: problems.restoredOn, postmortem: problems.postmortem })
        .from(problems)
        .where(eq(problems.problemId, problem.problemId));
      // Смена вида на "ошибку" стирает поля сбоя (Б5): при заполненных полях только с подтверждением, журнал это пишет.
      const filled = before?.kind === 'outage' && (before.severity !== null || before.serverIds.length > 0 || before.startedOn !== null || before.detectedOn !== null || before.restoredOn !== null || before.postmortem !== null);
      const clearing = !outage && filled;
      if (clearing && !data.clearFields) throw new HdpError('outage_fields_filled');
      await tx.update(problems).set(values).where(eq(problems.problemId, problem.problemId));
      await writeAudit(tx, {
        action: 'problem.outage_saved',
        objectType: 'problem',
        objectId: problem.problemId,
        diff: {
          number: problem.number,
          kind: values.kind,
          severity: values.severity,
          servers: values.serverIds.length,
          startedOn: values.startedOn?.toISOString() ?? null,
          detectedOn: values.detectedOn?.toISOString() ?? null,
          restoredOn: values.restoredOn?.toISOString() ?? null,
          postmortem: values.postmortem !== null,
          ...(clearing ? { fieldsCleared: true } : {}),
        },
      });
      const restoredNow = values.restoredOn !== null && !before?.restoredOn;
      const ended = restoredNow && isAnnouncer(ctx) ? await endOutageAnnouncementsTx(tx, problem.problemId, now) : 0;
      const [active] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(announcements)
        .where(and(eq(announcements.problemId, problem.problemId), gt(announcements.endsOn, now)));
      return { endedAnnouncements: ended, activeAnnouncements: active?.n ?? 0 };
    });
  } catch (error) {
    if (pgErrorCode(error) === '23514') throw new HdpError('invalid_input');
    throw error;
  }
}

const metricsInput = z.strictObject({ from: z.date(), to: z.date() });
const OUTAGE_ROWS = 20;

export type OutageRow = { number: number; internalTitle: string; severity: OutageSeverity | null; startedOn: Date; restoredOn: Date | null; minutes: number | null; ticketCount: number; orgCount: number };

export type OutageMetrics = {
  count: number;
  bySeverity: Record<OutageSeverity | 'none', number>;
  /** Не восстановленные из начавшихся в периоде. */
  open: number;
  /** Суммарный простой восстановленных, минут. */
  downtimeMinutes: number;
  averageMinutesToDetect: number | null;
  averageMinutesToRestore: number | null;
  ticketCount: number;
  orgCount: number;
  rows: OutageRow[];
};

/**
 * Показатели сбоев, начавшихся в периоде (решение 0423): число по важности, простой, среднее время до обнаружения и до
 * восстановления от начала, привязанные обращения и организации. Видят все сотрудники, как показатели проблем.
 */
export async function outageMetrics(ctx: StaffContext, value: unknown): Promise<OutageMetrics> {
  if (ctx.actor.type !== 'staff') throw new HdpError('forbidden');
  const parsed = metricsInput.safeParse(value);
  if (!parsed.success) throw new HdpError('invalid_input');
  const { from, to } = parsed.data;
  const minutes = (a: typeof problems.restoredOn | typeof problems.detectedOn) => sql`extract(epoch from (${a} - ${problems.startedOn})) / 60`;
  return withActor(ctx.actor, async (tx) => {
    const where = and(eq(problems.kind, 'outage'), isNotNull(problems.startedOn), gte(problems.startedOn, from), lt(problems.startedOn, to), sql`${problems.status} <> 'draft'`);
    const [total] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        sev1: sql<number>`(count(*) filter (where ${problems.severity} = 'sev1'))::int`,
        sev2: sql<number>`(count(*) filter (where ${problems.severity} = 'sev2'))::int`,
        sev3: sql<number>`(count(*) filter (where ${problems.severity} = 'sev3'))::int`,
        open: sql<number>`(count(*) filter (where ${problems.restoredOn} is null))::int`,
        downtime: sql<number>`coalesce(sum(${minutes(problems.restoredOn)}), 0)::float8`,
        detect: sql<number | null>`avg(${minutes(problems.detectedOn)})::float8`,
        restore: sql<number | null>`avg(${minutes(problems.restoredOn)})::float8`,
        tickets: sql<number>`coalesce(sum(${problems.ticketCount}), 0)::int`,
      })
      .from(problems)
      .where(where);
    const rows = await tx
      .select({
        number: problems.number,
        internalTitle: problems.internalTitle,
        severity: problems.severity,
        startedOn: problems.startedOn,
        restoredOn: problems.restoredOn,
        minutes: sql<number | null>`(${minutes(problems.restoredOn)})::float8`,
        ticketCount: problems.ticketCount,
        orgCount: problems.orgCount,
      })
      .from(problems)
      .where(where)
      .orderBy(sql`${problems.startedOn} desc`, problems.number)
      .limit(OUTAGE_ROWS);
    // Организация в нескольких сбоях периода считается один раз (план HDP1, З, Б6): сумма org_count её повторяет.
    const ids = await tx.select({ id: problems.problemId }).from(problems).where(where);
    const orgs = await distinctOrgCountTx(tx, ids.map((r) => r.id));
    const t = total!;
    const round = (value: number | null) => (value === null ? null : Math.round(value));
    return {
      count: t.count,
      bySeverity: { sev1: t.sev1, sev2: t.sev2, sev3: t.sev3, none: t.count - t.sev1 - t.sev2 - t.sev3 },
      open: t.open,
      downtimeMinutes: Math.round(t.downtime),
      averageMinutesToDetect: round(t.detect),
      averageMinutesToRestore: round(t.restore),
      ticketCount: t.tickets,
      orgCount: orgs,
      rows: rows.map((row) => ({ ...row, startedOn: row.startedOn!, minutes: round(row.minutes) })),
    };
  });
}
