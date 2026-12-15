// Помощники поля ответа сотрудника (план HDT1, И4 и К11): атрибуты подсказок "/" и итог сохранения черновика.

export type DraftState = 'idle' | 'saved' | 'failed';

/**
 * Атрибуты поля ответа для списка шаблонов по "/" (план HDT1, И4). Пока список открыт, поле объявлено combobox со
 * связью со списком и активным пунктом: программа экранного доступа говорит "развёрнуто" и читает выбранный шаблон.
 * Список закрыт: поле обычное многострочное, роль и aria-expanded снимаются (у textbox aria-expanded не допускается).
 * aria-autocomplete остаётся в режиме ответа: поле подсказывает шаблоны. В заметке шаблонов нет.
 */
export function templateFieldProps(input: { internal: boolean; open: boolean; listId: string; activeId: string | undefined }) {
  if (input.internal) return {};
  if (!input.open) return { 'aria-autocomplete': 'list' as const };
  return {
    role: 'combobox' as const,
    'aria-expanded': true,
    'aria-controls': input.listId,
    'aria-autocomplete': 'list' as const,
    'aria-activedescendant': input.activeId,
  };
}

/** Сохранить черновик (план HDT1, К11): отказ модуля и ошибка запроса дают failed, а не тишину. */
export async function saveDraftOutcome(save: () => Promise<{ ok: boolean }>): Promise<Exclude<DraftState, 'idle'>> {
  try {
    return (await save()).ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}
