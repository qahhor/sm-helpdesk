import { LOCALES, type Locale } from '@/i18n/locales';
import { ANSWER_LEAD_IDS, type AnswerLeadId } from '@/modules/hdk/api/search-paths';

// Поиск по справке в браузере (веха K4, поток Д, задача 13; решение 0238): чистые функции страницы поиска и строки
// поиска. Ответы /api/kb/search и /api/kb/answer разбираются здесь: в состояние страницы попадают только известные
// поля, лишние (в том числе любой текст, кроме блоков статей) отбрасываются. Без библиотеки схем: файл входит в
// скрипты открытой справки, а их бюджет общий (ТЗ 8.9).

/** Пределы длины запроса, как у маршрута поиска (KB_SEARCH_QUERY_MIN и KB_SEARCH_QUERY_MAX, сверяет модульный тест). */
export const KB_QUERY_MIN = 2;
export const KB_QUERY_MAX = 200;
/** Вопрос, который форма обращения принимает из адреса (?q=). */
export const TICKET_QUESTION_MAX = 500;

/** Зона поиска: открытая справка без входа или кабинет клиента. */
export type KbZone = 'site' | 'portal';

/**
 * Статья выдачи: то, что отдаёт API (номер, slug, заголовок, "коротко", язык копии, вид), раздел и дата обновления
 * копии для строки выдачи (макет 18.9; у источника ответа их может не быть).
 */
export type KbCard = {
  number: number;
  slug: string;
  title: string;
  summary: string;
  locale: Locale;
  type: string;
  section: string | null;
  updatedOn: string | null;
  /** Версия Smartup статьи и пометка для клиента (решение 0344); посетителю и в ответе AI: null. */
  productVersion?: string | null;
  versionFit?: 'yours' | 'newer' | null;
  /** Копия источника ответа: машинный перевод или перевод отстаёт от оригинала (HDK1 Б6, FR-SOL-06, KB-63). */
  machine?: boolean;
  outdated?: boolean;
};
export type KbSuggestion = { number: number; slug: string; title: string };
/** Блок статьи в ответе: номер статьи (null у фрагмента для AI, у него нет страницы) и сам блок документа. */
export type KbAnswerBlock = { article: number | null; block: { type: string; attrs: { id: string } & Record<string, unknown> } & Record<string, unknown> };

/** answer: будет ли ответ AI на этот запрос вообще (решение 0470); прежний маршрут без поля считается "будет". */
export type KbSearchPayload = { articles: KbCard[]; logId: string | null; answer: boolean };
export type KbAskPayload = { status: 'pending'; answerId: string; pollToken: string } | { status: 'no_answer' | 'limited' | 'bot_check'; articles: KbCard[] };
export type KbAnswerPayload =
  | { status: 'pending' }
  | { status: 'answered'; leadId: AnswerLeadId; blocks: KbAnswerBlock[]; sources: KbCard[] }
  /** Уточнение (решение 0510): 2-3 статьи на выбор, текст "Возможно, вы о..." страница берёт из messages/*.json. */
  | { status: 'clarify'; options: KbCard[]; articles: KbCard[] }
  | { status: 'no_answer' | 'limited'; articles: KbCard[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

function cardOf(value: unknown): KbCard | null {
  if (!isObject(value)) return null;
  const { number, slug, title, summary, locale, type, section, updatedOn, productVersion, versionFit, machine, outdated } = value;
  if (!isNumber(number) || !isString(slug) || !isString(title) || !isString(type) || !(LOCALES as readonly unknown[]).includes(locale)) return null;
  const date = isString(updatedOn) && !Number.isNaN(Date.parse(updatedOn)) ? updatedOn : null;
  const fit = versionFit === 'yours' || versionFit === 'newer' ? versionFit : null;
  return {
    number,
    slug,
    title,
    summary: isString(summary) ? summary : '',
    locale: locale as Locale,
    type,
    section: isString(section) && section !== '' ? section : null,
    updatedOn: date,
    ...(fit ? { productVersion: isString(productVersion) ? productVersion : null, versionFit: fit } : {}),
    ...(machine === true ? { machine: true } : {}),
    ...(outdated === true ? { outdated: true } : {}),
  };
}

const cardsOf = (value: unknown): KbCard[] | null => (Array.isArray(value) ? value.map(cardOf).filter((card): card is KbCard => card !== null) : null);

/** Ответ GET /api/kb/search: статьи выдачи и строка журнала поиска (null: журнал её не писал). */
export function readSearchPayload(json: unknown): KbSearchPayload | null {
  if (!isObject(json)) return null;
  const articles = cardsOf(json.articles);
  if (!articles || !('logId' in json)) return null;
  return { articles, logId: isString(json.logId) ? json.logId : null, answer: json.answer !== false };
}

/** Ответ GET /api/kb/search в режиме подсказок: номер, slug и заголовок. */
export function readSuggestPayload(json: unknown): KbSuggestion[] {
  if (!isObject(json) || !Array.isArray(json.items)) return [];
  return json.items.flatMap((item: unknown) => (isObject(item) && isNumber(item.number) && isString(item.slug) && isString(item.title) ? [{ number: item.number, slug: item.slug, title: item.title }] : []));
}

/** Ответ POST /api/kb/answer. */
export function readAskPayload(json: unknown): KbAskPayload | null {
  if (!isObject(json)) return null;
  if (json.status === 'pending') return isString(json.answerId) && isString(json.pollToken) ? { status: 'pending', answerId: json.answerId, pollToken: json.pollToken } : null;
  if (json.status !== 'no_answer' && json.status !== 'limited' && json.status !== 'bot_check') return null;
  const articles = cardsOf(json.articles);
  return articles ? { status: json.status, articles } : null;
}

function blockOf(value: unknown): KbAnswerBlock | null {
  if (!isObject(value) || !isObject(value.block)) return null;
  const { block, article } = value;
  if (!isString(block.type) || !isObject(block.attrs) || !isString(block.attrs.id)) return null;
  if (article !== null && !isNumber(article)) return null;
  return { article, block: block as KbAnswerBlock['block'] };
}

/**
 * Ответ GET /api/kb/answer. Готовый ответ это идентификатор вступления из утверждённого списка, блоки статей и
 * источники. Своего текста модели в нём нет и быть не может: вступление берётся из messages/*.json по идентификатору,
 * а неизвестный идентификатор, пустой ответ или неверный блок делают ответ недействительным (страница покажет статьи).
 */
export function readAnswerPayload(json: unknown): KbAnswerPayload | null {
  if (!isObject(json)) return null;
  if (json.status === 'pending') return { status: 'pending' };
  if (json.status === 'answered') {
    if (!(ANSWER_LEAD_IDS as readonly unknown[]).includes(json.leadId) || !Array.isArray(json.blocks) || json.blocks.length === 0) return null;
    const blocks = json.blocks.map(blockOf);
    const sources = cardsOf(json.sources);
    if (!sources || blocks.some((block) => block === null)) return null;
    return { status: 'answered', leadId: json.leadId as AnswerLeadId, blocks: blocks as KbAnswerBlock[], sources };
  }
  if (json.status === 'clarify') {
    const options = cardsOf(json.options);
    const articles = cardsOf(json.articles);
    return options && articles && options.length >= 2 && options.length <= 3 ? { status: 'clarify', options, articles } : null;
  }
  if (json.status !== 'no_answer' && json.status !== 'limited') return null;
  const articles = cardsOf(json.articles);
  return articles ? { status: json.status, articles } : null;
}

/**
 * Вопрос для формы обращения из адреса (?q=): одна строка без управляющих и невидимых знаков, не длиннее 500 знаков.
 * Не строка (параметр не задан или повторён): пусто.
 */
export function ticketQuestion(value: unknown): string {
  if (!isString(value)) return '';
  const line = value
    .replace(/[\t\n\r]+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/ {2,}/g, ' ')
    .trim();
  return [...line].slice(0, TICKET_QUESTION_MAX).join('').trim();
}

/** Форма нового обращения с вопросом из поиска (SK4, шаг 4). Без входа страница сама ведёт на вход и обратно. */
export function newTicketPath(locale: Locale, question: string): string {
  const q = ticketQuestion(question);
  return `/${locale}/tickets/new${q ? `?${new URLSearchParams({ q })}` : ''}`;
}

/**
 * "Создать обращение" для посетителя открытой справки (план KB1, решение 6): страница одинакова для всех и сессию не
 * читает, поэтому ссылка сразу ведёт на вход клиента с возвратом в форму обращения с вопросом. Вошедшего клиента вход
 * сразу отправляет по адресу возврата.
 */
export function signInTicketPath(locale: Locale, question = ''): string {
  return `/${locale}/login?next=${encodeURIComponent(newTicketPath(locale, question))}`;
}
