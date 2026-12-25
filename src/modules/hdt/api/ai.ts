import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { enqueue, wakeAutomation } from '@/modules/hdc/api';
import { assistantSolution } from '@/modules/hdk/api/assistant';
import { isListedType } from '@/modules/hdk/pref';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { replyRole } from '@/modules/hdu/api/recipients';
import { assistantEligible, triageEligible } from '@/modules/hda/api/eligibility';
import { activateAiTx, type FirstLineTicket, firstLineTicketTx, handoffTx, postAiMessageTx, postAiNoticeTx, silentAssistantTx, type ThenHandoff } from '../core/ai';
import type { AiNoticeMail } from '../core/notify';
import { HdtError } from '../error';
import { AI_HANDOFF_REASONS, type AiHandoffReason, type AiPayload } from '../pref';
import { ticketEvents, ticketMessages, tickets } from '../schema';
import { withActorForTicket } from '../core/notice-identity';
import { tryAssignLiveChat } from './availability';
import { requireSystem } from '../guard';

// Модуль hdt, слой api: помощник первой линии в обращении (план M5b, задача 3). Узкий файл для фонового процесса и
// модуля hda: включение при создании, ответ и вопрос помощника, передача сотруднику. Только актор system: решения
// принимает код модуля hda, клиент и сотрудник эти функции не вызывают.

export { AI_HANDOFF_REASONS, AI_REPLY_LIMIT, AI_SILENCE_SEC, type AiHandoffReason, type AiPayload, type AiState } from '../pref';

const SYSTEM: SystemActor = { type: 'system', job: 'ai.start' };

/**
 * Включение помощника после фиксации создания обращения (решение 4). Источник решает вызывающий: портал, виджет и
 * письмо опознанного пользователя с DMARC; обращение от сотрудника и неопознанное письмо помощника не получают.
 * Включён: задание первой линии и сторожевая проверка через 60 секунд (решение 5). Сбой включения обращение не
 * отменяет: оно остаётся у сотрудников, как без помощника.
 */
export async function startAssistant(input: { ticketId: string; orgId: string }): Promise<boolean> {
  const system: SystemActor = { ...SYSTEM, orgId: input.orgId };
  try {
    if (!(await assistantEligible(system, { orgId: input.orgId }))) {
      await startTriage(input);
      return false;
    }
    if (!(await withActor(system, (tx) => activateAiTx(tx, input.ticketId)))) return false;
  } catch (error) {
    console.error(`Помощник не включён в обращении ${input.ticketId}: ${error instanceof Error ? error.message : 'ошибка'}`);
    return false;
  }
  await enqueue('ai.first_line', { ticketId: input.ticketId });
  await enqueue('ai.watchdog', { ticketId: input.ticketId }, { startAfterSeconds: 60 });
  return true;
}

/**
 * Разбор без ответа (план M5b, задача 7, решение 6): помощник не отвечает (выключен администратором или обращение создал
 * сотрудник), а AI-обработка организации и предложения разбора включены. Сбой постановки обращение не задерживает.
 */
export async function startTriage(input: { ticketId: string; orgId: string }): Promise<boolean> {
  try {
    if (!(await triageEligible({ ...SYSTEM, orgId: input.orgId }, { orgId: input.orgId }))) return false;
    await enqueue('ai.triage', { ticketId: input.ticketId });
    return true;
  } catch (error) {
    console.error(`Разбор не поставлен для обращения ${input.ticketId}: ${error instanceof Error ? error.message : 'ошибка'}`);
    return false;
  }
}

const uuid = z.uuid();
const answerPayload = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('answer'), introId: z.string().regex(/^[a-z_]{1,40}$/), articleId: z.uuid(), articleNumber: z.number().int().positive(), locale: z.enum(['ru', 'uz', 'en']), runId: z.uuid().optional() }),
  z.strictObject({
    kind: z.literal('clarify'),
    introId: z.string().regex(/^[a-z_]{1,40}$/),
    options: z.array(z.strictObject({ articleId: z.uuid(), articleNumber: z.number().int().positive() })).length(2),
    locale: z.enum(['ru', 'uz', 'en']),
    runId: z.uuid().optional(),
  }),
]);

function answerText(solutionTitle: string, lines: string[]) {
  return { solutionTitle: solutionTitle.slice(0, 200), lines: lines.slice(0, 30).map((line) => line.slice(0, 500)) };
}

const clarifyTitle = (title: string) => title.replace(/\s+/gu, ' ').trim().slice(0, 200);

/** Письмо и диалог берут текст из очереди. Проверяем его по исходному сообщению и нынешней копии от имени автора. */
export async function canDeliverAiAnswer(
  actor: SystemActor,
  input: { ticketId?: string | null; messageId?: string | null; userId?: string; payload: Record<string, unknown> },
): Promise<boolean> {
  requireSystem(actor);
  const { ticketId, messageId, userId, payload } = input;
  if (!ticketId || !messageId) return false;
  const [source] = await withActor(actor, (tx) =>
    tx.select({ answer: ticketMessages.aiPayload, authorId: tickets.authorId, orgId: tickets.orgId })
      .from(ticketMessages)
      .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
      .where(and(eq(ticketMessages.messageId, messageId), eq(tickets.ticketId, ticketId), eq(ticketMessages.authorType, 'ai'), eq(ticketMessages.isInternal, false)))
      .limit(1),
  );
  if (!source || (userId !== undefined && source.authorId !== userId)) return false;
  const parsed = answerPayload.safeParse(source.answer);
  if (!parsed.success) return false;
  const orgRole = await replyRole(source.authorId, source.orgId);
  if (!orgRole) return false;
  const author = { type: 'client', userId: source.authorId, orgId: source.orgId, orgRole } as const;
  const { locale } = parsed.data;
  if (parsed.data.kind === 'clarify') {
    const titles = payload.clarify;
    if (userId !== undefined || !Array.isArray(titles) || titles.length !== 2) return false;
    for (const [i, option] of parsed.data.options.entries()) {
      const current = await assistantSolution(author, { number: option.articleNumber, locale });
      if (!current?.invariantsOk || current.articleId !== option.articleId || clarifyTitle(current.title) !== titles[i]) return false;
    }
    return true;
  }
  const { articleId, articleNumber } = parsed.data;
  const current = await assistantSolution(author, { number: articleNumber, locale });
  if (!current?.invariantsOk || current.articleId !== articleId) return false;
  const linked = isListedType(current.type);
  if (userId !== undefined) {
    if (payload.solutionUrl !== (linked ? `/help/a/${articleNumber}` : undefined)) return false;
  } else if (payload.clarify || payload.linked !== linked || payload.articleNumber !== articleNumber) return false;
  const expected = answerText(current.title, current.fullText.split('\n'));
  const lines = payload.lines;
  return expected.solutionTitle === payload.solutionTitle && Array.isArray(lines) && lines.length === expected.lines.length && expected.lines.every((line, i) => line === lines[i]);
}

/** Ответ решением или вопрос помощника (решения 9, 15). Возвращает идентификатор сообщения. */
export async function postAiMessage(
  actor: SystemActor,
  input: {
    ticketId: string;
    payload: Extract<AiPayload, { kind: 'answer' | 'clarify' }>;
    now?: Date;
    expectReplyCount?: number;
    expectLastClientMessageId?: string | null;
    /** linked: false у статьи, которая не открывается страницей (фрагмент для AI, веха K4): письмо без ссылки на неё. */
    mail?: { solutionTitle: string; lines: string[]; linked?: boolean };
    /** Заголовки вариантов уточняющего вопроса для диалога канала (веха C4, CH-44). */
    clarifyTitles?: string[];
    /** Передача сразу после ответа в той же транзакции (точный ответ при P1; долг M5b M4). */
    thenHandoff?: ThenHandoff;
  },
): Promise<string> {
  requireSystem(actor);
  const ticketId = uuid.parse(input.ticketId);
  const payload = answerPayload.parse(input.payload) as Extract<AiPayload, { kind: 'answer' | 'clarify' }>;
  const thenHandoff = input.thenHandoff ? thenHandoffInput.parse({ ...input.thenHandoff, questionIds: [...input.thenHandoff.questionIds] }) : undefined;
  const messageId = await withActorForTicket(actor, { ticketId }, (tx) =>
    postAiMessageTx(tx, {
      ticketId,
      payload,
      now: input.now ?? new Date(),
      ...(input.expectReplyCount !== undefined ? { expectReplyCount: input.expectReplyCount } : {}),
      ...(input.expectLastClientMessageId !== undefined ? { expectLastClientMessageId: input.expectLastClientMessageId === null ? null : uuid.parse(input.expectLastClientMessageId) } : {}),
      ...(input.mail
        ? { mail: { ...answerText(input.mail.solutionTitle, input.mail.lines), ...(input.mail.linked === false ? { linked: false } : {}) } }
        : {}),
      ...(input.payload.kind === 'clarify' && input.clarifyTitles?.length === 2 ? { clarifyTitles: input.clarifyTitles.map(clarifyTitle) } : {}),
      ...(thenHandoff ? { thenHandoff } : {}),
    }),
  );
  // Передача в живом чате: сразу сотруднику на линии (C3, CH-38). Не живое обращение назначение не меняет.
  if (thenHandoff) await tryAssignLiveChat(actor, ticketId, input.now ?? new Date());
  // Письмо и сообщение в Telegram об ответе Теза уже в очереди.
  await wakeOutbox();
  await wakeAutomation();
  return messageId;
}

const thenHandoffInput = z.strictObject({
  reason: z.enum(AI_HANDOFF_REASONS),
  questionIds: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(3),
  locale: z.enum(['ru', 'uz', 'en']),
});

const noticePayload = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('known_problem'), problemNumber: z.number().int().positive(), locale: z.enum(['ru', 'uz', 'en']) }),
  z.strictObject({ kind: z.literal('outage'), announcementId: z.uuid(), locale: z.enum(['ru', 'uz', 'en']) }),
]);
const noticeMail = z.strictObject({
  notice: z.enum(['known_problem', 'outage']),
  noticeTitle: z.string().max(300),
  noticeBody: z.string().max(10_000),
  problemRef: z.string().regex(/^KP-\d{1,12}$/).optional(),
  problemStatus: z.string().regex(/^[a-z_]{1,20}$/).optional(),
  workaroundUrl: z.string().regex(/^\/help\/a\/[\w-]{1,300}$/).optional(),
});

/**
 * Ответ известной проблемой или сообщение о сбое и передача одной транзакцией (план M5c, решения 22, 23). Возвращает
 * идентификатор сообщения; помощник не активен, уже ответил или клиент написал новое: transition_refused.
 */
export async function postAiNotice(
  actor: SystemActor,
  input: {
    ticketId: string;
    payload: Extract<AiPayload, { kind: 'known_problem' | 'outage' }>;
    handoff: ThenHandoff;
    now?: Date;
    expectReplyCount?: number;
    expectLastClientMessageId?: string | null;
    mail?: AiNoticeMail;
  },
): Promise<string> {
  requireSystem(actor);
  const ticketId = uuid.parse(input.ticketId);
  const payload = noticePayload.parse(input.payload) as Extract<AiPayload, { kind: 'known_problem' | 'outage' }>;
  const handoff = thenHandoffInput.parse({ ...input.handoff, questionIds: [...input.handoff.questionIds] });
  const mail = input.mail ? noticeMail.parse(input.mail) : undefined;
  const messageId = await withActorForTicket(actor, { ticketId }, (tx) =>
    postAiNoticeTx(tx, {
      ticketId,
      payload,
      handoff,
      now: input.now ?? new Date(),
      ...(input.expectReplyCount !== undefined ? { expectReplyCount: input.expectReplyCount } : {}),
      ...(input.expectLastClientMessageId !== undefined ? { expectLastClientMessageId: input.expectLastClientMessageId === null ? null : uuid.parse(input.expectLastClientMessageId) } : {}),
      ...(mail ? { mail: stripUndefined(mail) } : {}),
    }),
  );
  await tryAssignLiveChat(actor, ticketId, input.now ?? new Date());
  await wakeOutbox();
  await wakeAutomation();
  return messageId;
}

const stripUndefined = <T extends Record<string, unknown>>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

const handoffInput = z.strictObject({
  ticketId: z.uuid(),
  reason: z.enum(AI_HANDOFF_REASONS),
  questionIds: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(3),
  now: z.date().optional(),
  locale: z.enum(['ru', 'uz', 'en']).optional(),
});

/**
 * Передача сотруднику (решение 14). Повтор и передача уже переданного ничего не меняют: false. Язык сообщения о
 * передаче: язык обращения, если вызывающий не назвал другой (язык, определённый кодом, решение 16).
 */
export async function aiHandoff(actor: SystemActor, input: { ticketId: string; reason: AiHandoffReason; questionIds: readonly string[]; now?: Date; locale?: string }): Promise<boolean> {
  requireSystem(actor);
  const data = handoffInput.parse({ ...input, questionIds: [...input.questionIds] });
  const done = await withActorForTicket(actor, { ticketId: data.ticketId }, async (tx) => {
    const [row] = await tx.select({ locale: tickets.locale }).from(tickets).where(eq(tickets.ticketId, data.ticketId)).limit(1);
    if (!row) throw new HdtError('not_found');
    return handoffTx(tx, { ticketId: data.ticketId, reason: data.reason, questionIds: data.questionIds, now: data.now ?? new Date(), locale: data.locale ?? row.locale });
  });
  // Событие ai_handoff записано: правила разбираются сразу; письмо подтверждения в очереди. Живой чат сразу
  // назначается сотруднику на линии (C3, CH-38); сбой назначения передачу не отменяет, ждущий чат подберёт chat.tick.
  if (done) {
    await tryAssignLiveChat(actor, data.ticketId, data.now ?? new Date());
    await wakeAutomation();
    await wakeOutbox();
  }
  return done;
}

export type { FirstLineTicket } from '../core/ai';

/** Обращение для задачи первой линии (решения 7, 22): поля перечня 14.3 и состояние помощника. */
export async function firstLineTicket(actor: SystemActor, ticketId: string): Promise<FirstLineTicket | null> {
  requireSystem(actor);
  const id = uuid.parse(ticketId);
  return withActor(actor, (tx) => firstLineTicketTx(tx, id));
}

/** Обращения, где помощник молчит дольше 60 секунд (сторожевая проверка, решение 5). */
export async function silentAssistantTickets(actor: SystemActor, now: Date, limit = 100, ticketId?: string): Promise<string[]> {
  requireSystem(actor);
  return withActor(actor, (tx) => silentAssistantTx(tx, now, limit, ticketId));
}

/** Клиент ответил в обращении с включённым помощником: помощник отвечает снова (FR-AI-09), сторож проверит через 60 секунд. */
export async function assistantOnClientReply({ ticketId, orgId }: { ticketId: string; orgId: string }): Promise<void> {
  try {
    const active = await withActor({ ...SYSTEM, orgId }, async (tx) => (await tx.select({ aiState: tickets.aiState }).from(tickets).where(eq(tickets.ticketId, ticketId)).limit(1))[0]?.aiState === 'active');
    if (!active) return;
  } catch (error) {
    console.error(`Помощник не поставлен после ответа клиента ${ticketId}: ${error instanceof Error ? error.message : 'ошибка'}`);
    return;
  }
  await enqueue('ai.first_line', { ticketId });
  await enqueue('ai.watchdog', { ticketId }, { startAfterSeconds: 60 });
}
export type { AiNoticeMail } from '../core/notify';
export type { ThenHandoff } from '../core/ai';

/**
 * Клиент сказал, что ответ помощника не помог (кнопка "Не помогло" или открыл решённое помощником заново): в истории
 * обращения передача с причиной not_helped. Первая линия не повторяет выбор такого ответа на тот же текст (HDA2, Б3).
 */
export async function aiNotHelped(actor: SystemActor, ticketId: string): Promise<boolean> {
  requireSystem(actor);
  const id = uuid.safeParse(ticketId);
  if (!id.success) return false;
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({ id: ticketEvents.eventId })
      .from(ticketEvents)
      .where(and(eq(ticketEvents.ticketId, id.data), eq(ticketEvents.kind, 'ai_handoff'), sql`${ticketEvents.payload} ->> 'reason' = 'not_helped'`))
      .limit(1),
  );
  return row !== undefined;
}
