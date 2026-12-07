// Правила глоссария статей без базы и без Zod: их берут редактор в браузере (подсветка и замена, UX-W-15) и форма
// экрана глоссария (веха K5, поток Б; решения 8 и 9 плана K5, решение 0241). Сама функция совпадения общая для потоков
// вехи и живёт в glossary-match.ts (задача 0).
import { toLegacyUzLatin } from '@/lib/uz-latin';

export { glossaryInDoc, matchGlossary, type GlossaryHit, type GlossaryTerm } from '../glossary-match';

/** Термин языка: до 80 знаков (решение 8 плана K5). */
export const GLOSSARY_TERM_MAX = 80;
/** Допустимых и запрещённых вариантов на язык: до 10 каждого вида. */
export const GLOSSARY_VARIANTS_MAX = 10;
/** Пояснение для сотрудников: до 500 знаков. */
export const GLOSSARY_NOTE_MAX = 500;
/** Строка поиска по глоссарию. */
export const GLOSSARY_QUERY_MAX = 80;

/**
 * Ключ сравнения терминов и вариантов: без учёта регистра, узбекские апострофы одним знаком, пробелы одним пробелом,
 * новая запись узбекской латиницы (õ, ğ, ş, ç) как действующая
 * (как сравнивает matchGlossary). По нему вариант, равный термину, и повтор варианта отклоняются.
 */
export const glossaryKey = (text: string): string =>
  toLegacyUzLatin(text)
    .replace(/['‘’ʻʼ`]/gu, 'ʻ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
