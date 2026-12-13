import type { WidgetHints } from './protocol';

// Малая часть режима B виджета (решения 11 и 12 плана M6) без разбора подсказок: форма нового обращения по ней решает,
// грузить ли handoff.ts отдельным чанком (план TQ1; решение 0390, раздел Д). Без фрагмента и записи этот код клиенту не нужен,
// а скрипты страницы на телефоне держатся в бюджете 170 КБ (ТЗ 8.9).

export const HANDOFF_KEY = 'hub.widget-handoff';

/** Есть ли что забрать: фрагмент widget=1 в адресе или запись вкладки, которую оставили вход и выбор организации. */
export function mayHaveHandoff(hash: string, storage: Pick<Storage, 'getItem'> | null): boolean {
  if (new URLSearchParams(hash.replace(/^#/, '')).get('widget') === '1') return true;
  try {
    return storage?.getItem(HANDOFF_KEY) != null;
  } catch {
    return false;
  }
}

/** Описание из ошибки Smartup: "код: текст", как в панели виджета. */
export function handoffDescription(hints: WidgetHints): string {
  return [hints.errorCode, hints.errorText].filter(Boolean).join(': ');
}
