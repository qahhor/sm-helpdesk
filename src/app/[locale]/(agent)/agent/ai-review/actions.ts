'use server';

import { isHdaError, reviewAiAnswer } from '@/modules/hda/api/review';
import type { ReviewResult } from './desk';
import { requireStaffActor } from '@/modules/hdu/api';

// Итог разбора ответа помощника (план M5b, задача 8; FR-AI-16). Права и значение проверяет модуль hda. Строка
// сохраняется на месте (HDA1, часть Д, находка У6): страница не перезагружается, сообщение у строки.

export type ReviewRowState = { status: 'idle' | 'saved' | 'error'; error: 'forbidden' | 'invalid_input' | 'conflict' | null; result: ReviewResult | null };

export async function reviewAiAnswerState(prev: ReviewRowState, form: FormData): Promise<ReviewRowState> {
  const staff = await requireStaffActor();
  const result = String(form.get('result') ?? '');
  try {
    // Итог, который видел сотрудник: другой мог сменить его раньше (HDA2, Б10).
    const expected = String(form.get('expected') ?? '');
    await reviewAiAnswer(staff, { runId: String(form.get('runId') ?? ''), result, expected: expected === '' ? null : expected });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    // Сохранённый раньше итог не теряется: он остаётся ожидаемым для следующей попытки (HDA2, У1).
    return { status: 'error', error: error.code === 'forbidden' || error.code === 'conflict' ? error.code : 'invalid_input', result: prev.result };
  }
  return { status: 'saved', error: null, result: result as ReviewResult };
}
