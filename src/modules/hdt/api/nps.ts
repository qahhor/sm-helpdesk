import 'server-only';
import * as z from 'zod';
import { type ClientActor, withActor } from '@/db/with-actor';
import { adminGuards, consumeRateLimit, rateKey, readFunction, writeSettingTx } from '@/modules/hdc/api';
import { clientSurveyEnabled } from '@/modules/hdu/api/orgs';
import { NPS_SURVEY } from '../functions';
import { cleanUserText } from '@/modules/hdc/pref';
import { RATE_RULES } from './rate-rules';
import { readSlaConfig } from '@/modules/hdr/api';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { orgFacts } from '@/modules/hdu/api/orgs';
import { auditAsStaff } from '../core/metrics';
import { answerNpsTx, npsAnswersTx, npsPromptTx, npsWindowsTx, orgNpsAnswersTx, postponeNpsTx, saveNpsReviewTx } from '../core/nps';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { type CsvValue, localMinute, percent, type Period } from '../metrics-util';
import { npsGroup, npsSummary, type NpsSummary } from '../nps';
import { NPS_COMMENT_MAX, NPS_REVIEW_MAX, NPS_SURVEY_SETTING, NPS_WINDOW_DAYS, type NpsChannel, type NpsGroup, REPORT_REVIEW_ROLES } from '../pref';
import { canSeeBreakdown, metricsPeriod } from './metrics';

// Модуль hdt, слой api: опрос NPS (план SQ1, шаг SQ1-1; решение 0421). Клиент отвечает и откладывает только за себя в
// текущей организации (актор из проверенной сессии, вход по схеме). Показатели видят все сотрудники, как страницу
// "Показатели" (решение 14 плана M8); заметку о разборе критика пишут Customer Care и администратор. Модели AI ответы
// не передаются (перечень 14.3 ТЗ не меняется).

const DAY = 86_400_000;
/** Ответов в расчёте показателей. Больше: страница говорит "посчитано по последним N". */
export const NPS_ROW_CAP = 20_000;
/** Критиков в списке разбора. */
export const NPS_DETRACTORS_LIMIT = 200;
export { NPS_REVIEW_MAX };

const { requireFreshAdmin } = adminGuards(HdtError);

const answerInput = z.strictObject({
  score: z.coerce.number().int().min(0).max(10),
  // Комментарий из одних пробелов считается пустым: человек его не писал.
  comment: z.preprocess((value) => (typeof value !== 'string' || value.trim() === '' ? undefined : value), z.string().overwrite(cleanUserText).trim().max(NPS_COMMENT_MAX).optional()),
});

/**
 * Включён ли опрос в кабинете (решение 0421, п. 7). По умолчанию выключен: в биллинге Smartup есть свой опрос NPS,
 * клиента не спрашивают дважды. Включает администратор после сверки с ним.
 */
export async function npsSurveyEnabled(): Promise<boolean> {
  return readFunction(NPS_SURVEY);
}

/** Опрос открыт клиенту: включён для портала и не выключен у его организации (решение 0658). */
const surveyOpen = async (actor: ClientActor): Promise<boolean> => (await npsSurveyEnabled()) && (await clientSurveyEnabled(actor));

/** Показать ли участнику карточку опроса на главной кабинета. Опрос выключен: нет. */
export function npsPrompt(ctx: { actor: ClientActor }, now: Date = new Date()): Promise<boolean> {
  if (ctx?.actor?.type !== 'client') throw new HdtError('forbidden');
  return surveyOpen(ctx.actor).then((on) => (on ? npsPromptTx(ctx.actor, now) : false));
}

/** Включить или выключить опрос: администратор со свежим входом, журнал settings.changed той же транзакцией. */
export async function saveNpsSurvey(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parseInput(z.strictObject({ enabled: z.boolean() }), input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, NPS_SURVEY_SETTING, data.enabled));
}

/** Ответ участника в кабинете. Уже ответил в этом окне: already_rated. */
export async function answerNps(ctx: { actor: ClientActor }, input: unknown, now: Date = new Date()): Promise<void> {
  if (ctx?.actor?.type !== 'client') throw new HdtError('forbidden');
  const data = parseInput(answerInput, input);
  if (!(await surveyOpen(ctx.actor))) throw new HdtError('forbidden');
  await answerNpsTx(ctx.actor, { score: data.score, comment: data.comment ?? null, channel: 'portal' satisfies NpsChannel }, now);
}

/** "Спросить позже": на 14 дней, второй раз до следующего окна. */
export async function postponeNps(ctx: { actor: ClientActor }, now: Date = new Date()): Promise<void> {
  if (ctx?.actor?.type !== 'client') throw new HdtError('forbidden');
  if (!(await surveyOpen(ctx.actor))) throw new HdtError('forbidden');
  await postponeNpsTx(ctx.actor, now);
}

const REVIEW_ROLES: readonly string[] = REPORT_REVIEW_ROLES;

/** Заметку о разборе критика пишут Customer Care и администратор. */
export function canReviewNps(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && REVIEW_ROLES.includes(ctx.actor.staffRole);
}

export type NpsAnswerView = {
  responseId: string;
  orgId: string;
  orgName: string;
  category: 'A' | 'B' | 'C' | 'D' | null;
  userName: string;
  score: number;
  group: NpsGroup;
  comment: string | null;
  answeredOn: Date;
  review: { note: string; by: string; on: Date } | null;
};

export type NpsMetrics = {
  period: Period;
  summary: NpsSummary;
  /** Окна опроса, открытые в периоде: спрошено, ответили, отложили сейчас, пропустили; доля ответивших. */
  windows: { asked: number; answered: number; postponed: number; skipped: number; answeredPercent: number | null };
  /** По месяцам периода в часовом поясе календаря поддержки, по порядку: 'ГГГГ-ММ'. */
  months: { month: string; summary: NpsSummary }[];
  /** По категориям клиентов A-D и без категории (null), по порядку. */
  categories: { category: 'A' | 'B' | 'C' | 'D' | null; summary: NpsSummary }[];
  detractors: NpsAnswerView[];
  capped: boolean;
  canReview: boolean;
  /** Опрос в кабинете включён (решение 0421, п. 7); переключать может администратор. */
  surveyEnabled: boolean;
  canSwitchSurvey: boolean;
};

const CATEGORIES = ['A', 'B', 'C', 'D', null] as const;

async function loadAnswers(ctx: StaffContext, period: Period, limit: number, onlyDetractors: boolean): Promise<NpsAnswerView[]> {
  const rows = await withActor(ctx.actor, (tx) => npsAnswersTx(tx, period, limit, onlyDetractors));
  const [orgs, names] = await Promise.all([orgFacts(ctx.actor, rows.map((row) => row.orgId)), namesOf(ctx.actor, [...rows.map((row) => row.userId), ...rows.flatMap((row) => (row.reviewedBy ? [row.reviewedBy] : []))])]);
  const orgById = new Map(orgs.map((org) => [org.orgId, org]));
  return rows.map((row) => ({
    responseId: row.responseId,
    orgId: row.orgId,
    orgName: orgById.get(row.orgId)?.name ?? '',
    category: orgById.get(row.orgId)?.category ?? null,
    userName: names.get(row.userId) ?? '',
    score: row.score,
    group: npsGroup(row.score),
    comment: row.comment,
    answeredOn: row.answeredOn,
    review: row.reviewNote && row.reviewedBy && row.reviewedOn ? { note: row.reviewNote, by: names.get(row.reviewedBy) ?? '', on: row.reviewedOn } : null,
  }));
}

/** Подраздел "NPS" в "Показателях": индекс, распределение, доля ответивших, месяцы, категории, критики. */
export async function getNpsMetrics(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<NpsMetrics> {
  const period = await metricsPeriod(ctx, input, now);
  const timeZone = (await withActor(ctx.actor, readSlaConfig)).calendar.timeZone;
  const [answers, windows] = await Promise.all([loadAnswers(ctx, period, NPS_ROW_CAP, false), withActor(ctx.actor, (tx) => npsWindowsTx(tx, period))]);
  const byMonth = new Map<string, number[]>();
  for (const answer of [...answers].reverse()) {
    const month = localMinute(answer.answeredOn, timeZone).slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), answer.score]);
  }
  const asked = windows.answered + windows.postponed + windows.skipped;
  return {
    period,
    summary: npsSummary(answers.map((answer) => answer.score)),
    windows: { asked, answered: windows.answered, postponed: windows.postponed, skipped: windows.skipped, answeredPercent: percent(windows.answered, asked) },
    months: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, scores]) => ({ month, summary: npsSummary(scores) })),
    categories: CATEGORIES.map((category) => ({ category, summary: npsSummary(answers.filter((answer) => answer.category === category).map((answer) => answer.score)) })).filter((row) => row.summary.count > 0),
    detractors: answers.filter((answer) => answer.group === 'detractor').slice(0, NPS_DETRACTORS_LIMIT),
    capped: answers.length >= NPS_ROW_CAP,
    canReview: canReviewNps(ctx),
    surveyEnabled: await npsSurveyEnabled(),
    canSwitchSurvey: ctx.actor.staffRole === 'admin',
  };
}

const reviewInput = z.strictObject({ responseId: z.uuid(), note: z.string().overwrite(cleanUserText).trim().min(1).max(NPS_REVIEW_MAX) });

/** Заметка о разборе ответа критика. Запись в журнал аудита в той же транзакции. */
export async function saveNpsReview(ctx: StaffContext, input: unknown): Promise<void> {
  if (!canReviewNps(ctx)) throw new HdtError('forbidden');
  const data = parseInput(reviewInput, input);
  await saveNpsReviewTx(ctx.actor, data.responseId, data.note);
}

/** NPS организации за последнее окно опроса (90 дней): карточка организации у сотрудника. Нет ответов: null. */
export async function orgNps(ctx: StaffContext, orgId: string, now: Date = new Date()): Promise<NpsSummary | null> {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
  const id = z.uuid().safeParse(orgId);
  if (!id.success) throw new HdtError('invalid_input');
  const rows = await withActor(ctx.actor, (tx) => orgNpsAnswersTx(tx, id.data, new Date(now.getTime() - NPS_WINDOW_DAYS * DAY)));
  return rows.length === 0 ? null : npsSummary(rows.map((row) => row.score));
}

export const NPS_REPORT = 'nps';
/** Колонки выгрузки: ключи agent.metrics.csv.columns (подписи на языке сотрудника подставляет обработчик адреса). */
const NPS_EXPORT_COLUMNS = ['answered', 'org', 'category', 'user', 'score', 'group', 'comment', 'reviewNote', 'reviewedBy', 'reviewed'] as const;

export type NpsExport = { report: typeof NPS_REPORT; period: Period; columns: readonly string[]; rows: CsvValue[][]; truncated: boolean };

/**
 * Выгрузка ответов периода в CSV: те, кому открыт срез по организациям (как отчёт низких оценок), с общим пределом
 * частоты выгрузок и записью в журнал аудита. Группа ответа кодом (promoter, passive, detractor).
 */
export async function exportNps(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<NpsExport> {
  if (!canSeeBreakdown(ctx)) throw new HdtError('forbidden');
  const period = await metricsPeriod(ctx, input, now);
  const limit = await consumeRateLimit(rateKey('metrics-export:user', ctx.actor.userId), RATE_RULES.metricsExportPerUser, now);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const timeZone = (await withActor(ctx.actor, readSlaConfig)).calendar.timeZone;
  const answers = await loadAnswers(ctx, period, NPS_ROW_CAP, false);
  const rows: CsvValue[][] = answers.map((a) => [
    localMinute(a.answeredOn, timeZone),
    a.orgName,
    a.category ?? '',
    a.userName,
    a.score,
    a.group,
    a.comment ?? '',
    a.review?.note ?? '',
    a.review?.by ?? '',
    a.review ? localMinute(a.review.on, timeZone) : '',
  ]);
  const truncated = answers.length >= NPS_ROW_CAP;
  await auditAsStaff(ctx.actor, { action: 'metrics.exported', objectType: 'metrics', diff: { report: NPS_REPORT, from: period.fromDay, to: period.toDay, rows: rows.length, truncated } });
  return { report: NPS_REPORT, period, columns: NPS_EXPORT_COLUMNS, rows, truncated };
}
