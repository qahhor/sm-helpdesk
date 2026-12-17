import 'server-only';
import { createHash } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { logEvent } from '@/lib/log';
import { enqueue, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { readAllowedDomains } from '@/modules/hdk/api/publish';
import { stripQuote } from '@/modules/hdn/api/inbound';
import { firstLineTicket } from '@/modules/hdt/api/ai';
import { namesOf } from '@/modules/hdu/api/members';
import { orgAiProfile } from '@/modules/hdu/api/orgs';
import { replyRole } from '@/modules/hdu/api/recipients';
import { assembleFreeAnswerData, type FreeAnswerSourceInput } from '../assemble';
import { aiConfig } from '../api/config';
import { callAi } from '../api/run';
import { HdaError } from '../error';
import { AI_FIRST_LINE_TIMEOUT_MS, AI_FLAG_REASONS, AI_FREE_ANSWER_TTL_DAYS, type AiFlagReason } from '../pref';
import { FREE_ANSWER_ACTIONS_SYSTEM, FREE_ANSWER_SYSTEM, freeAnswerCallOutput, freeAnswerOutput } from './prompts';
import { aiActions, aiFreeAnswers, type FreeAnswerIssueRow, type FreeAnswerSourceRef } from '../schema';
import { errorCode, LOCALE_NAMES, unescapeData } from '../util';
import { type ReadActionResult, runReadAction } from './actions';
import { checkFreeAnswer, FREE_ANSWER_MAX_CHARS, type FreeSource } from './check';
import { redactionOf } from '../redaction';
import { requireAiWriter, isAiWriter } from '../roles';

// Модуль hda: свободный ответ помощника в режиме "тень" (решение 0450, FR-AI-03 в новой редакции; план HG1, шаг HG1-3).
//
// Первая линия работает как прежде (ТЗ 11.12): клиент получает ответ решением или передачу. Если администратор включил
// режим "тень", первая линия после поиска ставит задание ai.free_answer с найденными статьями. Фоновый процесс:
//   1. проверяет режим, общий выключатель и AI-обработку организации;
//   2. читает статьи от имени автора обращения (только опубликованное для клиента, машинный перевод с теми же
//      инвариантами, FR-AI-12) и собирает вход по перечню 14.3, как у первой линии;
//   3. вызывает модель под своей целью free_answer (журнал без текста; пределы клиента не расходуются);
//   4. проверяет ответ кодом (checkFreeAnswer) и пишет строку с итогом.
// Клиент строку не видит и ответа не получает. Сотрудник видит ответ на странице обращения и отмечает "верно" или
// "неверно" с записью в журнал аудита. Отметки - ворота перехода в режим "пилот" (решение 0450, раздел "Защита").


const MAX_TOKENS = 1200;

const locale = z.enum(LOCALES);
/** Статья во входе: номер, язык и часть из выдачи поиска. */
export type FreeAnswerArticle = { number: number; locale: Locale; part?: number };
export type FreeAnswerJob = { ticketId: string; locale: Locale; articles: readonly FreeAnswerArticle[] };
// Данные задания плоские (JobData): статьи одной строкой "номер:язык:часть", через запятую, не больше трёх.
const ARTICLES = /^\d{1,9}:(?:ru|uz|en):\d{0,4}(?:,\d{1,9}:(?:ru|uz|en):\d{0,4}){0,2}$/;
// Пустая строка: статей нет, ответ возможен только через действие чтения (HG1-6).
// queuedOn: когда задание поставлено; старше FREE_ANSWER_JOB_STALE_MS оно пропускается (HDA1, часть А). Задания без
// него (поставлены до HDA1) выполняются как прежде.
const jobInput = z.strictObject({ ticketId: z.uuid(), locale, articles: z.union([z.string().regex(ARTICLES), z.literal('')]), queuedOn: z.iso.datetime().optional() });
/** Задание тени, которое ждало очереди дольше 10 минут, не выполняется: обращение уже другое (HDA1, часть А). */
const FREE_ANSWER_JOB_STALE_MS = 10 * 60_000;

const encodeArticles = (articles: readonly FreeAnswerArticle[]) => articles.map((a) => `${a.number}:${a.locale}:${a.part ?? ''}`).join(',');
function decodeArticles(value: string): FreeAnswerArticle[] {
  if (value === '') return [];
  return value.split(',').map((item) => {
    const [number, lang, part] = item.split(':');
    return { number: Number(number), locale: lang as Locale, ...(part ? { part: Number(part) } : {}) };
  });
}

/** Задание свободного ответа после поиска первой линии. Сбой постановки ответ клиенту не задерживает. */
/**
 * Попадает ли обращение в тень (HDA2, М2): первые 4 байта SHA-256 идентификатора как число от 0 до 1 меньше доли. Отбор
 * постоянный: тот же ticketId всегда даёт тот же ответ, поэтому ответы клиента в одном обращении не меняют выбор.
 */
export function freeAnswerSampled(ticketId: string, share: number): boolean {
  if (share <= 0) return false;
  if (share >= 1) return true;
  return createHash('sha256').update(ticketId).digest().readUInt32BE(0) / 0x1_0000_0000 < share;
}

/** Тень этого обращения уже посчитана (HDA2, М2): вторая на ответ клиента в том же обращении не ставится. */
export async function hasFreeAnswer(system: SystemActor, ticketId: string): Promise<boolean> {
  const [row] = await withActor(system, (tx) => tx.select({ id: aiFreeAnswers.freeAnswerId }).from(aiFreeAnswers).where(eq(aiFreeAnswers.ticketId, ticketId)).limit(1));
  return row !== undefined;
}

export async function enqueueFreeAnswer(job: FreeAnswerJob): Promise<void> {
  const data = jobInput.parse({ ticketId: job.ticketId, locale: job.locale, articles: encodeArticles(job.articles.slice(0, 3)), queuedOn: new Date().toISOString() });
  await enqueue('ai.free_answer', data).catch((error: unknown) => logEvent('warn', 'ai.free_answer_enqueue_failed', { error: error instanceof Error ? error.name : 'ошибка' }));
}

export type FreeAnswerJobResult = 'passed' | 'rejected' | 'declined' | 'failed' | 'skipped';

/** ai.free_answer: свободный ответ по найденным статьям, проверка кодом и строка с итогом. Клиенту ничего не уходит. */
export async function runFreeAnswerJob(system: SystemActor, data: unknown): Promise<FreeAnswerJobResult> {
  if (system.type !== 'system') throw new Error('hda: задача только для системы');
  const job = jobInput.parse(data);
  const config = await aiConfig();
  if (!config.enabled || config.freeMode !== 'shadow') return 'skipped';
  if (job.queuedOn && Date.now() - Date.parse(job.queuedOn) > FREE_ANSWER_JOB_STALE_MS) return 'skipped';
  const t = await firstLineTicket(system, job.ticketId);
  // Решённое, закрытое и слитое (слитое закрывается) обращение тень не считает (HDA1, часть Б).
  if (!t || t.status === 'resolved' || t.status === 'closed') return 'skipped';
  const profile = await orgAiProfile(system, { orgId: t.orgId, userIds: [t.authorId] });
  if (!profile?.isAiEnabled) return 'skipped';
  const role = await replyRole(t.authorId, t.orgId);
  if (!role) return 'skipped';
  const author: ClientActor = { type: 'client', userId: t.authorId, orgId: t.orgId, orgRole: role };

  // Статьи от имени автора: только видимое ему опубликованное; машинный перевод с другими инвариантами не берётся.
  const articles = (await Promise.all(decodeArticles(job.articles).map((a) => assistantSolution(author, { number: a.number, locale: a.locale, ...(a.part === undefined ? {} : { part: a.part }) })))).filter(
    (s): s is NonNullable<typeof s> => s !== null && s.invariantsOk,
  );
  // С действиями чтения (HG1-6) ответ возможен и без статей: через результат действия.
  if (articles.length === 0 && !config.readActions) return 'skipped';

  const redaction = redactionOf(profile);
  const description = t.source === 'email' ? stripQuote(t.description) : t.description;
  const articleSources: FreeAnswerSourceInput[] = articles.map((s, i) => ({ ref: i + 1, title: s.title, text: s.text }));
  const assemble = (extra: FreeAnswerSourceInput[]) =>
    assembleFreeAnswerData({ title: t.title, description, clientMessages: t.clientMessages, sources: [...articleSources, ...extra], language: LOCALE_NAMES[job.locale], redaction });
  const refs: FreeAnswerSourceRef[] = articles.map((s, i) => ({ ref: i + 1, kind: s.type === 'solution' ? 'solution' : 'article', id: s.articleId, number: s.number, title: s.title }));
  const performed: ReadActionResult[] = [];
  const save = (row: { status: 'passed' | 'rejected' | 'declined' | 'failed'; runId?: string | null; answerText?: string | null; issues?: FreeAnswerIssueRow[] }) =>
    withActor(system, async (tx) => {
      const [saved] = await tx
        .insert(aiFreeAnswers)
        .values({ orgId: t.orgId, ticketId: t.ticketId, mode: 'shadow', locale: job.locale, sources: refs, runId: row.runId ?? null, status: row.status, answerText: row.answerText ?? null, issues: row.issues ?? [] })
        .returning({ freeAnswerId: aiFreeAnswers.freeAnswerId });
      // Журнал действий той же транзакцией: действие без строки ответа не остаётся (решение 0451).
      if (performed.length > 0)
        await tx
          .insert(aiActions)
          .values(performed.map((a) => ({ orgId: t.orgId, ticketId: t.ticketId, freeAnswerId: saved!.freeAnswerId, mode: 'shadow' as const, name: a.name, params: a.params, outcome: a.outcome, itemCount: a.itemCount })));
    });
  const ask = <T>(systemPrompt: string, data: string, schema: z.ZodType<T>) =>
    callAi(system, {
      purpose: 'free_answer',
      orgId: t.orgId,
      refId: null,
      ticketId: t.ticketId,
      // Пределы клиента не расходуются: теневой ответ не должен отнимать ответы первой линии (решение 0450).
      userId: null,
      system: systemPrompt,
      data,
      schema,
      maxTokens: MAX_TOKENS,
      structured: true,
      effort: 'low',
      timeoutMs: AI_FIRST_LINE_TIMEOUT_MS,
    });
  const failed = async (error: unknown) => {
    logEvent('warn', 'ai.free_answer_failed', { code: errorCode(error) });
    await save({ status: 'failed' });
    return 'failed' as const;
  };

  // Первый вызов: с действиями модель может вместо ответа попросить одно действие из белого списка.
  let assembled = assemble([]);
  let systemPrompt = config.readActions ? FREE_ANSWER_ACTIONS_SYSTEM : FREE_ANSWER_SYSTEM;
  let answer: z.infer<typeof freeAnswerOutput>;
  let runId: string;
  try {
    const first = config.readActions ? await ask(systemPrompt, assembled.data, freeAnswerCallOutput) : await ask(systemPrompt, assembled.data, freeAnswerOutput);
    // Нет ключа или исчерпан предел: строки нет, иначе каждое обращение без ключа получало бы пустую отметку.
    if (first.status !== 'ok') return 'skipped';
    answer = first.value;
    runId = first.runId;
    const call = 'call' in first.value ? (first.value.call as z.infer<typeof freeAnswerCallOutput>['call']) : null;
    if (call) {
      // Код выполняет действие от имени автора обращения под его правами (RLS): чужого модель не получит.
      const result = await runReadAction(author, call, { locale: job.locale, currentTicketNumber: t.number });
      performed.push(result);
      if (result.text === '') {
        const status = result.outcome === 'failed' ? 'failed' : 'declined';
        await save({ status, runId });
        return status;
      }
      const ref = articleSources.length + 1;
      refs.push({ ref, kind: 'action', id: call.name, number: result.params.ticketNumber ?? null, title: result.title });
      assembled = assemble([{ ref, title: result.title, text: result.text, clientText: result.clientText }]);
      // Второй вызов с результатом действия и подсказкой без действий: второго действия не бывает.
      systemPrompt = FREE_ANSWER_SYSTEM;
      const second = await ask(systemPrompt, assembled.data, freeAnswerOutput);
      // Действие уже выполнено и должно остаться в журнале: строка failed, а не пропуск.
      if (second.status !== 'ok') {
        await save({ status: 'failed', runId });
        return 'failed';
      }
      answer = second.value;
      runId = second.runId;
    }
  } catch (error) {
    return failed(error);
  }

  const text = unescapeData(answer.text).replace(/\r\n?/g, '\n').trim();
  if (!answer.answerable || text === '') {
    await save({ status: 'declined', runId });
    return 'declined';
  }
  const sources: FreeSource[] = assembled.sources.map((s, i) => ({ ref: s.ref, kind: refs[i]!.kind === 'solution' ? 'solution' : refs[i]!.kind === 'action' ? 'action' : 'article', id: refs[i]!.id, title: s.title, text: s.text, links: [] }));
  const check = checkFreeAnswer({ text, sources, ticketText: assembled.ticketText, locale: job.locale, system: systemPrompt, allowedDomains: await readAllowedDomains() });
  const status = check.issues.length === 0 ? 'passed' : 'rejected';
  await save({ status, runId, answerText: text.slice(0, 4000), issues: check.issues });
  logEvent('info', 'ai.free_answer', { status, issues: check.issues.map((i) => i.kind).join(','), long: text.length > FREE_ANSWER_MAX_CHARS, action: performed[0]?.name ?? null });
  return status;
}

export type FreeAnswerView = {
  freeAnswerId: string;
  status: 'passed' | 'rejected' | 'declined' | 'failed';
  text: string | null;
  sources: FreeAnswerSourceRef[];
  issues: FreeAnswerIssueRow[];
  verdict: 'correct' | 'wrong' | null;
  /** HDA2, У11 (решение 0568): причина "неверно", кто и когда отметил. Имя только видимое актору (раздел 10.3). */
  verdictReason: AiFlagReason | null;
  verdictByName: string | null;
  verdictByMe: boolean;
  verdictOn: Date | null;
  createdOn: Date;
};

/** Последний свободный ответ обращения для страницы сотрудника. Тем, кто не ведёт обращения, ничего. */
export async function freeAnswerView(ctx: StaffContext, input: unknown): Promise<FreeAnswerView | null> {
  if (ctx?.actor?.type !== 'staff') throw new HdaError('forbidden');
  const parsed = z.strictObject({ ticketId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  if (!isAiWriter(ctx)) return null;
  const [row] = await withActor(ctx.actor, (tx) =>
    tx
      .select({
        freeAnswerId: aiFreeAnswers.freeAnswerId,
        status: aiFreeAnswers.status,
        text: aiFreeAnswers.answerText,
        sources: aiFreeAnswers.sources,
        issues: aiFreeAnswers.issues,
        verdict: aiFreeAnswers.verdict,
        verdictReason: aiFreeAnswers.verdictReason,
        verdictBy: aiFreeAnswers.verdictBy,
        verdictOn: aiFreeAnswers.verdictOn,
        createdOn: aiFreeAnswers.createdOn,
      })
      .from(aiFreeAnswers)
      .where(eq(aiFreeAnswers.ticketId, parsed.data.ticketId))
      .orderBy(desc(aiFreeAnswers.createdOn))
      .limit(1),
  );
  if (!row) return null;
  const { verdictBy, verdictReason, ...rest } = row;
  const names = verdictBy ? await namesOf(ctx.actor, [verdictBy]) : new Map<string, string>();
  return {
    ...rest,
    verdictReason: (AI_FLAG_REASONS as readonly string[]).includes(verdictReason ?? '') ? (verdictReason as AiFlagReason) : null,
    verdictByName: verdictBy ? (names.get(verdictBy) ?? null) : null,
    verdictByMe: verdictBy === ctx.actor.userId,
  };
}

// У "неверно" причина обязательна, у "верно" её нет (HDA2, У11): по причинам решают, можно ли показывать ответы клиентам.
const markInput = z.discriminatedUnion('verdict', [
  z.strictObject({ freeAnswerId: z.uuid(), verdict: z.literal('correct') }),
  z.strictObject({ freeAnswerId: z.uuid(), verdict: z.literal('wrong'), reason: z.enum(AI_FLAG_REASONS) }),
]);

/** "Верно" или "Неверно" у свободного ответа: сотрудник, который ведёт обращения, запись в журнал аудита той же транзакцией. */
export async function markFreeAnswer(ctx: StaffContext, input: unknown): Promise<void> {
  requireAiWriter(ctx);
  const parsed = markInput.safeParse(input);
  if (!parsed.success) throw new HdaError('invalid_input');
  const userId = ctx.actor.userId;
  const reason = parsed.data.verdict === 'wrong' ? parsed.data.reason : null;
  await withActor(ctx.actor, async (tx) => {
    // Чужая оценка не перезаписывается: оценки решают переход в пилот (HDA2, Б7). Автор меняет свою.
    const [row] = await tx
      .update(aiFreeAnswers)
      .set({ verdict: parsed.data.verdict, verdictReason: reason, verdictBy: userId, verdictOn: new Date() })
      .where(
        and(
          eq(aiFreeAnswers.freeAnswerId, parsed.data.freeAnswerId),
          isNotNull(aiFreeAnswers.answerText),
          or(isNull(aiFreeAnswers.verdictBy), eq(aiFreeAnswers.verdictBy, userId)),
        ),
      )
      .returning({ ticketId: aiFreeAnswers.ticketId, orgId: aiFreeAnswers.orgId });
    if (!row) {
      const [exists] = await tx
        .select({ id: aiFreeAnswers.freeAnswerId })
        .from(aiFreeAnswers)
        .where(and(eq(aiFreeAnswers.freeAnswerId, parsed.data.freeAnswerId), isNotNull(aiFreeAnswers.answerText)))
        .limit(1);
      throw new HdaError(exists ? 'conflict' : 'not_found');
    }
    await writeAudit(tx, { action: 'ticket.free_answer_marked', objectType: 'ticket', objectId: row.ticketId, orgId: row.orgId, diff: { freeAnswerId: parsed.data.freeAnswerId, verdict: parsed.data.verdict, ...(reason ? { reason } : {}) } });
  });
}

/** Удаление свободных ответов старше 90 дней. Возвращает число удалённых строк. */
export async function cleanupFreeAnswers(system: SystemActor): Promise<number> {
  if (system.type !== 'system') throw new Error('hda: задача только для системы');
  // Пачками по 5000, число строк по rowCount (HDA2, М14; как cleanupAiRuns).
  let total = 0;
  for (let batch = 0; batch < 200; batch++) {
    const removed = await withActor(system, (tx) =>
      tx.execute(
        sql`delete from hda_free_answers where free_answer_id in (select free_answer_id from hda_free_answers where created_on < now() - make_interval(days => ${AI_FREE_ANSWER_TTL_DAYS}) limit 5000)`,
      ),
    );
    total += removed.rowCount ?? 0;
    if ((removed.rowCount ?? 0) < 5000) break;
  }
  return total;
}
