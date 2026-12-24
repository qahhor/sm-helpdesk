'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { env } from '@/env';
import type { MentionPick } from '@/lib/mentions';
import { LOCALES, type Locale } from '@/i18n/locales';
import { replyTranslationResult, requestReplyTranslation } from '@/modules/hda/api/reply-translate';
import { isHdaError } from '@/modules/hda/api/review';
import { type ChangeSummary, isHdtError, nextInQueue, postStaffMessage, replyDraftSource, replyDraftText, saveDraft, setStatus, STAFF_RESOLUTION_TYPES, ticketQueueLocation } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { chatsBoard } from '@/modules/hdt/api/chats-board';
import { canGoLive } from '@/modules/hdt/api/availability';
import { chatHref, nextChat, readChatSource } from '../../chats/inbox';
import { boardRows } from '../../chats/load';
import { redirectAfterTicketAction, ticketRequestPath } from './action-location';
import { text } from './action-run';

// Действия поля ответа сотрудника на странице обращения (план M3, задача 8): ответ и заметка, черновик, ответ из
// решения и перевод ответа. Остальные действия страницы по темам (план HDT1, К10): status-actions.ts (шапка),
// property-actions.ts (свойства и теги), ai-actions.ts (Тез), routing-actions.ts (линии и дубли), dev-actions.ts
// (разработка и макросы); общие части в action-run.ts.

// --- Поле ответа, черновик, присутствие (план M3, задача 8) ---

export type ComposerState =
  | { status: 'idle' }
  | { status: 'changed'; changed: ChangeSummary; version: string }
  | { status: 'error'; code: string };

/**
 * Ответ клиенту или заметка. Ушло: страница открывается заново с отметкой. Обращение изменили другие: форма
 * показывает, что изменилось, и версию, с которой агент может отправить, уже зная об изменениях (UX-A-06).
 */
export async function staffMessageAction(_prev: ComposerState, form: FormData): Promise<ComposerState> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  const internal = text(form, 'internal') === '1';
  let mentionPicks: unknown[];
  try {
    mentionPicks = form.getAll('mentionPicks').map((value) => JSON.parse(String(value)));
  } catch {
    return { status: 'error', code: 'mention_changed' };
  }
  // "Отправить и к следующему" (FR-AG-17): следующее берётся до отправки, пока текущее ещё стоит на своём месте в очереди.
  const wantNext = text(form, 'next') === '1';
  const context = { queue: text(form, 'queue') || 'mine', sort: text(form, 'sort') || 'sla' };
  const source = wantNext ? await ticketRequestPath() : '';
  const chats = canGoLive(staff.actor.staffRole) ? readChatSource(source) : null;
  const from = ticketQueueLocation(source);
  // "Отправить и решить" (холст, поле ответа; решение 0389 п.32): ответ, затем переход в "Решено" с итогом из окна.
  // Итог проверяется до отправки, чтобы ответ не ушёл без решения из-за пустого поля; переход проверяет модуль
  // обращений теми же правилами, что и кнопка "Решено" (права, переходы, итог, версия).
  const resolve = !internal && !wantNext && text(form, 'resolve') === '1' ? { resolution: text(form, 'resolution'), version: text(form, 'resolutionVersion') } : null;
  if (resolve && (!(STAFF_RESOLUTION_TYPES as readonly string[]).includes(resolve.resolution) || (resolve.resolution === 'fixed_in_version' && resolve.version === ''))) {
    return { status: 'error', code: 'resolution_required' };
  }
  // Перевод ответа на язык клиента (CMP1-1, часть В; решение 0350): клиенту уходит перевод, поле body остаётся
  // оригиналом сотрудника. Без отметки "Проверил" ответ не уходит. Пометку о переводе ставит код на языке обращения.
  const translatedBody = internal ? '' : String(form.get('translatedBody') ?? '').trim();
  const translationLocale = text(form, 'translationLocale');
  let translation: { original: string; locale: string; mark: string; reviewed: boolean } | null = null;
  if (translatedBody !== '') {
    if (form.get('translationReviewed') !== 'on') return { status: 'error', code: 'translation_unreviewed' };
    if (!(LOCALES as readonly string[]).includes(translationLocale)) return { status: 'error', code: 'invalid_input' };
    const mark = (await getTranslations({ locale: translationLocale as Locale, namespace: 'agent.ticket.replyTranslation' }))('mark');
    translation = { original: String(form.get('body') ?? ''), locale: translationLocale, mark, reviewed: true };
  }
  let result: Awaited<ReturnType<typeof postStaffMessage>>;
  let next: number | null = null;
  try {
    if (chats) {
      const visitor = (await getTranslations('agent.chats'))('visitor');
      const rows = boardRows(await chatsBoard(staff,chats.q,visitor),visitor);
      next = nextChat(rows, chats, number) ?? null;
    } else if (wantNext) next = await nextInQueue(staff, { ...(from ?? context), afterNumber: number });
    result = await postStaffMessage(staff, {
      number,
      body: translation ? translatedBody : String(form.get('body') ?? ''),
      ...(translation ? { translation } : {}),
      internal,
      mentionPicks,
      attachmentIds: form.getAll('attachmentIds').map(String),
      waitForClient: !internal && !resolve && form.get('waitForClient') === 'on',
      seenVersion: text(form, 'acceptVersion') || text(form, 'seenVersion'),
      // Канал ответа (веха C0, CH-11): пусто значит "только портал". Проверяют схема и транзакция ответа.
      channelThreadId: internal ? null : text(form, 'channelThreadId') || null,
    });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    if (error.fields?.includes('mentionPicks')) return { status: 'error', code: 'mention_changed' };
    return { status: 'error', code: error.code };
  }
  if (!result.ok) return { status: 'changed', changed: result.changed, version: result.version };
  const locale = await getLocale();
  const back = new URLSearchParams(context).toString();
  if (wantNext) {
    if (chats) {
      await redirectAfterTicketAction(`/${locale}${chatHref(chats, next ?? undefined)}`);
      return { status: 'idle' };
    }
    // Режим разбора очереди (CR-9, решение 0529) остаётся включённым на следующем обращении.
    const triage = new URLSearchParams(source.split('?')[1] ?? '').get('triage') === '1' ? '&triage=1' : '';
    await redirectAfterTicketAction(next ? `/${locale}/agent/tickets/SUP-${next}?${back}${triage}` : `/${locale}/agent/queues?${back}&done=queue_done`);
    return { status: 'idle' };
  }
  if (resolve) {
    // Ответ уже ушёл: отказ перехода (обращение успели закрыть, нет права) показывается итогом страницы.
    let code: string | null = null;
    try {
      await setStatus(staff, { number, to: 'resolved', resolution: resolve.resolution, version: resolve.version || undefined });
    } catch (error) {
      if (!isHdtError(error)) throw error;
      code = error.code;
    }
    await redirectAfterTicketAction(`/${locale}/agent/tickets/SUP-${number}?${code ? `done=sent&error=${code}` : 'done=sent_resolved'}&${back}`);
    return { status: 'idle' };
  }
  // Та же страница: итог в cookie, страница перечитывается, поле ответа новой версии обращения пустое (UX8, П4).
  await redirectAfterTicketAction(`/${locale}/agent/tickets/SUP-${number}?done=${internal ? 'noted' : 'sent'}&${back}`);
  return { status: 'idle' };
}

/** Черновик из поля ответа: через секунду после ввода и при уходе со страницы (UX-A-07). */
export async function saveDraftAction(input: { number: number; body: string; internal: boolean; mentionPicks?: MentionPick[] }): Promise<{ ok: boolean }> {
  const staff = await requireStaffActor();
  try {
    await saveDraft(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { ok: false };
  }
}

/**
 * "Ответ из решения" (веха CMP1-1, часть А; решение 0350, п. 1): черновик ответа клиенту из опубликованного решения
 * без модели. Шаблоны берутся на языке обращения, шаги дословно из копии решения, которую клиент откроет. Текст ничего
 * не отправляет: страница вставляет его в поле ответа, сотрудник проверяет и отправляет сам.
 */
export async function replyDraftAction(number: number, article: number): Promise<{ text: string } | { error: string }> {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent.ticket.related');
  try {
    const source = await replyDraftSource(staff, { number, article });
    const d = await getTranslations({ locale: source.ticketLocale, namespace: 'agent.ticket.replyDraft' });
    const text = replyDraftText({
      texts: { intro: d('intro'), open: d('open'), closing: d('closing'), otherLanguage: d('otherLanguage') },
      title: source.title,
      lines: source.lines,
      // Адрес без slug: страница статьи перенаправит на верный (help/a/[ref], код 307).
      url: `${env.HUB_URL}/${source.ticketLocale}/help/a/${source.number}`,
      otherLanguage: source.otherLanguage,
    });
    return { text };
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { error: t('fromSolutionError') };
  }
}

/**
 * "Перевести на язык клиента" в поле ответа (веха CMP1-1, часть В; решение 0350): перевод текста сотрудника с языка
 * его интерфейса на язык обращения. Ничего не отправляет: перевод возвращается в поле, сотрудник правит и проверяет.
 */
export async function translateReplyAction(number: number, body: string): Promise<{ translationId: string } | { error: string }> {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent.ticket.replyTranslation');
  try {
    return await requestReplyTranslation(staff, { number, text: body, from: await getLocale() });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return { error: t('unavailable') };
  }
}

/** Итог перевода ответа (решение 0361): поле спрашивает, пока фоновый процесс не ответит. */
export async function replyTranslationResultAction(translationId: string): Promise<{ pending: true } | { text: string; locale: string } | { error: string }> {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent.ticket.replyTranslation');
  try {
    const result = await replyTranslationResult(staff, { translationId });
    if (result.status === 'pending') return { pending: true };
    if (result.status === 'ok') return { text: result.text, locale: result.locale };
    return { error: t(result.status === 'limited' ? 'limited' : 'unavailable') };
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return { error: t('unavailable') };
  }
}
