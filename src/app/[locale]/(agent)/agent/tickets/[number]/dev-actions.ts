'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { type ChangeSummary, isHdtError } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { devTrackerMode, isHdwError, runMacro, sendToDevelopment, setDevTaskStatus, unlinkFromDevelopment } from '@/modules/hdw/api';
import { actionTexts } from '../../settings/rules/run-text';
import { redirectAfterTicketAction } from './action-location';
import { run, text } from './action-run';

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
