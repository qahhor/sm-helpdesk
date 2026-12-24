'use server';

import { ticketSearchNumber } from '@/lib/ticket-ref';
import { queueQuery, returnQueue } from './queue';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isHdpError, parseProblemRef } from '@/modules/hdp/api';
import {
  acceptProblemDraft,
  addProblemSignature,
  linkProposedTickets,
  rejectProblemDraft,
  createProblem,
  createProblemFromTicket,
  removeProblemSignature,
  requestProblemTranslation,
  saveProblem,
  saveProblemTranslation,
  setProblemShown,
  setProblemStatus,
} from '@/modules/hdp/api/problems';
import { confirmBroadcast, prepareBroadcast } from '@/modules/hdp/api/broadcasts';
import { saveAnnouncement } from '@/modules/hdp/api/announcements';
import { saveOutage } from '@/modules/hdp/api/outages';
import { linkTicketToProblem, unlinkTicket } from '@/modules/hdp/api/links';
import { listProblems } from '@/modules/hdp/api/problems';
import { requireStaffActor } from '@/modules/hdu/api';
import { createProblemFromSpike } from '@/modules/hda/api/agent-jobs';
import { isHdaError } from '@/modules/hda/api/agent-admin';
import { isHdwError } from '@/modules/hdw/api';
import { devTrackerMode, linkDevTaskToProblem, setDevTaskStatus, unlinkDevTaskFromProblem } from '@/modules/hdw/api/dev-tasks';
import { redirectAfterTicketAction } from '../tickets/[number]/action-location';
import { fromSupportInput } from '../../../datetime-input';
import { keptFailure, type KeptState } from './kept-state';

// Действия карточки известной проблемы (план M5c, задача 2). Права (agent_l2, care, admin), данные и проверку текста
// делает модуль hdp и ещё раз база; страница получает итог отметкой в адресе. Формы обычные: работают без скриптов.

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

// Восстанавливаем только параметры рабочего места. Адрес из формы не принимаем.
function deskContext(form: FormData, target = '') {
  const params = new URLSearchParams();
  const tab = target || text(form, 'currentTab');
  if (['tickets', 'updates', 'outage'].includes(tab)) params.set('tab', tab);
  const back = queueQuery(returnQueue(text(form, 'back')));
  if (back) params.set('back', back);
  const find = text(form, 'find').trim().slice(0, 200);
  if (tab === 'tickets' && find) params.set('find', find);
  return params.size ? '&' + params : '';
}

/**
 * Как run, но для форм с текстом (план HDP1, часть Б, У1): отказ возвращается форме состоянием, ввод остаётся в полях,
 * найденные куски текста показываются у формы. Успех ведёт переходом с отметкой, как раньше.
 */
async function keptRun(form: FormData, action: (number: number) => Promise<unknown>, done: string | (() => string), tab = ''): Promise<KeptState> {
  const locale = await getLocale();
  const number = parseProblemRef(text(form, 'number'));
  if (!number) redirect(`/${locale}/agent/problems`);
  try {
    await action(number);
  } catch (error) {
    if (!isHdpError(error)) throw error;
    return keptFailure(error, await getTranslations('agent.problems'));
  }
  redirect(`/${locale}/agent/problems/${number}?status=${typeof done === 'string' ? done : done()}${deskContext(form, tab)}`);
}

async function run(form: FormData, action: (number: number) => Promise<unknown>, done: string, tab = '', doneOf?: () => string): Promise<never> {
  const locale = await getLocale();
  const number = parseProblemRef(text(form, 'number'));
  if (!number) redirect(`/${locale}/agent/problems`);
  let status = done;
  let kinds = '';
  try {
    await action(number);
    if (doneOf) status = doneOf();
  } catch (error) {
    if (!isHdpError(error)) throw error;
    status = `error-${error.code}`;
    // В адрес идут только виды находок, а не найденный текст.
    if (error.findings.length > 0) kinds = `&kinds=${[...new Set(error.findings.map((f) => f.kind))].join(',')}`;
  }
  redirect(`/${locale}/agent/problems/${number}?status=${status}${kinds}${deskContext(form, tab)}`);
}

export async function createProblemAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  try {
    const { number } = text(form, 'source') === 'ticket'
      ? await createProblemFromTicket(staff, { ticketNumber: ticketSearchNumber(text(form, 'ticket'), true) })
      : await createProblem(staff, { internalTitle: text(form, 'internalTitle'), moduleId: text(form, 'moduleId') || null });
    redirect(`/${locale}/agent/problems/${number}?status=created${deskContext(form)}`);
  } catch (error) {
    if (!isHdpError(error)) throw error;
    return keptFailure(error, await getTranslations('agent.problems'));
  }
}

export async function setTicketLinkAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const ticketNumber = Number(text(form, 'ticketNumber'));
  const unlink = text(form, 'mode') === 'unlink';
  await run(form, (problemNumber) => {
    const input = { ticketNumber, problemNumber };
    return unlink ? unlinkTicket(staff, input) : linkTicketToProblem(staff, input);
  }, unlink ? 'ticket_unlinked' : 'ticket_linked', 'tickets');
}

/** "Создать известную проблему" из обращения (FR-KP-03): карточка новой проблемы или отказ на странице обращения. */
export async function createFromTicketAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const ticketNumber = Number(text(form, 'ticketNumber'));
  let target: string;
  try {
    const { number } = await createProblemFromTicket(staff, { ticketNumber });
    target = `/${locale}/agent/problems/${number}?status=created`;
  } catch (error) {
    if (!isHdpError(error)) throw error;
    target = `/${locale}/agent/tickets/SUP-${Number.isSafeInteger(ticketNumber) ? ticketNumber : 0}?error=problem_${error.code}`;
  }
  return redirectAfterTicketAction(target);
}

export async function saveProblemAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  const workaround = text(form, 'workaroundNumber').trim();
  return keptRun(
    form,
    (number) => saveProblem(staff, { number, internalTitle: text(form, 'internalTitle'), moduleId: text(form, 'moduleId') || null, workaroundNumber: workaround ? Number(workaround) : null }),
    'saved',
  );
}

export async function problemStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => setProblemStatus(staff, { number, status: text(form, 'status') }), 'status');
}

// Черновик AI-сотрудника или всплеска (веха M8b, решение 20): принять, привязать предложенные, отклонить.
export async function acceptDraftAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => acceptProblemDraft(staff, { number }), 'draft_accepted');
}

/**
 * "Привязать предложенные" (план HDP1, Б, К4): итог в адресе числами, привязано и пропущено по причинам. Номера
 * обращений в адрес не идут: пропущенные остаются видны в истории проблемы и на вкладке обращений.
 */
export async function linkProposedAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  let summary = '';
  await run(
    form,
    async (number) => {
      const { items } = await linkProposedTickets(staff, { number });
      const skipped = new Map<string, number>();
      for (const item of items) if (item.outcome !== 'linked') skipped.set(item.outcome, (skipped.get(item.outcome) ?? 0) + 1);
      const linked = items.length - [...skipped.values()].reduce((sum, n) => sum + n, 0);
      summary = `&linked=${linked}${skipped.size > 0 ? `&skip=${[...skipped].map(([code, n]) => `${code}.${n}`).join(',')}` : ''}`;
    },
    'proposals_linked',
    'tickets',
    () => `proposals_linked${summary}`,
  );
}

export async function rejectDraftAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => rejectProblemDraft(staff, { number, reason: text(form, 'reason').slice(0, 500) }), 'draft_rejected');
}

export async function problemShownAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const shown = text(form, 'shown') === 'true';
  await run(form, (number) => setProblemShown(staff, { number, shown }), shown ? 'shown' : 'hidden');
}

export async function problemTranslationAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  return keptRun(
    form,
    (number) =>
      saveProblemTranslation(staff, {
        number,
        locale: text(form, 'locale'),
        publicTitle: text(form, 'publicTitle'),
        publicBody: text(form, 'publicBody'),
        acceptMachine: text(form, 'accept') === 'true',
      }),
    'translation',
  );
}

export async function requestTranslationAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => requestProblemTranslation(staff, { number, locale: text(form, 'locale') }), 'translating');
}

export async function addSignatureAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => addProblemSignature(staff, { number, signature: text(form, 'signature').trim().toLowerCase() }), 'signature_added');
}

export async function removeSignatureAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await run(form, (number) => removeProblemSignature(staff, { number, signature: text(form, 'signature') }), 'signature_removed');
}

/** Обращение по номеру из формы и адрес его страницы. */
function ticketTarget(locale: string, form: FormData): { ticketNumber: number; base: string } {
  const ticketNumber = Number(text(form, 'ticketNumber'));
  return { ticketNumber, base: `/${locale}/agent/tickets/SUP-${Number.isSafeInteger(ticketNumber) ? ticketNumber : 0}` };
}

/**
 * Привязать обращение к проблеме из блока обращения (FR-KP-04): номер KP-n или часть внутреннего названия; по
 * названию привязывается только единственная найденная активная проблема.
 */
export async function linkTicketAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const { ticketNumber, base } = ticketTarget(locale, form);
  const query = text(form, 'problem').trim();
  let target = `${base}?done=problem_linked`;
  try {
    let problemNumber = parseProblemRef(query);
    if (!problemNumber && query.length >= 3) {
      const found = await listProblems(staff, { status: 'active', q: query.slice(0, 200) });
      problemNumber = found.length === 1 ? found[0]!.number : null;
    }
    if (!problemNumber) target = `${base}?error=problem_not_found`;
    else await linkTicketToProblem(staff, { ticketNumber, problemNumber });
  } catch (error) {
    if (!isHdpError(error)) throw error;
    target = `${base}?error=problem_${error.code}`;
  }
  return redirectAfterTicketAction(target);
}

export async function unlinkTicketAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const { ticketNumber, base } = ticketTarget(locale, form);
  let target = `${base}?done=problem_unlinked`;
  try {
    await unlinkTicket(staff, { ticketNumber });
  } catch (error) {
    if (!isHdpError(error)) throw error;
    target = `${base}?error=problem_${error.code}`;
  }
  return redirectAfterTicketAction(target);
}

// --- Рассылка и закрытие (задача 5, решения 17-20) ---

/** "Написать обновление всем" и "Закрыть проблему": черновик рассылки и переход на экран подтверждения. */
export async function prepareBroadcastAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = parseProblemRef(text(form, 'number'));
  if (!number) redirect(`/${locale}/agent/problems`);
  const kind = text(form, 'kind') === 'closing' ? 'closing' : 'update';
  let target: string;
  try {
    const { broadcastId } = await prepareBroadcast(staff, { number, kind, body: text(form, 'body'), locale: text(form, 'locale') || locale });
    target = `/${locale}/agent/problems/${number}/broadcast/${broadcastId}`;
  } catch (error) {
    if (!isHdpError(error)) throw error;
    return keptFailure(error, await getTranslations('agent.problems'));
  }
  redirect(target);
}

/** Подтверждение рассылки: тексты на языках получателей из формы, флажок "текстом оригинала". */
export async function confirmBroadcastAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const number = parseProblemRef(text(form, 'number'));
  const broadcastId = text(form, 'broadcastId');
  if (!number) redirect(`/${locale}/agent/problems`);
  const translations = Object.fromEntries(['ru', 'uz', 'en'].flatMap((lang) => (form.has(`text-${lang}`) ? [[lang, text(form, `text-${lang}`)]] : [])));
  try {
    await confirmBroadcast(staff, { broadcastId, translations, fallbackToOriginal: text(form, 'fallback') === 'on' });
  } catch (error) {
    if (!isHdpError(error)) throw error;
    return keptFailure(error, await getTranslations('agent.problems'));
  }
  redirect(`/${locale}/agent/problems/${number}?status=broadcast_sent&tab=updates`);
}

// --- Задача разработки у проблемы (план M5c, задача 8, решение 25) ---

/** Как run, но для отказов модуля задач разработки: код в адрес с приставкой dev-error-. */
async function runDev(form: FormData, action: (number: number) => Promise<unknown>, done: string): Promise<never> {
  const locale = await getLocale();
  const number = parseProblemRef(text(form, 'number'));
  if (!number) redirect(`/${locale}/agent/problems`);
  let status = done;
  try {
    await action(number);
  } catch (error) {
    if (!isHdwError(error)) throw error;
    status = `dev-error-${error.code}`;
  }
  redirect(`/${locale}/agent/problems/${number}?status=${status}`);
}

export async function problemDevTaskLinkAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await runDev(
    form,
    async (number) => {
      const externalId = text(form, 'externalId');
      await linkDevTaskToProblem(staff, devTrackerMode() === 'manual' ? { problemNumber: number, externalId, url: text(form, 'url'), title: text(form, 'title') } : { problemNumber: number, ...(externalId ? { externalId } : {}) });
    },
    'dev_linked',
  );
}

export async function problemDevTaskUnlinkAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await runDev(form, (number) => unlinkDevTaskFromProblem(staff, { problemNumber: number }), 'dev_unlinked');
}

/** Статус задачи в ручном режиме с карточки проблемы. Пустая версия: версия не меняется. */
export async function problemDevTaskStatusAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  await runDev(form, () => setDevTaskStatus(staff, { devTaskId: text(form, 'devTaskId'), status: text(form, 'status'), ...(text(form, 'version') ? { version: text(form, 'version') } : {}) }), 'dev_status');
}

/** "Создать известную проблему" по всплеску сигнатуры (веха M8b, задача 8, решение 25). */
export async function createFromSpikeAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  let target: string;
  try {
    const { number } = await createProblemFromSpike(staff, { spikeId: text(form, 'spikeId'), internalTitle: text(form, 'internalTitle') });
    target = `/${locale}/agent/problems/${number}?status=created`;
  } catch (error) {
    if (isHdpError(error)) target = `/${locale}/agent/problems?status=error-${error.code}`;
    else if (isHdaError(error)) target = `/${locale}/agent/problems?status=error-${error.code === 'not_found' ? 'not_found' : error.code === 'invalid_input' ? 'invalid_input' : 'forbidden'}`;
    else throw error;
  }
  redirect(target);
}

/** Поле datetime-local без пояса: время поддержки (Ташкент, UTC+5), как на странице объявлений. Пусто: null. */
const tashkent = fromSupportInput;

/** Вид и поля сбоя (план SQ1, решение 0423). Итог восстановления: объявления закончены или ещё показываются. */
export async function saveOutageAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  let done = 'outage_saved';
  return keptRun(
    form,
    async (number) => {
      const result = await saveOutage(staff, {
        number,
        kind: text(form, 'kind'),
        severity: text(form, 'severity') || null,
        serverIds: form.getAll('serverIds').map(String),
        startedOn: tashkent(text(form, 'startedOn')),
        detectedOn: tashkent(text(form, 'detectedOn')),
        restoredOn: tashkent(text(form, 'restoredOn')),
        postmortem: text(form, 'postmortem'),
        clearFields: text(form, 'clearFields') === 'on',
      });
      if (result.endedAnnouncements > 0) done = 'outage_ended';
      else if (text(form, 'restoredOn') && result.activeAnnouncements > 0) done = 'outage_active';
    },
    () => done,
    'outage',
  );
}

/** Объявление о сбое со страницы сбоя: обычное объявление вида "сбой" со ссылкой на проблему (care и admin). */
export async function announceOutageAction(_: KeptState, form: FormData): Promise<KeptState> {
  const staff = await requireStaffActor();
  const serverId = text(form, 'serverId');
  return keptRun(
    form,
    (number) =>
      saveAnnouncement(staff, {
        kind: 'outage',
        audience: serverId ? 'server' : 'all',
        serverId: serverId || null,
        moduleId: null,
        startsOn: tashkent(text(form, 'startsOn')),
        endsOn: tashkent(text(form, 'endsOn')),
        locale: text(form, 'locale'),
        title: text(form, 'title'),
        body: text(form, 'body'),
        problemNumber: number,
      }),
    'outage_announced',
    'outage',
  );
}
