'use server';

import { isHdaError, reviewAiAnswer } from '@/modules/hda/api/review';
import { requireStaffActor } from '@/modules/hdu/api';

// Итог разбора ответа помощника (план M5b, задача 8; FR-AI-16). Права и значение проверяет модуль hda. Строка
// сохраняется на месте (HDA1, часть Д, находка У6): страница не перезагружается, сообщение у строки.

export type ReviewRowState = { status: 'idle' | 'saved' | 'error'; error: 'forbidden' | 'invalid_input' | null; result: string | null };

export async function reviewAiAnswerState(_prev: ReviewRowState, form: FormData): Promise<ReviewRowState> {
  const staff = await requireStaffActor();
  const result = String(form.get('result') ?? '');
  try {
    await reviewAiAnswer(staff, { runId: String(form.get('runId') ?? ''), result });
  } catch (error) {
    if (!isHdaError(error)) throw error;
    return { status: 'error', error: error.code === 'forbidden' ? 'forbidden' : 'invalid_input', result: null };
  }
  return { status: 'saved', error: null, result };
}
