import { isLocale, type Locale } from '@/i18n/locales';
import { PRODUCT_VERSION_PATTERN } from '@/modules/hdk/api/constants';

// Отказ "Создать с Claude" (веха K5, задача 11; решение 0244, U-I10): форма открывается снова с выбором автора, чтобы
// повторная отправка без ручного ввода создала ту же статью, а не пустую статью на языке по умолчанию. В адрес идут
// только проверенные значения: код пространства и вид (их проверяет и действие), язык из перечня, идентификатор раздела,
// источник из перечня и номера цифрами.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = ['article', 'release_note', 'tickets', 'release'] as const;
type Source = (typeof SOURCES)[number];
const isSource = (value: string): value is Source => (SOURCES as readonly string[]).includes(value);
const digits = (value: string) => /^\D*(\d{1,12})\D*$/.exec(value.trim())?.[1] ?? '';
const ticketNumbers = (value: string) =>
  value
    .split(/[\s,;]+/)
    .map((part) => /^(?:SUP-)?(\d{1,12})$/i.exec(part.trim())?.[1] ?? '')
    .filter(Boolean)
    .slice(0, 10);

export function refusalQuery(input: {
  spaceCode: string;
  type: string;
  locale: Locale;
  sectionId: string;
  aiSource: string;
  aiArticle: string;
  aiRelease?: string;
  aiTickets: string;
  reason: string;
  numbers?: readonly number[];
}): string {
  const params = new URLSearchParams({ space: input.spaceCode, type: input.type, lang: input.locale });
  if (UUID.test(input.sectionId)) params.set('section', input.sectionId);
  if (isSource(input.aiSource)) params.set('source', input.aiSource);
  const article = digits(input.aiArticle);
  if (article) params.set('article', article);
  if (input.aiSource === 'release' && input.aiRelease && PRODUCT_VERSION_PATTERN.test(input.aiRelease)) params.set('release', input.aiRelease);
  const tickets = ticketNumbers(input.aiTickets);
  if (tickets.length > 0) params.set('tickets', tickets.join(','));
  params.set('ai_error', input.reason);
  if (input.numbers && input.numbers.length > 0) params.set('numbers', input.numbers.join(','));
  return params.toString();
}

/** Начальные значения формы из адреса отказа; неверное значение: пусто. */
export function refusalInitial(params: { lang?: string; section?: string; source?: string; article?: string; tickets?: string; release?: string }): {
  locale: Locale | null;
  sectionId: string | null;
  aiSource: Source | null;
  aiArticle: string;
  aiRelease?: string;
  aiTickets: string;
} {
  const tickets = (params.tickets ?? '').split(',').filter((n) => /^[0-9]{1,12}$/.test(n)).slice(0, 10);
  return {
    locale: params.lang && isLocale(params.lang) ? params.lang : null,
    sectionId: params.section && UUID.test(params.section) ? params.section : null,
    aiSource: params.source && isSource(params.source) ? params.source : null,
    aiArticle: /^[0-9]{1,12}$/.test(params.article ?? '') ? params.article! : '',
    ...(params.source === 'release' && params.release && PRODUCT_VERSION_PATTERN.test(params.release) ? { aiRelease: params.release } : {}),
    aiTickets: tickets.map((n) => `SUP-${n}`).join(', '),
  };
}
