// Значения формы шаблона ответа (FR-AG-06): одно чтение полей для действия сохранения и для защиты от потери ввода
// (HDK1 часть Е). Файл без 'use server': из файла действий можно отдавать только асинхронные функции.

/** Введённые значения формы шаблона: остаются в полях после ошибки. */
export type TemplateValues = { shortcut: string; title: string; bodyRu: string; bodyUz: string; bodyEn: string; moduleId: string; isEnabled: boolean };

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

export function templateValuesOf(form: FormData): TemplateValues {
  return {
    shortcut: text(form, 'shortcut'),
    title: text(form, 'title'),
    bodyRu: text(form, 'bodyRu'),
    bodyUz: text(form, 'bodyUz'),
    bodyEn: text(form, 'bodyEn'),
    moduleId: text(form, 'moduleId').trim(),
    isEnabled: form.get('isEnabled') === 'on',
  };
}

const KEYS = ['shortcut', 'title', 'bodyRu', 'bodyUz', 'bodyEn', 'moduleId', 'isEnabled'] as const;

/**
 * Есть ли несохранённая правка: поля формы отличаются от сохранённого шаблона. null: поля ещё не трогали. После ошибки
 * сохранения введённое остаётся в полях и отличается от сохранённого, поэтому предупреждение держится; после удачного
 * сохранения страница приходит с новыми сохранёнными значениями, и предупреждение снимается.
 */
export function templateUnsaved(current: TemplateValues | null, saved: TemplateValues): boolean {
  return current !== null && KEYS.some((key) => current[key] !== saved[key]);
}
