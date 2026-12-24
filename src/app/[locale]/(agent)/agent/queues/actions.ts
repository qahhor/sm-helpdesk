'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { bulkAction, deleteFilter, isHdtError, parseNumber, QUEUE_HIDEABLE_COLUMNS, renameFilter, SAVED_QUERY_KEYS, saveFilter, saveQueueView } from '@/modules/hdt/api';
import { isHdpError, parseProblemRef } from '@/modules/hdp/api';
import { bulkLinkProblem } from '@/modules/hdp/api/links';
import { requireStaffActor } from '@/modules/hdu/api';

// Сохранённые списки рабочего места (FR-AG-14, UX-A-09): сохранить текущую очередь, сортировку, поиск, тег и отбор
// с организацией под названием (план UX8, решение 4), переименовать и удалить свой. Значения проверяет схема модуля.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

function back(locale: string, form: FormData, extra: string): string {
  const params = new URLSearchParams();
  for (const key of SAVED_QUERY_KEYS) if (text(form, key)) params.set(key, text(form, key));
  return `/${locale}/agent/queues?${params.toString()}${params.size > 0 && extra ? '&' : ''}${extra}`;
}

export async function saveFilterAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  try {
    const audience = text(form, 'audience');
    await saveFilter(staff, {
      name: text(form, 'name'),
      // Тег и отбор очереди с организацией сохраняются вместе со списком (решение 0303; план UX8, решение 4).
      query: { ...Object.fromEntries(SAVED_QUERY_KEYS.map((key) => [key, text(form, key) || undefined])), queue: text(form, 'queue') || 'new' },
      isShared: form.get('isShared') === 'on' || !!audience,
      shareRole: audience && audience !== 'all' ? audience : undefined,
    });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(back(locale, form, 'error=filter_invalid'));
  }
  redirect(back(locale, form, 'done=filter_saved'));
}

/**
 * Скрытые столбцы своей очереди (MR12, решение 0509). Вид таблицы не статус и не права: журнал аудита не пишется.
 * Флажок отмечен: столбец виден; не отмеченные скрываются.
 */
export async function saveQueueViewAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const shown = form.getAll('show').map(String);
  try {
    await saveQueueView(staff, { hidden: QUEUE_HIDEABLE_COLUMNS.filter((column) => !shown.includes(column)) });
  } catch (error) {
    if (!isHdtError(error)) throw error;
  }
  redirect(back(locale, form, ''));
}

/** Переименовать свой список (план UX8, решение 4). Название не статус и не права: журнал аудита не пишется. */
export async function renameFilterAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  try {
    await renameFilter(staff, { filterId: text(form, 'filterId'), name: text(form, 'name') });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(back(locale, form, error.code === 'not_found' ? 'error=filter_missing' : 'error=filter_invalid'));
  }
  redirect(back(locale, form, 'done=filter_renamed'));
}

export async function deleteFilterAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  try {
    await deleteFilter(staff, text(form, 'filterId'));
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(back(locale, form, 'error=filter_missing'));
  }
  redirect(back(locale, form, 'done=filter_deleted'));
}

// --- Массовые действия (FR-AG-20, UX-A-10; план M3, задача 11) ---

export type BulkState = { status: 'idle' } | { status: 'done'; done: number[]; refused: { number: number; code: string }[] } | { status: 'error'; code: string };

/** Действие над выбранными обращениями: каждое своей транзакцией, итог по каждому. */
export async function bulkQueueAction(_prev: BulkState, form: FormData): Promise<BulkState> {
  const staff = await requireStaffActor();
  const numbers = form.getAll('numbers').map(Number);
  const kind = text(form, 'action');
  // Привязать к известной проблеме (FR-AG-20, решение 10 плана M5c): модуль проблем, та же функция, что одиночная привязка.
  if (kind === 'link_problem') {
    try {
      const result = await bulkLinkProblem(staff, { numbers, problemNumber: parseProblemRef(text(form, 'problem')) ?? 0 });
      // Отказы модуля проблем с приставкой problem_, как и общий отказ ниже: иначе панель показывала бы сам код
      // (план HDT1, К7).
      return { status: 'done', done: result.done, refused: result.refused.map((item) => ({ number: item.number, code: `problem_${item.code}` })) };
    } catch (error) {
      if (!isHdpError(error)) throw error;
      return { status: 'error', code: `problem_${error.code}` };
    }
  }
  // Пустое поле не снимает исполнителя. Для этого есть отдельное действие с подтверждением.
  const assigneeId = text(form, 'assigneeId');
  if (kind === 'assign' && !assigneeId) return { status: 'error', code: 'invalid_input' };
  const input =
    kind === 'assign' || kind === 'unassign'
      ? { action: 'assign', numbers, assigneeId: kind === 'unassign' ? null : assigneeId }
      : kind === 'duplicate'
        ? { action: 'duplicate', numbers, intoNumber: parseNumber(text(form, 'into')) ?? 'invalid' }
        : kind === 'queue_l2'
          ? { action: 'queue', numbers, to: 'l2', reason: text(form, 'reason'), checked: text(form, 'checked'), needed: text(form, 'needed') }
          : { action: 'queue', numbers, to: 'l1', explanation: text(form, 'explanation') };
  try {
    const result = await bulkAction(staff, input);
    return { status: 'done', ...result };
  } catch (error) {
    if (!isHdtError(error)) throw error;
    return { status: 'error', code: error.code };
  }
}
