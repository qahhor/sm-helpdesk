// Поиск шаблона ответа по "/" (FR-AG-06, UX-A-05). Чистые функции без зависимостей: их берут и модуль hdr
// на сервере, и поле ответа агента в браузере.

/** Код шаблона после "/": латинские буквы, цифры и дефис, с буквы или цифры, до 40 знаков (FR-AG-06). */
export const SHORTCUT_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

export type Searchable = { shortcut: string; title: string; isEnabled: boolean };

/** Шаблоны для списка "/" (UX-A-05): только включённые; совпадение кода с начала, затем в коде, затем в названии. */
export function filterTemplates<T extends Searchable>(templates: readonly T[], query: string): T[] {
  const q = query.trim().toLocaleLowerCase('ru');
  const rank = (t: T): number => {
    if (q === '') return 0;
    const code = t.shortcut.toLocaleLowerCase('ru');
    if (code.startsWith(q)) return 0;
    if (code.includes(q)) return 1;
    return t.title.toLocaleLowerCase('ru').includes(q) ? 2 : -1;
  };
  return templates
    .filter((t) => t.isEnabled)
    .map((t, index) => ({ t, index, r: rank(t) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .map((x) => x.t);
}

/**
 * Поиск на экране шаблонов (план HDR1, Е): подстрока кода или названия без учёта регистра, выключенные тоже, порядок
 * списка прежний (по коду).
 */
export function searchTemplates<T extends Searchable>(templates: readonly T[], query: string): T[] {
  const q = query.trim().toLocaleLowerCase('ru');
  if (q === '') return [...templates];
  return templates.filter((t) => t.shortcut.toLocaleLowerCase('ru').includes(q) || t.title.toLocaleLowerCase('ru').includes(q));
}

/**
 * "/" в начале слова перед кареткой: откуда начинается код и что набрано после "/". Иначе null. После "/" буквы
 * любого алфавита, цифры и дефис: поиск идёт и по названию шаблона ("/прив"; план HDR1, В).
 */
export function slashQuery(text: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)\/([\p{L}\p{M}\p{N}-]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  return { start: match.index + (match[1]?.length ?? 0), query: match[2] ?? '' };
}

/**
 * "?" в начале слова прямо перед кареткой (план GAP1, пункт CR-4; решение 0520): место знака, иначе null. Знак в конце
 * фразы ("Проверили?"), внутри адреса и второй подряд окно вставки статьи не открывают.
 */
export function questionTrigger(text: string, caret: number): number | null {
  const at = caret - 1;
  if (at < 0 || text[at] !== '?') return null;
  return at === 0 || /\s/.test(text[at - 1] ?? '') ? at : null;
}

/** Текст шаблона на языке обращения; перевода нет: русский и отметка для агента (FR-AG-06). */
export function renderTemplate(template: { body: Record<string, string | undefined> }, locale: string): { text: string; fallback: boolean } {
  const own = template.body[locale];
  if (own) return { text: own, fallback: false };
  return { text: template.body.ru ?? '', fallback: true };
}
