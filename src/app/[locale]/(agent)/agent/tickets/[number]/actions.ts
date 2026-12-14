'use server';

import { randomBytes } from 'node:crypto';
import { getLocale, getTranslations } from 'next-intl/server';
import { env } from '@/env';
import { LOCALES, type Locale } from '@/i18n/locales';
import { isHdkError } from '@/modules/hdk/api/errors';
import { createSolutionFromTicket } from '@/modules/hdk/api/from-ticket';
import { loadSlaConfig } from '@/modules/hdr/api';
import {
  addTicketTag,
  assignTicket,
  inviteSender,
  type ChangeSummary,
  isHdtError,
  mergeTicket,
  nextInQueue,
  parseNumber,
  postStaffMessage,
  removeTicketTag,
  replyDraftSource,
  replyDraftText,
  returnToL1,
  transferSales,
  saveDraft,
  setPriority,
  setStatus,
  closeOnRequest,
  setTicketModule,
  setTicketType,
  type SnoozePreset,
  snoozeTarget,
  snoozeTicket,
  STAFF_RESOLUTION_TYPES,
  takeTicket,
  ticketQueueLocation,
  transferToL2,
  zonedToDate,
} from '@/modules/hdt/api';
import { requestMessageTranslation } from '@/modules/hda/api/message-ai';
import { requestTicketSummary } from '@/modules/hda/api/summary';
import { markFreeAnswer } from '@/modules/hda/api/free-answer';
import { replyTranslationResult, requestReplyTranslation } from '@/modules/hda/api/reply-translate';
import { flagAiAnswer, isHdaError } from '@/modules/hda/api/review';
import { acceptTriage } from '@/modules/hdt/api/triage';
import { requireStaffActor, type StaffContext } from '@/modules/hdu/api';
import { devTrackerMode, isHdwError, runMacro, sendToDevelopment, setDevTaskStatus, unlinkFromDevelopment } from '@/modules/hdw/api';
import { actionTexts } from '../../settings/rules/run-text';
import { redirectAfterTicketAction, type TicketActionNotice, ticketActionNotice, ticketRequestPath } from './action-location';

// Действия сотрудника на странице обращения (план M3, задача 7). Права, переходы и данные проверяет модуль hdt,
// итог показывается кодом в адресе страницы.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/**
 * after: что сделать после удачного действия; вернёт адрес, куда перейти вместо страницы обращения.
 * Форма с полем early=1 (кнопка в браузере, TicketActionForm; план IMP2, решение 4) получает итог ответом действия:
 * ответ не несёт перерисованную страницу и приходит сразу после записи, итог виден до перечитывания страницы, cookie
 * итога пишет и страницу перечитывает браузер. Без early (форма до загрузки скриптов) итог уходит в cookie, страница
 * перечитывается в том же ответе, как раньше (решение 0321).
 */
async function run(
  form: FormData,
  action: (staff: StaffContext, number: number) => Promise<void>,
  done: string,
  after?: (staff: StaffContext, number: number) => Promise<string>,
): Promise<TicketActionNotice | null> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  const page = `/${await getLocale()}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  const early = text(form, 'early') === '1';
  const finish = async (target: string, holder?: string): Promise<TicketActionNotice | null> => {
    if (!early) {
      await redirectAfterTicketAction(target);
      return null;
    }
    const notice = await ticketActionNotice(target);
    return holder ? { ...notice, holder } : notice;
  };
  try {
    await action(staff, number);
  } catch (error) {
    // Отказ передачи в разработку (модуль hdw): тот же показ кодом в адресе страницы.
    if (isHdwError(error)) return finish(`${page}?error=${error.code}`);
    if (!isHdtError(error)) throw error;
    // Обращение изменили другие, пока страница была открыта (FR-AG-12): в адресе только числа сводки, страница
    // после перехода уже свежая, действие можно повторить.
    if (error.code === 'changed' && error.changed)
      return finish(`${page}?error=changed&ch=${error.changed.newMessages}.${error.changed.statusChanged ? 1 : 0}.${error.changed.assigneeChanged ? 1 : 0}`);
    // Кто взял обращение: имя только в ответе кнопке (до перечитывания), в адрес и cookie оно не попадает; страница
    // после перечитывания покажет его сама из текущего исполнителя.
    return finish(`${page}?error=${error.code}`, error.code === 'already_taken' ? error.holderName : undefined);
  }
  return finish(after ? await after(staff, number) : `${page}?done=${done}`);
}

/** Подписи трёх блоков формы решения на каждом языке (UX-W-01): решение получает язык обращения. */
async function templateLabels(): Promise<Record<Locale, { what: string; why: string; do: string }>> {
  const entries = await Promise.all(
    LOCALES.map(async (locale) => {
      const t = await getTranslations({ locale, namespace: 'agent.solutions.template' });
      return [locale, { what: t('what'), why: t('why'), do: t('do') }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<Locale, { what: string; why: string; do: string }>;
}

const newBlockId = () => randomBytes(12).toString('base64url');

/**
 * Решение из обращения (план M5, задача 7; UX-W-09, S5): статья с источником, черновик от модели готовит фоновый
 * процесс. Итог: страница решения; отказ модуля решений: страница обращения с кодом.
 */
async function solutionFromTicket(staff: StaffContext, number: number): Promise<string> {
  const locale = await getLocale();
  try {
    const labels = await templateLabels();
    const result = await createSolutionFromTicket(staff, { number }, (lang) => labels[lang], newBlockId);
    return `/${locale}/agent/solutions/${result.number}${result.created ? '?done=from_ticket' : ''}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return `/${locale}/agent/tickets/SUP-${number}?error=solution_${error.code}`;
  }
}

/** Кнопка "Создать решение" на странице решённого или закрытого обращения. */
export async function createSolutionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  return redirectAfterTicketAction(await solutionFromTicket(staff, Number.isInteger(number) ? number : 0));
}

/** "Взять себе". Итог ответом действия для кнопки в браузере (план IMP2, решение 4), иначе cookie и перечитывание. */
export async function takeAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(form, (staff, number) => takeTicket(staff, number), 'taken');
}

export async function assignAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => assignTicket(staff, { number, assigneeId: text(form, 'assigneeId') || null, seenVersion: text(form, 'seen') || undefined }), 'assigned');
}

/** Закрыть по просьбе клиента (решение 0317): разрешённые переходы до "Закрыто" с итогом "Вопрос снят клиентом". */
export async function closeOnRequestAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => closeOnRequest(staff, { number, seenVersion: text(form, 'seen') || undefined }), 'closed_on_request');
}

/** Смена статуса. Итог ответом действия для кнопки в браузере (план IMP2, решение 4), иначе cookie и перечитывание. */
export async function statusAction(form: FormData): Promise<TicketActionNotice | null> {
  return run(
    form,
    (staff, number) =>
      setStatus(staff, {
        number,
        to: text(form, 'to'),
        resolution: text(form, 'resolution') || undefined,
        version: text(form, 'version') || undefined,
        seenVersion: text(form, 'seen') || undefined,
      }),
    'status',
    // "Опубликовать как решение" в окне закрытия (S5): после решения или закрытия сразу черновик решения.
    form.get('publishSolution') === 'on' && ['resolved', 'closed'].includes(text(form, 'to')) ? solutionFromTicket : undefined,
  );
}

export async function priorityAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setPriority(staff, { number, priority: text(form, 'priority'), reason: text(form, 'reason'), seenVersion: text(form, 'seen') || undefined }), 'priority');
}

/** Тег по названию: нет такого в справочнике, создаётся (FR-AUTO-13). */
export async function addTagAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => addTicketTag(staff, { number, name: text(form, 'name') }), 'tagged');
}

export async function removeTagAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => removeTicketTag(staff, { number, tagId: text(form, 'tagId') }), 'untagged');
}

export async function typeAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setTicketType(staff, { number, type: text(form, 'type'), seenVersion: text(form, 'seen') || undefined }), 'type');
}

/** "Принять" у предложения разбора или "Принять всё" (план M5b, задача 7; FR-TRI-02). Поле меняет только это нажатие. */
export async function acceptTriageAction(form: FormData): Promise<void> {
  const field = text(form, 'field');
  await run(form, async (staff, number) => void (await acceptTriage(staff, { number, fields: field === 'all' ? 'all' : [field] })), 'triaged');
}

/** "Сводка" переписки для сотрудника (веха CMP1-1, часть Б; решение 0350): на языке интерфейса сотрудника. */
export async function summarizeAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await requestTicketSummary(staff, { ticketId: text(form, 'ticketId'), locale });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${error.code === 'forbidden' || error.code === 'ai_disabled' ? 'forbidden' : 'invalid_input'}`);
  }
  return redirectAfterTicketAction(`${page}?done=summarizing`);
}

/** "Верно" или "Неверно" у свободного ответа Теза в режиме "тень" (решение 0450, HG1-3). */
export async function markFreeAnswerAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await markFreeAnswer(staff, { freeAnswerId: text(form, 'freeAnswerId'), verdict: text(form, 'verdict') });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${error.code === 'forbidden' ? 'forbidden' : 'invalid_input'}`);
  }
  return redirectAfterTicketAction(`${page}?done=freeMarked`);
}

/** "Перевести" у сообщения клиента (план M5b, задача 9; FR-AG-11): перевод на язык интерфейса сотрудника. */
export async function translateMessageAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = Number(text(form, 'number'));
  const page = `/${locale}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await requestMessageTranslation(staff, { messageId: text(form, 'messageId'), locale });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${error.code === 'forbidden' ? 'forbidden' : 'invalid_input'}`);
  }
  return redirectAfterTicketAction(`${page}?done=translating`);
}

/** "Отметить ответ как неверный" у сообщения помощника (план M5b, задача 8; FR-AI-16): причина из списка и комментарий. */
export async function flagAiAnswerAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const number = Number(text(form, 'number'));
  const page = `/${await getLocale()}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  try {
    await flagAiAnswer(staff, { messageId: text(form, 'messageId'), reason: text(form, 'reason'), comment: text(form, 'comment') });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return redirectAfterTicketAction(`${page}?error=${error.code === 'forbidden' ? 'forbidden' : 'invalid_input'}`);
  }
  return redirectAfterTicketAction(`${page}?done=flagged`);
}

export async function moduleAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => setTicketModule(staff, { number, moduleId: text(form, 'moduleId') || null, seenVersion: text(form, 'seen') || undefined }), 'module');
}

/** Отложить: быстрые варианты считаются в часовом поясе поддержки, своя дата вводится в нём же (UX-A-11). */
export async function snoozeAction(form: FormData): Promise<void> {
  await run(
    form,
    async (staff, number) => {
      const preset = text(form, 'preset');
      const seenVersion = text(form, 'seen') || undefined;
      if (preset === 'clear') return snoozeTicket(staff, { number, until: null, seenVersion });
      const { timeZone } = (await loadSlaConfig(staff.actor)).calendar;
      let until: Date | null = null;
      try {
        until = ['hour', 'tomorrow', 'monday'].includes(preset) ? snoozeTarget(preset as SnoozePreset, new Date(), timeZone) : zonedToDate(text(form, 'until'), timeZone);
      } catch {
        until = null;
      }
      await snoozeTicket(staff, { number, until: until ? until.toISOString() : 'invalid', seenVersion });
    },
    'snoozed',
  );
}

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
  // "Отправить и к следующему" (FR-AG-17): следующее берётся до отправки, пока текущее ещё стоит на своём месте в очереди.
  const wantNext = text(form, 'next') === '1';
  const context = { queue: text(form, 'queue') || 'mine', sort: text(form, 'sort') || 'sla' };
  const from = wantNext ? ticketQueueLocation(await ticketRequestPath()) : null;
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
    if (wantNext) next = await nextInQueue(staff, { ...(from ?? context), afterNumber: number });
    result = await postStaffMessage(staff, {
      number,
      body: translation ? translatedBody : String(form.get('body') ?? ''),
      ...(translation ? { translation } : {}),
      internal,
      attachmentIds: form.getAll('attachmentIds').map(String),
      waitForClient: !internal && !resolve && form.get('waitForClient') === 'on',
      seenVersion: text(form, 'acceptVersion') || text(form, 'seenVersion'),
      // Канал ответа (веха C0, CH-11): пусто значит "только портал". Проверяют схема и транзакция ответа.
      channelThreadId: internal ? null : text(form, 'channelThreadId') || null,
    });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { status: 'error', code: error.code };
  }
  if (!result.ok) return { status: 'changed', changed: result.changed, version: result.version };
  const locale = await getLocale();
  const back = new URLSearchParams(context).toString();
  if (wantNext) {
    // Режим разбора очереди (CR-9, решение 0529) остаётся включённым на следующем обращении.
    const triage = new URLSearchParams((await ticketRequestPath()).split('?')[1] ?? '').get('triage') === '1' ? '&triage=1' : '';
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
export async function saveDraftAction(input: { number: number; body: string; internal: boolean }): Promise<{ ok: boolean }> {
  const staff = await requireStaffActor();
  try {
    await saveDraft(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { ok: false };
  }
}

// Отметка "просмотрено" и присутствие идут обычными запросами к /api/agent/seen и /api/agent/presence, а не
// действиями сервера: Next выполняет действия одного клиента по одному (план IMP2, решение 3).

// --- Передача между линиями (план M3, задача 9) ---

export async function transferAction(form: FormData): Promise<void> {
  await run(
    form,
    (staff, number) =>
      transferToL2(staff, {
        number,
        reason: text(form, 'reason'),
        checked: String(form.get('checked') ?? ''),
        needed: String(form.get('needed') ?? ''),
        checklist: form.getAll('checklist').map(String),
      }),
    'transferred',
  );
}

export async function returnAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => returnToL1(staff, { number, explanation: String(form.get('explanation') ?? '') }), 'returned');
}

/** Передать в продажи или вернуть поддержке с пояснением (EXT1-5, решение 0348). */
export async function salesTransferAction(form: FormData): Promise<void> {
  const to = text(form, 'to');
  await run(form, (staff, number) => transferSales(staff, { number, to, explanation: String(form.get('explanation') ?? '') }), to === 'sales' ? 'toSales' : 'fromSales');
}

// --- Объединение дублей (план M3, задача 11) ---

/** Номер основного из "SUP-1042" или "1042". Непонятный номер сервис отклонит как invalid_input. */
export async function mergeAction(form: FormData): Promise<void> {
  await run(form, async (staff, number) => void (await mergeTicket(staff, { number, intoNumber: parseNumber(text(form, 'into')) ?? 'invalid' })), 'merged');
}

/** "Пригласить отправителя" (решения 13 и 15 вехи M4): приглашение гостю на адрес из письма в организацию обращения. */
export async function inviteSenderAction(form: FormData): Promise<void> {
  await run(
    form,
    async (staff, number) => {
      await inviteSender(staff, number);
    },
    'invited',
  );
}

// --- Передача в разработку (FR-DEV-02, 05, 06; план M8, задача 7) ---

/**
 * Передать обращение в разработку. Ручной режим: номер, ссылка и название задачи из формы. Режим API: задачу создаёт
 * портал, из формы берётся только номер существующей задачи, если сотрудник его указал. Роль и данные проверяет модуль.
 */
export async function sendToDevAction(form: FormData): Promise<void> {
  await run(
    form,
    async (staff, number) => {
      const externalId = text(form, 'externalId');
      await sendToDevelopment(
        staff,
        devTrackerMode() === 'manual' ? { ticketNumber: number, externalId, url: text(form, 'url'), title: text(form, 'title') } : { ticketNumber: number, ...(externalId ? { externalId } : {}) },
      );
    },
    'dev_sent',
  );
}

export async function unlinkDevAction(form: FormData): Promise<void> {
  await run(form, (staff, number) => unlinkFromDevelopment(staff, { ticketNumber: number }), 'dev_unlinked');
}

/** Статус задачи в ручном режиме. Пустая версия: версия не меняется. */
export async function devTaskStatusAction(form: FormData): Promise<void> {
  await run(form, (staff) => setDevTaskStatus(staff, { devTaskId: text(form, 'devTaskId'), status: text(form, 'status'), ...(text(form, 'version') ? { version: text(form, 'version') } : {}) }), 'dev_status');
}

// --- Макросы (FR-AG-15, UX-A-16; план M8, задача 6) ---

/** Итог запуска макроса словами на языке страницы: что сделано, в чём отказано, вставлен ли шаблон. */
export type MacroRunState = { error?: string; title?: string; done?: string; refused?: string[]; template?: string };

const MACRO_ERRORS = new Set(['forbidden', 'not_found', 'invalid_input']);

/**
 * Запустить макрос на обращении. Права и переходы проверяет модуль: макрос выполняется от имени сотрудника.
 * Текст шаблона не отправляется: модуль дописывает его в черновик ответа сотрудника, поле ответа покажет его после
 * перечитывания страницы, сотрудник проверит и отправит сам (решение 7 плана M8). Если сотрудник пишет внутреннюю
 * заметку, шаблон не вставляется: черновик остаётся заметкой, причина видна среди невыполненных действий.
 */
export async function runMacroAction(number: number, macroId: string, seenVersion: string): Promise<MacroRunState> {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent.ticket.macros');
  let changed: ChangeSummary | null = null;
  try {
    const run = await runMacro(staff, { ticketNumber: number, macroId, seenVersion });
    const describe = await actionTexts({ macro: true });
    const done = describe(run.actions.filter((item) => item.ok), 'runs.notDone');
    const refused = describe(run.actions.filter((item) => !item.ok), 'runs.notDone');
    return {
      title: t(run.actions.some((item) => item.ok) ? 'result' : 'resultNone', { name: run.macroName }),
      ...(done.length > 0 ? { done: t('done', { actions: done.join('; ') }) } : {}),
      ...(refused.length > 0 ? { refused } : {}),
      ...(run.template ? { template: t(run.template.fallback ? 'templateFallback' : 'template') } : {}),
    };
  } catch (error) {
    if (isHdwError(error)) return { error: t(`errors.${MACRO_ERRORS.has(error.code) ? error.code : 'other'}`) };
    if (!isHdtError(error)) throw error;
    // Страница устарела: макрос ничего не сделал. Переход на свежую страницу со сводкой, как у остальных действий.
    if (error.code !== 'changed' || !error.changed) return { error: t('errors.other') };
    changed = error.changed;
  }
  const page = `/${await getLocale()}/agent/tickets/SUP-${Number.isInteger(number) ? number : 0}`;
  await redirectAfterTicketAction(`${page}?error=changed&ch=${changed.newMessages}.${changed.statusChanged ? 1 : 0}.${changed.assigneeChanged ? 1 : 0}`);
  return {};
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
