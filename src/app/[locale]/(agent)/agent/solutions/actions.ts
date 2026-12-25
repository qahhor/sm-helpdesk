'use server';

import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { restoreSolutionVersion, saveSolutionDraft, saveSolutionMeta, type SaveResult, type SolutionPlacement } from '@/modules/hdk/api/editor';
import { isHdkError } from '@/modules/hdk/api/errors';
import { archiveSolution, markSolutionTextRead, publishSolution, type PublishOutcome } from '@/modules/hdk/api/publish';
import { completeSolutionFile, presignSolutionFile, type PresignedFile, solutionFileStatus } from '@/modules/hdk/api/files';
import type { FileScanStatus } from '@/modules/hdk/pref';
import { confirmAndPublishTranslation, requestMachineTranslation, startManualTranslation } from '@/modules/hdk/api/translations';
import { bindSolutionSignature, unbindSolutionSignature } from '@/modules/hdk/api/signatures';
import { saveTag, setArticleTags } from '@/modules/hdk/api/tags';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия раздела "Решения" (план M5, задача 3). Права, данные и версию строки проверяет модуль hdk; страница
// получает итог кодом. Ошибки модуля не бросаются наружу: автосохранение показывает их строкой состояния.

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; code: string; retryAfterSec?: number };

async function attempt<T extends object>(run: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, ...(await run()) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return {
      ok: false,
      code: error.code,
      ...(error.retryAfterSec ? { retryAfterSec: error.retryAfterSec } : {}),
    };
  }
}

export type BindSignatureState = { reason: 'invalid' | 'failed' } | { reason: 'taken'; number: string } | null;

/** Привязка сигнатуры ошибки в редакторе (задача 8): при успехе страница открывается заново, отказ возвращается форме. */
export async function bindSignatureAction(_state: BindSignatureState, form: FormData): Promise<BindSignatureState> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  const code = String(form.get('errorCode') ?? '').trim();
  try {
    const bound = await bindSolutionSignature(staff, { number, ...(code ? { errorCode: code } : {}), errorText: String(form.get('errorText') ?? '') });
    if (bound.status !== 'bound') return { reason: 'taken', number: String(bound.number) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { reason: error.code === 'invalid_input' ? 'invalid' : 'failed' };
  }
  resultRedirect(`/${page}/agent/solutions/${safeNumber}?signature=bound#solution-signatures`);
}

/** Отвязка сигнатуры от решения. */
export async function unbindSignatureAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  let result = 'signature=unbound';
  try {
    await unbindSolutionSignature(staff, { number, signatureId: String(form.get('signatureId') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    result = `error=${error.code}`;
  }
  resultRedirect(`/${page}/agent/solutions/${safeNumber}?${result}#solution-signatures`);
}

/** Автосохранение (UX-W-04). Конфликт версии строки приходит итогом, а не ошибкой. */
export async function saveDraftAction(input: unknown): Promise<ActionResult<{ result: SaveResult }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({
    result: await saveSolutionDraft(staff, input),
  }));
}

/** Модуль, флаг "только через сотрудника", вид, пространство и раздел; итог: где решение теперь (веха K0). */
export async function saveMetaAction(input: unknown): Promise<ActionResult<{ placement: SolutionPlacement }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({ placement: await saveSolutionMeta(staff, input) }));
}

/** Теги статьи целиком (веха K0, задача 4; решение 0192): итог, какие теги у статьи теперь. */
export async function setTagsAction(input: unknown): Promise<ActionResult<{ tagIds: string[] }>> {
  const staff = await requireStaffActor();
  return attempt(() => setArticleTags(staff, input));
}

/** Новый тег из редактора: создаёт автор, название на русском. */
export async function createTagAction(input: unknown): Promise<ActionResult<{ tagId: string; created: boolean }>> {
  const staff = await requireStaffActor();
  return attempt(() => saveTag(staff, input));
}

/** Возврат к прежней версии: страница открывается заново с новым черновиком. */
export async function restoreVersionAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  try {
    await restoreSolutionVersion(staff, {
      number,
      locale: String(form.get('locale') ?? ''),
      versionId: String(form.get('versionId') ?? ''),
    });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    resultRedirect(`/${page}/agent/solutions/${safeNumber}?error=${error.code}`);
  }
  resultRedirect(`/${page}/agent/solutions/${safeNumber}?done=restored`);
}

export async function presignFileAction(input: unknown): Promise<ActionResult<PresignedFile>> {
  const staff = await requireStaffActor();
  return attempt(() => presignSolutionFile(staff, input));
}

export async function completeFileAction(input: unknown): Promise<ActionResult<{ status: FileScanStatus }>> {
  const staff = await requireStaffActor();
  return attempt(() => completeSolutionFile(staff, input));
}

export async function fileStatusAction(input: unknown): Promise<ActionResult<{ status: FileScanStatus }>> {
  const staff = await requireStaffActor();
  return attempt(() => solutionFileStatus(staff, input));
}

/** Публикация (задача 4): только agent_l2, care, admin; итог not_ready несёт находки и панель готовности. */
export async function publishAction(input: unknown): Promise<ActionResult<{ outcome: PublishOutcome }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({ outcome: await publishSolution(staff, input) }));
}

/** "Текст прочитан" для текста модели (решение 15). */
export async function markReadAction(input: unknown): Promise<ActionResult<{ result: Awaited<ReturnType<typeof markSolutionTextRead>> }>> {
  const staff = await requireStaffActor();
  return attempt(async () => ({ result: await markSolutionTextRead(staff, input) }));
}

/** Архив (решение 11): страница открывается заново с пометкой. */
export async function archiveAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  try {
    await archiveSolution(staff, { number });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    resultRedirect(`/${page}/agent/solutions/${safeNumber}?error=${error.code}`);
  }
  resultRedirect(`/${page}/agent/solutions/${safeNumber}?done=archived`);
}

/** Перевод (задача 6, UX-W-06): "Перевести с AI" ставит задачу, "Перевести самому" создаёт черновик копией оригинала. */
export async function translationAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const locale = String(form.get('locale') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  const safeLocale = isLocale(locale) ? locale : '';
  const back = `/${page}/agent/solutions/${safeNumber}?locale=${safeLocale}`;
  let done: string;
  try {
    const run = form.get('mode') === 'ai' ? requestMachineTranslation : startManualTranslation;
    const result = await run(staff, { number, locale });
    done = result === 'no_original' ? 'error=no_original' : `done=${form.get('mode') === 'ai' ? 'requested' : 'started'}`;
  } catch (error) {
    if (!isHdkError(error)) throw error;
    resultRedirect(`${back}&error=${error.code}`);
  }
  resultRedirect(`${back}&${done}`);
}

/**
 * "Подтвердить и опубликовать" (веха K5, задача 2; решение 3 плана K5) из панели готовности черновика перевода: версия
 * строки из редактора после автосохранения; итог кодом, как у публикации.
 */
export async function confirmAndPublishAction(input: unknown): Promise<ActionResult<{ version: number }>> {
  const staff = await requireStaffActor();
  return attempt(() => confirmAndPublishTranslation(staff, input));
}

/** То же для опубликованного машинного перевода без черновика (форма экрана "перевод рядом"): страница открывается заново. */
export async function confirmAndPublishTranslationAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const number = String(form.get('number') ?? '');
  const locale = String(form.get('locale') ?? '');
  const safeNumber = /^\d{1,12}$/.test(number) ? number : '';
  const safeLocale = isLocale(locale) ? locale : '';
  const back = `/${page}/agent/solutions/${safeNumber}?locale=${safeLocale}`;
  try {
    await confirmAndPublishTranslation(staff, { number, locale, versionId: String(form.get('versionId') ?? ''), revision: String(form.get('revision') ?? '') });
  } catch (error) {
    if (!isHdkError(error)) throw error;
    resultRedirect(`${back}&translationError=${error.code}`);
  }
  resultRedirect(`${back}&done=translation_confirmed`);
}
