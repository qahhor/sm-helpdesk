import { scanText } from '@/modules/hdc/pref';
import { clip, escapeData, messageTag, orgRedactions, REDACTED, redactTerms, sanitizeForAi, unescapeData } from './util';
import { AI_INPUT_MAX_CHARS } from './pref';

// Модуль hda: сборка данных для модели из разрешённых полей (ТЗ 14.3, 11.10, поправка 101; план M5, задача 5).
// Функции принимают только то, что разрешено отправлять: публичные сообщения закрытого обращения (черновик) и
// тексты решения (перевод). Внутренних заметок, вложений, адресов и названий в типах нет вовсе: их нельзя передать
// по ошибке. Имена участников и название организации приходят отдельно и только затем, чтобы их вырезать.
// Данные лежат внутри тегов и экранированы: модель получает их как данные, а не как инструкции. Переписка передаётся
// структурой (волна 7, S-I2; решение 0149): каждое сообщение в своём теге <msg role="...">, роль ставит код.

export type DraftMessage = { role: 'client' | 'staff'; body: string };
/** Что вырезать: имена людей (меткой роли) и название, ИНН организации. */
/**
 * wholeNames: имена каналов связи клиентской стороны (ник Telegram, отправитель письма). Вырезаются только целиком:
 * "Склад Ташкент" по словам вырезал бы слово "склад" из текста клиента (0564, пункт 3; HDA2, решение 0568).
 */
export type Redaction = { clientNames: readonly string[]; staffNames: readonly string[]; orgTerms: readonly string[]; wholeNames?: readonly string[] };

/**
 * Слова для вырезания (HDA1, часть В, решение 0564): имя целиком и по словам ("Алишер Каримов" ловит и "Алишер") у всех
 * сборок одинаково, название организации целиком и каждое значимое слово по основе ("Ромашке" вместо "Ромашка", 0057,
 * I3s). Раньше слова имени делила каждая сборка сама, а черновик решения не делил вовсе.
 */
export function redactionTerms(redaction: Redaction): { term: string; label: string; stem?: boolean }[] {
  const words = (names: readonly string[]) => [...new Set(names.flatMap((n) => [n, ...n.split(/\s+/)]))];
  return [
    ...words(redaction.clientNames).map((term) => ({ term, label: REDACTED.client })),
    ...[...new Set(redaction.wholeNames ?? [])].map((term) => ({ term, label: REDACTED.client })),
    ...words(redaction.staffNames).map((term) => ({ term, label: REDACTED.staff })),
    ...orgRedactions(redaction.orgTerms, REDACTED.org),
  ];
}

function cleanText(text: string, redaction: Redaction): string {
  // Сначала та же нормализация, что у sanitizeForAi: имя с невидимым соединителем внутри не уходит мимо замены.
  return escapeData(sanitizeForAi(redactTerms(scanText(text), redactionTerms(redaction))));
}

/**
 * Переписка закрытого обращения для черновика (ТЗ 11.10): язык ответа и сообщения внутри <ticket>. Автор каждого
 * сообщения назван ролью в атрибуте тега, а не именем (решение 15) и не строкой "Клиент: ..." (S-I2): такую строку
 * клиент мог написать сам. Предел знаков считается по тексту сообщений: тег не обрезается посередине.
 */
export function assembleDraftData(input: { locale: string; title: string; description: string; messages: readonly DraftMessage[]; redaction: Redaction }): string {
  let budget = AI_INPUT_MAX_CHARS;
  const take = (text: string) => {
    const out = clip(cleanText(text, input.redaction), budget);
    budget -= out.length;
    return out;
  };
  const lines = [messageTag('client', take(input.title), 'title'), messageTag('client', take(input.description), 'description')];
  for (const m of input.messages) {
    if (budget <= 0) break;
    lines.push(messageTag(m.role, take(m.body)));
  }
  return `Язык ответа: ${input.locale}\n<ticket>\n${lines.join('\n')}\n</ticket>`;
}

export type TranslationSegment = { id: string; text: string };
/** Пара глоссария (веха K5, задача 4): термин языка оригинала, термин языка перевода, запрещённые варианты перевода. */
export type GlossaryPair = { from: string; to: string; avoid: readonly string[] };

/** Значение атрибута тега: та же очистка, что у данных, и кавычка сущностью. */
const attribute = (text: string) => escapeData(sanitizeForAi(text)).replace(/"/g, '&quot;');

/**
 * Текст решения для перевода: заголовок и куски текста документа с идентификаторами внутри <solution>. Адреса ссылок
 * в модель не уходят: их ставит код из оригинала (поправка 101). Веха K5, задача 4 (решение 6 плана K5, решение
 * владельца 0245): после текста <glossary> с парами <term from to/> только найденных в кусках терминов и <avoid> с
 * запрещёнными вариантами языка перевода; пояснений глоссария в типе нет. Нет пар: тега нет.
 */
/** Тег <glossary> с парами терминов; пар нет: пустая строка. */
function glossaryTag(pairs: readonly GlossaryPair[]): string {
  return pairs.length === 0
    ? ''
    : `\n<glossary>\n${pairs
        .map((pair) => [`<term from="${attribute(pair.from)}" to="${attribute(pair.to)}"/>`, ...pair.avoid.map((word) => `<avoid>${escapeData(sanitizeForAi(word))}</avoid>`)].join('\n'))
        .join('\n')}\n</glossary>`;
}

export function assembleTranslationData(input: { from: string; to: string; segments: readonly TranslationSegment[]; glossary?: readonly GlossaryPair[] }): string {
  const body = input.segments.map((s) => `<segment id="${s.id}">${escapeData(sanitizeForAi(s.text))}</segment>`).join('\n');
  return `Перевод с ${input.from} на ${input.to}\n<solution>\n${clip(body, 40_000)}\n</solution>${glossaryTag(input.glossary ?? [])}`;
}

/** Предел текста ответа сотрудника для перевода (CMP1-1, часть В): знаков. */
export const REPLY_TRANSLATION_MAX_CHARS = 3000;

/**
 * Ответ сотрудника для перевода на язык клиента (веха CMP1-1, часть В; решение 0350, поправка 14.3 ТЗ): только текст
 * этого ответа после очистки (имена, название и ИНН организации, почта и телефоны вырезаны, невидимые знаки убраны),
 * до 3000 знаков, внутри <agent_reply>, и пары глоссария, найденные в тексте. Переписки, заметок и вложений в типе нет.
 */
export function assembleReplyTranslationData(input: { from: string; to: string; text: string; glossary?: readonly GlossaryPair[]; redaction: Redaction }): string {
  return replyTranslationInput(input, false).data;
}

/** Метка-место вырезанного в переводе ответа: [[n]]. */
const SLOT = /\[\[(\d{1,3})\]\]/g;

/**
 * Тот же вход перевода ответа, но вырезанное стоит пронумерованной меткой [[n]] (HDA1, часть В, решение 0564): в модель
 * уходит то же, что с метками "Клиент" и "[email]", а код после ответа ставит исходные слова на место (restoreSlots).
 * slots: номер метки и исходный текст, только метки, вошедшие во вход. Текст сотрудника уже содержит [[n]]: меток-мест
 * нет (slots null), вырезанное остаётся обычной меткой.
 */
export function assembleReplyTranslationWithSlots(input: { from: string; to: string; text: string; glossary?: readonly GlossaryPair[]; redaction: Redaction }): {
  data: string;
  slots: ReadonlyMap<number, string> | null;
} {
  return replyTranslationInput(input, !new RegExp(SLOT.source).test(input.text));
}

function replyTranslationInput(input: { from: string; to: string; text: string; glossary?: readonly GlossaryPair[]; redaction: Redaction }, withSlots: boolean) {
  const found: string[] = [];
  const mark = withSlots
    ? (match: string) => {
        found.push(match);
        return `[[${found.length}]]`;
      }
    : (_: string, label: string) => label;
  const cleaned = escapeData(sanitizeForAi(redactTerms(scanText(input.text), redactionTerms(input.redaction), mark), mark));
  const body = clip(cleaned, REPLY_TRANSLATION_MAX_CHARS);
  // Обрезанный хвост мог унести метки: ждать в ответе модели нужно только вошедшие.
  const slots = withSlots ? new Map([...body.matchAll(SLOT)].map((m) => [Number(m[1]), found[Number(m[1]) - 1]!] as const)) : null;
  return { data: `Перевод с ${input.from} на ${input.to}\n<agent_reply>\n${body}\n</agent_reply>${glossaryTag(input.glossary ?? [])}`, slots };
}

/**
 * Исходные слова на место меток [[n]] в переводе. Каждая метка входа должна стоять ровно один раз, других меток нет:
 * иначе null, перевод не получился (модель потеряла имя или придумала метку).
 */
export function restoreSlots(text: string, slots: ReadonlyMap<number, string> | null): string | null {
  if (!slots) return text;
  const seen = new Map<number, number>();
  for (const m of text.matchAll(SLOT)) seen.set(Number(m[1]), (seen.get(Number(m[1])) ?? 0) + 1);
  if (seen.size !== slots.size || [...slots.keys()].some((n) => seen.get(n) !== 1)) return null;
  return text.replace(SLOT, (_, n: string) => slots.get(Number(n))!);
}

/**
 * Заголовок и описание опубликованной идеи для перевода (ТЗ 14.3; план M7, решения 11, 12): только эти два поля,
 * внутри <idea>, после той же очистки, что у остальных целей: невидимые знаки, почта, телефоны и длинные числа, имя
 * автора и название его организации вырезаны. Комментариев, вложений, автора и организации в типе нет вовсе.
 */
export function assembleIdeaTranslationData(input: { from: string; to: string; title: string; body: string; redaction: Redaction }): string {
  const terms = redactionTerms(input.redaction);
  const clean = (text: string) => escapeData(sanitizeForAi(redactTerms(scanText(text), terms)));
  return `Перевод с ${input.from} на ${input.to}\n<idea>\n<title>${clean(input.title)}</title>\n<body>${clip(clean(input.body), 12_000)}</body>\n</idea>`;
}

/**
 * Вход перевода публичного текста сотрудника (план M5c, решения 17, 24): известная проблема, рассылка, объявление.
 * Текст пишет сотрудник Smartup, данных клиентов в нём нет (его проверяет checkPublicText до сохранения); очистка
 * та же, что у идеи: невидимые знаки, почта и телефоны, разметка тега.
 */
export function assemblePublicTextData(input: { from: string; to: string; title: string; body: string }): string {
  const clean = (text: string) => escapeData(sanitizeForAi(scanText(text)));
  return `Перевод с ${input.from} на ${input.to}\n<public_text>\n<title>${clean(input.title)}</title>\n<body>${clip(clean(input.body), 12_000)}</body>\n</public_text>`;
}

/** Пределы входа первой линии (план M5b, решение 22; FR-AI-17): знаков. */
export const FIRST_LINE_LIMITS = { description: 5000, messages: 3000, solution: 1500, total: 8000 } as const;

export type FirstLineSolution = { id: string; title: string; text: string };

/** Последние знаки текста: длинная переписка теряет начало, а не последнее сообщение клиента. */
const tail = (text: string, max: number) => (text.length <= max ? text : text.slice(text.length - max));

/**
 * Вход модели первой линии и разбора (ТЗ 14.3, 11.12; план M5b, решение 22). В типе только разрешённое: тема,
 * описание и ответы клиента после ответа помощника (сообщений сотрудников, заметок и вложений нет вовсе) и до трёх
 * найденных опубликованных решений. Текст клиента очищен, как у черновика, и лежит внутри <ticket> по одному тегу
 * <msg role="client" part="title|description|reply"> на тему, описание и каждый ответ (S-I2); решения внутри
 * <solution id="...">, каждое до 1500 знаков. Описание до 5000 знаков, ответы клиента до 3000 (последние), всё
 * обращение до 8000.
 */
export function assembleFirstLineData(input: {
  title: string;
  description: string;
  clientMessages: readonly string[];
  solutions: readonly FirstLineSolution[];
  redaction: Redaction;
  /** Номера решений, уже предложенных клиенту в этом обращении (HDA2, Б4): их нет среди solutions. */
  offered?: readonly number[];
}): string {
  const solutions = input.solutions.map((s) => `<solution id="${s.id}">\nЗаголовок: ${escapeData(sanitizeForAi(s.title))}\n${clip(escapeData(sanitizeForAi(s.text)), FIRST_LINE_LIMITS.solution)}\n</solution>`);
  const offered = input.offered && input.offered.length > 0 ? `\n<offered>уже предложено: ${input.offered.map((n) => String(Math.trunc(n))).join(', ')}</offered>` : '';
  return `<ticket>\n${ticketLines(input).join('\n')}\n</ticket>\n<solutions>\n${solutions.map((s) => `${s}\n`).join('')}</solutions>${offered}`;
}

/** Строки обращения во входе первой линии и свободного ответа: тема, описание и последние ответы клиента после очистки. */
function ticketLines(input: { title: string; description: string; clientMessages: readonly string[]; redaction: Redaction }): string[] {
  const L = FIRST_LINE_LIMITS;
  // Пределы считаются по тексту клиента, теги сообщений в них не входят и посередине не обрезаются.
  const title = clip(cleanText(input.title, input.redaction), L.total);
  const description = clip(cleanText(input.description, input.redaction), Math.min(L.description, L.total - title.length));
  // Ответы клиента: последние в пределах 3000 знаков, каждый в своём теге; у самого старого из вошедших остаётся конец.
  let left = Math.max(0, Math.min(L.messages, L.total - title.length - description.length));
  const replies: string[] = [];
  for (const m of [...input.clientMessages].reverse()) {
    if (left <= 0) break;
    const text = tail(cleanText(m, input.redaction), left);
    left -= text.length + 1;
    replies.unshift(messageTag('client', text, 'reply'));
  }
  return [messageTag('client', title, 'title'), messageTag('client', description, 'description'), ...replies];
}

/** Источник свободного ответа во входе модели (решение 0450): номер, заголовок и текст, который видит клиент. */
/**
 * Источник свободного ответа. clientText: в тексте есть слова клиента (темы его обращений в результате действия чтения,
 * HG1-6): очищается как текст обращения, с вырезанием имён, названия организации, почты и телефонов (перечень 14.3).
 */
export type FreeAnswerSourceInput = { ref: number; title: string; text: string; clientText?: boolean };

/**
 * Вход свободного ответа помощника (решение 0450, план HG1, шаг HG1-3). Обращение собирается так же, как у первой линии
 * (перечень 14.3), источники нумеруются: модель ставит ссылки [n]. Возвращает и то, что увидела модель, без
 * экранирования: по этому тексту код проверяет ответ (checkFreeAnswer), а не по исходным статьям.
 */
export function assembleFreeAnswerData(input: {
  title: string;
  description: string;
  clientMessages: readonly string[];
  sources: readonly FreeAnswerSourceInput[];
  language: string;
  redaction: Redaction;
}): { data: string; ticketText: string; sources: FreeAnswerSourceInput[] } {
  const lines = ticketLines(input);
  const sources = input.sources.map((s) => ({ ref: s.ref, title: sanitizeForAi(s.title), text: clip(s.clientText ? unescapeData(cleanText(s.text, input.redaction)) : sanitizeForAi(s.text), FIRST_LINE_LIMITS.solution) }));
  const tagged = sources.map((s) => `<source ref="${s.ref}">\nЗаголовок: ${escapeData(s.title)}\n${escapeData(s.text)}\n</source>`);
  return {
    data: `Язык ответа: ${input.language}\n<ticket>\n${lines.join('\n')}\n</ticket>\n<sources>\n${tagged.map((s) => `${s}\n`).join('')}</sources>`,
    ticketText: unescapeData(lines.join('\n')),
    sources,
  };
}

/**
 * Одно сообщение клиента для перевода по кнопке "Перевести" (FR-AG-11) или определения благодарности (FR-TK-14):
 * только текст этого сообщения после очистки (перечень 14.3), до 3000 знаков. Тег message у перевода, reply у
 * благодарности.
 */
export function assembleMessageData(input: { tag: 'message' | 'reply'; to?: string; text: string; redaction: Redaction }): string {
  const body = clip(cleanText(input.text, input.redaction), 3000);
  return `${input.to ? `Язык перевода: ${input.to}\n` : ''}<${input.tag}>\n${body}\n</${input.tag}>`;
}

/** Предел входа сводки (CMP1-1, часть Б): знаков текста, последние. */
export const SUMMARY_INPUT_MAX_CHARS = 8000;

/**
 * Вход сводки переписки для сотрудника (веха CMP1-1, часть Б; решение 0350, поправка 14.3 ТЗ). В типе только
 * разрешённое: тема, описание и публичные сообщения клиента и сотрудников открытого обращения. Внутренних заметок,
 * вложений, сообщений системы, имён и названий в типе нет; имена, название и ИНН организации приходят только затем,
 * чтобы их вырезать, почта и телефоны вырезаются очисткой. Каждое сообщение в своём теге <msg role="...">, как у
 * черновика (S-I2). Предел 8000 знаков текста: тема и описание до 1500, дальше последние сообщения; у самого старого из
 * вошедших остаётся конец. Длинная переписка теряет начало, а не последнее сообщение клиента.
 */
export function assembleSummaryData(input: { locale: string; title: string; description: string; messages: readonly DraftMessage[]; redaction: Redaction }): string {
  const title = clip(cleanText(input.title, input.redaction), 300);
  const description = clip(cleanText(input.description, input.redaction), 1500 - title.length);
  let left = SUMMARY_INPUT_MAX_CHARS - title.length - description.length;
  const messages: string[] = [];
  for (const m of [...input.messages].reverse()) {
    if (left <= 0) break;
    const text = tail(cleanText(m.body, input.redaction), left);
    left -= text.length + 1;
    messages.unshift(messageTag(m.role, text));
  }
  const lines = [messageTag('client', title, 'title'), messageTag('client', description, 'description'), ...messages];
  return `Язык сводки: ${input.locale}\n<conversation>\n${lines.join('\n')}\n</conversation>`;
}
