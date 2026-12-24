import 'server-only';
import * as z from 'zod';
import { type Locale, LOCALES } from '@/i18n/locales';
import type { RichNode } from '@/lib/rich-text';
import { problemResponse } from '@/modules/hdc/api';
import { unreadCount } from '@/modules/hdn/api/notifications';
import { listActiveModules } from '@/modules/hdr/api';
import { type EmbedContext, withEmbedRequest } from '@/modules/hdu/api/embed';
import { confirmResolution, createWidgetTicket, getTicket, listTickets, markClientTicketNoticesRead, rateTicket, replyToTicket, type TicketView } from '../api';
import { CSAT_REASONS } from '../pref';
import { isHdtError } from '../error';
import { AI_FEEDBACK_CHOICES, aiFeedback } from './ai-feedback';
import { embedAiView, type EmbedAiView } from './embed-ai';
import { replyPeek } from './reply-peek';
import { logFailure } from '../guard';

// Обращения в виджете (план M6, задачи 5 и 6; FR-WG-06; решения 12, 13 и 14). Обработчики /api/embed/form,
// /api/embed/tickets и /api/embed/tickets/{номер}. Токен виджета в заголовке Authorization (withEmbedRequest),
// актор клиента из проверенного токена, дальше те же операции модуля и те же политики RLS, что у страниц портала.
// Своей логики сроков, прав и ответов у виджета нет. Ответы несут только клиентскую проекцию: внутренних заметок,
// имён сотрудников, сигнатур и тегов в них нет (раздел "На что смотреть", пункт 8).

const STATUS_BY_CODE: Partial<Record<string, number>> = {
  invalid_input: 400,
  not_found: 404,
  forbidden: 403,
  rate_limited: 429,
  too_many_files: 400,
  file_unavailable: 409,
  transition_refused: 409,
  merged: 409,
};

/** Ошибка модуля как ответ application/problem+json с кодом. Прочие ошибки идут дальше. */
function hdtProblem(error: unknown): Response {
  if (!isHdtError(error)) throw error;
  const headers: Record<string, string> = error.retryAfterSec ? { 'Retry-After': String(error.retryAfterSec) } : {};
  return problemResponse(STATUS_BY_CODE[error.code] ?? 400, error.code, headers);
}

const localeOf = (request: Request) => z.enum(LOCALES).catch('ru').parse(new URL(request.url).searchParams.get('locale'));

/** GET /api/embed/form: действующие модули для поля "Модуль" (UX-C-09) с кодом для подсказки модуля. */
export function handleEmbedForm(request: Request): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => {
    const modules = await listActiveModules(ctx.actor, localeOf(request));
    return Response.json({ modules: modules.map((m) => ({ id: m.moduleId, code: m.code, name: m.name })) });
  });
}

/** Исход подсказки "обращение создано": пишет модуль знаний, поэтому его передаёт обработчик маршрута. */
export type AfterWidgetTicket = (ctx: EmbedContext, input: { sessionId: unknown; ticketId: string }) => Promise<void>;

/**
 * Срок ответа для виджета (UX6, К9 и К12; решение 0319): тот же расчёт, что в кабинете (getTicket, nextReplyOf),
 * клиент тот же, поле ему уже показывается в кабинете. Момент строкой ISO, показ в поясе устройства.
 */
export type EmbedNextReply = { kind: 'first_response' | 'resolution'; at: string; late: boolean } | null;
const nextReplyOf = (view: TicketView): EmbedNextReply => (view.nextReply ? { kind: view.nextReply.kind, at: view.nextReply.at.toISOString(), late: view.nextReply.late } : null);

/** Разбор Markdown деревом (UX6, К9): даёт обработчик маршрута, модуль обращений от интерфейса не зависит. */
export type RichTextOf = (text: string) => RichNode[];

/**
 * GET /api/embed/tickets: мои обращения в этой организации (решение 13), курсор на следующую страницу.
 * POST /api/embed/tickets: новое обращение общей операцией с источником по платформе токена (решение 12).
 */
export function handleEmbedTickets(request: Request, opts: { afterCreate?: AfterWidgetTicket } = {}): Promise<Response> {
  return withEmbedRequest(request, async (ctx, body) => {
    try {
      if (request.method === 'GET') {
        const params = new URL(request.url).searchParams;
        const page = await listTickets(ctx, { scope: 'mine', cursor: params.get('cursor') ?? undefined, q: params.get('q') || undefined });
        if (page.searchLimited) return Response.json({ code: 'rate_limited' }, { status: 429 });
        if (page.searchTooShort) return Response.json({ code: 'too_short' }, { status: 400 });
        return Response.json({
          items: page.items.map((row) => ({ number: row.number, title: row.title, status: row.status, modifiedOn: row.modifiedOn.toISOString() })),
          nextCursor: page.nextCursor,
          ...(page.searchBasic ? { searchBasic: true } : {}),
        });
      }
      const created = await createWidgetTicket(ctx, body, { platform: ctx.platform });
      const sessionId = (body as { suggestSession?: unknown } | null)?.suggestSession;
      // Сбой записи исхода подсказки обращение не отменяет.
      if (opts.afterCreate && sessionId) await opts.afterCreate(ctx, { sessionId, ticketId: created.ticketId }).catch(logFailure('widget.suggest_outcome_failed', undefined));
      // Подтверждение со сроком первого ответа (UX6, К12; образец 8.13 "Ответим сегодня до 12:05"). Сбой чтения
      // срока обращение не отменяет: виджет покажет подтверждение без срока.
      const view = await getTicket(ctx, String(created.number)).catch(logFailure('widget.next_reply_failed', null));
      return Response.json({ number: created.number, nextReply: view ? nextReplyOf(view) : null }, { status: 201 });
    } catch (error) {
      return hdtProblem(error);
    }
  });
}

/** Обращение в виджете: переписка, ответ, вложения и подтверждение решения (решение 13). Только поля клиента. */
export type EmbedTicketView = {
  number: number;
  title: string;
  description: string;
  /** Описание деревом разбора Markdown (UX6, К9); без разборщика null, виджет показывает текст как есть. */
  descriptionRich: RichNode[] | null;
  status: TicketView['status'];
  createdOn: string;
  turn: TicketView['turn'];
  isMine: boolean;
  merged: boolean;
  attachments: EmbedAttachment[];
  messages: EmbedMessage[];
  /** rate: оценка закрытого обращения автором (FR-TK-11; план SQ1, шаг SQ1-2, решение 0422). */
  can: { reply: boolean; confirm: boolean; rate: boolean };
  /** Срок ответа поддержки, как в кабинете (UX6, К9). */
  nextReply: EmbedNextReply;
  /** Часовой пояс сроков (календарь SLA): виджет показывает в нём срок ответа сотрудника. */
  timeZone: string;
  /** Тез готовит первый ответ (решение 23): виджет показывает "Тез ищет решение", как портал (HDA2, У4). */
  aiThinking: boolean;
};
/**
 * Сообщение в виджете. Автор ai только у сообщения помощника (волна 7, T1): виджет рисует его видом Теза по данным
 * ai, а не по тексту. actionable: кнопки действуют; canResolve: "Помогло" доступно автору и администратору клиента.
 */
export type EmbedMessage = {
  messageId: string;
  authorType: 'client' | 'support' | 'ai';
  authorName: string | null;
  isMine: boolean;
  isAuto: boolean;
  body: string;
  /** Текст деревом разбора Markdown (UX6, К9); у сообщения помощника и без разборщика null. */
  rich: RichNode[] | null;
  createdOn: string;
  attachments: EmbedAttachment[];
  ai?: EmbedAiView & { actionable: boolean; canResolve: boolean };
};
type EmbedAttachment = { attachmentId: string; fileName: string; size: number; scanStatus: string; isImage: boolean; isPdf: boolean };

const attachmentOf = (a: TicketView['attachments'][number]): EmbedAttachment => ({ attachmentId: a.attachmentId, fileName: a.fileName, size: a.size, scanStatus: a.scanStatus, isImage: a.isImage, isPdf: a.isPdf });

/**
 * Клиентская проекция страницы обращения для виджета. Ответ сотрудника подписан поддержкой, без имени (FR-LINE-07).
 * Ответ AI-помощника несёт автора ai и данные ответа (волна 7, T1; FR-AI-08): клиент видит, что ответил AI.
 */
async function embedTicketView(ctx: Pick<EmbedContext, 'actor'>, view: TicketView, locale: Locale, richText?: RichTextOf): Promise<EmbedTicketView> {
  const lastAiId = view.messages.filter((m) => m.authorType === 'ai').at(-1)?.messageId ?? null;
  const canResolve = view.isMine || ctx.actor.orgRole === 'client_admin';
  const messages: EmbedMessage[] = [];
  for (const m of view.messages) {
    const base = {
      messageId: m.messageId,
      authorName: m.authorType === 'client' ? m.authorName : null,
      isMine: m.isMine,
      isAuto: m.isAuto,
      createdOn: m.createdOn.toISOString(),
      attachments: m.attachments.map(attachmentOf),
    };
    if (m.authorType === 'ai' && m.aiPayload) {
      const ai = await embedAiView(ctx, { payload: m.aiPayload, ticketNumber: view.number, createdOn: m.createdOn, locale });
      const actionable = m.messageId === lastAiId && view.aiState === 'active' && view.status === 'waiting_customer' && (ai.kind === 'answer' || ai.kind === 'clarify');
      // Текст сообщения помощника в проекцию не уходит: вид собирается из данных ai.
      messages.push({ ...base, authorType: 'ai', body: '', rich: null, ai: { ...ai, actionable, canResolve } });
    } else messages.push({ ...base, authorType: m.authorType === 'client' ? 'client' : 'support', body: m.body, rich: richText ? richText(m.body) : null });
  }
  return {
    number: view.number,
    title: view.title,
    description: view.description,
    descriptionRich: richText ? richText(view.description) : null,
    status: view.status,
    createdOn: view.createdOn.toISOString(),
    turn: view.turn,
    isMine: view.isMine,
    merged: view.merged,
    attachments: view.attachments.map(attachmentOf),
    messages,
    can: { reply: view.can.reply, confirm: view.can.confirm, rate: view.can.rate },
    nextReply: nextReplyOf(view),
    timeZone: view.timeZone,
    aiThinking: view.aiThinking,
  };
}

const actionInput = z.discriminatedUnion('action', [
  // clientKey: ключ сообщения с устройства (C7, поток Д), повтор после сбоя второго сообщения не пишет.
  z.strictObject({ action: z.literal('reply'), body: z.string(), attachmentIds: z.array(z.string()).max(100).default([]), clientKey: z.uuid().optional() }),
  z.strictObject({ action: z.literal('confirm') }),
  // Кнопки под ответом AI-помощника (волна 7, T1; FR-AI-08): та же операция модуля, что у портала и письма.
  z.strictObject({ action: z.literal('ai_feedback'), messageId: z.uuid(), choice: z.enum(AI_FEEDBACK_CHOICES), articleId: z.uuid().optional() }),
  // Оценка закрытого обращения (решение 0422): та же операция модуля, что у кабинета; причина при 1-3 обязательна.
  z.strictObject({ action: z.literal('rate'), score: z.number().int().min(1).max(5), reason: z.enum(CSAT_REASONS).optional() }),
]);

/**
 * GET /api/embed/tickets/{номер}: чужое, невидимое и несуществующее неразличимы: 404 (строка 15.2 ТЗ).
 * POST: ответ с файлами, подтверждение решения или кнопка под ответом AI-помощника общими операциями модуля.
 */
export function handleEmbedTicket(request: Request, numberRaw: string, opts: { richText?: RichTextOf } = {}): Promise<Response> {
  return withEmbedRequest(request, async (ctx, body) => {
    try {
      const locale = localeOf(request);
      if (request.method === 'GET') {
        const view = await getTicket(ctx, numberRaw);
        if (!view) return problemResponse(404, 'not_found');
        // Открытое в виджете обращение прочитано: значок приложения уменьшается (план MOB1), превью ответа у кнопки
        // виджета Smartup Web гаснет (план GAP1, CR-2; решение 0521, раньше в Smartup Web отметки не было).
        await markClientTicketNoticesRead(ctx, view.number);
        return Response.json(await embedTicketView(ctx, view, locale, opts.richText));
      }
      const parsed = actionInput.safeParse(body);
      if (!parsed.success) return problemResponse(400, 'invalid_input');
      const number = numberRaw.replace(/^SUP-/i, '');
      if (parsed.data.action === 'reply') {
        const { body: text, attachmentIds, clientKey } = parsed.data;
        await replyToTicket(ctx, { number, body: text, attachmentIds, ...(clientKey ? { clientKey } : {}) });
      }
      else if (parsed.data.action === 'rate') await rateTicket(ctx, { number, score: parsed.data.score, reason: parsed.data.reason ?? null });
      else if (parsed.data.action === 'ai_feedback') {
        const { messageId, choice, articleId } = parsed.data;
        await aiFeedback(ctx, { number, messageId, choice, ...(articleId ? { articleId } : {}) });
      } else await confirmResolution(ctx, number);
      const view = await getTicket(ctx, numberRaw);
      if (!view) return problemResponse(404, 'not_found');
      return Response.json(await embedTicketView(ctx, view, locale, opts.richText));
    } catch (error) {
      return hdtProblem(error);
    }
  });
}

/**
 * GET /api/embed/replies: превью нового ответа у свёрнутой кнопки виджета (план GAP1, CR-2; решение 0521). Число
 * обращений с непрочитанным ответом, номер и первая строка последнего ответа. Пользователь только из токена.
 */
export function handleEmbedReplies(request: Request): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => Response.json(await replyPeek(ctx.actor)));
}

/**
 * GET /api/embed/unread: число непрочитанных уведомлений портала у пользователя токена виджета (план MOB1, задача 2).
 * Страница мобильного приложения передаёт его приложению Smartup для значка. Пользователь только из токена.
 */
export function handleEmbedUnread(request: Request): Promise<Response> {
  return withEmbedRequest(request, async (ctx) => Response.json({ unread: await unreadCount(ctx.actor) }));
}
