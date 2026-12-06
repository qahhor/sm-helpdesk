// Оценка клиента (FR-TK-11; аудит 06.12.2026, К1): проверка формы до вызова модуля обращений и состояние формы, которое
// возвращается при ошибке, чтобы оценка, причина и комментарий остались на месте. Без 'use client' и без сервера: файл
// берут и действие на сервере, и форма в браузере.

export type RateValues = { score: string; reason: string; comment: string };
export type RateState = { error: string | null; values: RateValues; attempt: number };

export const RATE_INITIAL: RateState = { error: null, values: { score: '', reason: '', comment: '' }, attempt: 0 };

const SCORES = new Set(['1', '2', '3', '4', '5']);

export function rateValuesOf(formData: FormData): RateValues {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === 'string' ? value : '';
  };
  return { score: text('score'), reason: text('reason'), comment: text('comment') };
}

/** Ошибка формы до отправки: оценка не выбрана (score) или при оценке 1-3 нет причины (reason). */
export function rateFormError(formData: FormData): 'score' | 'reason' | null {
  const { score, reason } = rateValuesOf(formData);
  if (!SCORES.has(score)) return 'score';
  if (Number(score) <= 3 && reason === '') return 'reason';
  return null;
}
