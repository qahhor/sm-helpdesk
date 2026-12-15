// Состояние выбора из медиатеки по ответу действия (HDK1 У11): отказ или сбой запроса это ошибка, а не пустая медиатека.

type Listed<T> = { ok: true; items: T[] } | { ok: false };

export type PickerState<T> = { kind: 'loading' } | { kind: 'failed' } | { kind: 'items'; items: T[] };

export function pickerState<T>(result: Listed<T> | null): PickerState<T> {
  return result && result.ok ? { kind: 'items', items: result.items } : { kind: 'failed' };
}
