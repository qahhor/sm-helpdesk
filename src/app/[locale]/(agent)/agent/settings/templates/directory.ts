import { searchTemplates, type Searchable } from '@/lib/templates';

export const BASE = '/agent/settings/templates';
export const LANGUAGES = ['ru', 'uz', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
export const STATES = ['all', 'on', 'off'] as const;
export const TRANSLATIONS = ['full', 'uz', 'en'] as const;

export function readFilters(input: Record<string, unknown>) {
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  return {
    q: text(input.q).slice(0, 100),
    module: text(input.module).slice(0, 36),
    state: STATES.find(value => value === input.state) ?? 'all',
    translation: TRANSLATIONS.find(value => value === input.translation) ?? '',
  };
}

export type Filters = ReturnType<typeof readFilters>;

export function queryFor(filters: Filters, extra?: Record<string, string>) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.module) params.set('module', filters.module);
  if (filters.state !== 'all') params.set('state', filters.state);
  if (filters.translation) params.set('translation', filters.translation);
  for (const [key, value] of Object.entries(extra ?? {})) params.set(key, value);
  return params.size ? '?' + params : '';
}

type Entry = Searchable & { moduleId: string | null; body: Partial<Record<Language, string>> };

export function templateList<T extends Entry>(templates: readonly T[], filters: Filters) {
  const { q, module, state, translation } = filters;
  const term = q.toLocaleLowerCase('ru');
  const direct = new Set(searchTemplates(templates, q.replace(/^\//, '')));
  const matches = templates.filter(item => {
    if (module && (item.moduleId ?? 'shared') !== module) return false;
    if (translation === 'full' && (!item.body.uz?.trim() || !item.body.en?.trim())) return false;
    if ((translation === 'uz' || translation === 'en') && item.body[translation]?.trim()) return false;
    return direct.has(item) || LANGUAGES.some(lang => item.body[lang]?.toLocaleLowerCase('ru').includes(term));
  });
  const on = matches.filter(item => item.isEnabled).length;
  const rows = matches.filter(item => state === 'all' || item.isEnabled === (state === 'on'));
  return { rows, counts: { all: matches.length, on, off: matches.length - on } };
}

/** В результатах поиска виден сам найденный перевод. Не передаём в список длинные ответы целиком. */
export function answerExcerpt(body: Entry['body'], query: string) {
  const term = query.trim().toLocaleLowerCase('ru');
  const lang = (term && LANGUAGES.find(key => body[key]?.toLocaleLowerCase('ru').includes(term))) || 'ru';
  const text = body[lang] ?? '';
  const index = term ? text.toLocaleLowerCase('ru').indexOf(term) : 0;
  const start = Math.max(0, index - 18);
  const end = start + 130;
  return { lang, text: (start > 0 ? '…' : '') + text.slice(start, end) + (text.length > end ? '…' : '') };
}
