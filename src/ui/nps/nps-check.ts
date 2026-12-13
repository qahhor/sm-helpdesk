// Опрос NPS в кабинете (план SQ1, шаг SQ1-1; решение 0421): состояние формы и проверка до вызова модуля обращений.
// Без 'use client' и без сервера: файл берут и действие на сервере, и форма в браузере.

export type NpsValues = { score: string; comment: string };
export type NpsFormState = { error: string | null; values: NpsValues; attempt: number; done: boolean };

export const NPS_INITIAL: NpsFormState = { error: null, values: { score: '', comment: '' }, attempt: 0, done: false };

export const NPS_SCALE = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;
const SCORES: ReadonlySet<string> = new Set(NPS_SCALE);

export function npsValuesOf(formData: FormData): NpsValues {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === 'string' ? value : '';
  };
  return { score: text('score'), comment: text('comment') };
}

/** Оценка не выбрана: score. */
export function npsFormError(formData: FormData): 'score' | null {
  return SCORES.has(npsValuesOf(formData).score) ? null : 'score';
}
