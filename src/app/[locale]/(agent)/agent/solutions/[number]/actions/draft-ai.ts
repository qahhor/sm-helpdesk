'use server';

import type { AiJobStatus } from '@/modules/hdk/pref';
import { solutionLanguages } from '@/modules/hdk/api/editor';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

// Состояние задачи модели для черновика языка (решение 0244, U-M13): страница опрашивает его, а не обновляется целиком.
// Сессию проверяет requireStaffActor, права и данные модуль hdk (solutionLanguages: статья видна сотруднику).

export async function draftAiStatusAction(input: { number: number; locale: string }): Promise<{ ok: true; status: AiJobStatus | null } | { ok: false }> {
  const staff = await requireStaffActor();
  try {
    const langs = await solutionLanguages(staff, { number: input.number });
    if (!langs) return { ok: false };
    return { ok: true, status: langs.languages.find((row) => row.locale === input.locale)?.aiStatus ?? null };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false };
  }
}
