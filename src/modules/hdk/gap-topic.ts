import type { Locale } from '@/i18n/locales';
import { toLegacyUzLatin } from '@/lib/uz-latin';
import type { GapSource } from './pref';

// Модуль hdk: тема пробела в знаниях (веха K4, задача 5; KB-26; решение 9 плана K4; решение 0235). Тема это текст
// запроса или заголовка обращения после маски данных; ключ темы это тот же текст, свёрнутый без стоп-слов: строчными,
// "ё" как "е", без знаков и замаскированных данных, слова без повторов по алфавиту. Запросы "Как закрыть смену?" и
// "смену закрыть" дают одну тему. Модель для группировки не вызывается. Чистые функции, без базы.

/** Ключ темы не длиннее этого (ограничение hdk_gaps_c5). */
export const TOPIC_KEY_MAX = 200;
/** Текст темы не длиннее этого (ограничение hdk_gaps_c4). */
export const TOPIC_MAX = 200;
/** Примеров запросов у темы не больше этого (ограничение hdk_gaps_c7). */
export const TOPIC_EXAMPLES_MAX = 5;

/** Служебные слова трёх языков портала: тему не различают. Отрицание "не" остаётся: оно меняет смысл. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  // Русский.
  'и', 'в', 'во', 'на', 'с', 'со', 'к', 'ко', 'по', 'за', 'из', 'у', 'о', 'об', 'от', 'до', 'для', 'при', 'про', 'как', 'что', 'это', 'этот', 'эта', 'а', 'но', 'или', 'ли', 'же', 'бы', 'то', 'там',
  'я', 'мы', 'вы', 'он', 'она', 'они', 'мне', 'нам', 'вам', 'меня', 'нас', 'мой', 'моя', 'мое', 'наш', 'наша', 'ваш', 'пожалуйста', 'здравствуйте', 'добрый', 'день', 'можно', 'нужно', 'надо', 'где', 'почему',
  // Узбекский латиницей и кириллицей.
  'va', 'bilan', 'uchun', 'ham', 'bu', 'shu', 'qanday', 'qilib', 'men', 'biz', 'siz', 'iltimos', 'salom', 'assalomu', 'alaykum', 'kerak', 'qayerda', 'nega',
  'ва', 'билан', 'учун', 'хам', 'бу', 'шу', 'қандай', 'қилиб', 'мен', 'биз', 'сиз', 'илтимос', 'салом', 'керак',
  // Английский.
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'is', 'are', 'how', 'do', 'does', 'i', 'we', 'you', 'my', 'our', 'your', 'please', 'hello', 'hi', 'can', 'what', 'why', 'where', 'it',
]);

/** Ключ темы: свёрнутый текст без стоп-слов. Пусто: в тексте нет ни одного значащего слова. */
export function topicKey(text: string): string {
  // Новая запись узбекской латиницы (õ, ğ, ş, ç) даёт тот же ключ, что действующая.
  const folded = toLegacyUzLatin(text.normalize('NFKC'))
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[ʻʼ‘’`ʹ]/g, "'");
  const seen = new Set<string>();
  for (const raw of folded.match(/[\p{L}\p{N}']+/gu) ?? []) {
    const word = raw.replace(/^'+|'+$/g, '');
    if ([...word].length < 2 || STOP_WORDS.has(word)) continue;
    seen.add(word);
  }
  const words = [...seen].sort();
  let key = '';
  for (const word of words) {
    const next = key ? `${key} ${word}` : word;
    if (next.length > TOPIC_KEY_MAX) break;
    key = next;
  }
  return key;
}

/** Одно появление темы: источник, текст после маски данных, язык, модуль и время. */
/** visitor: поиск посетителя открытой справки (вид спрашивающего public); у остальных появлений ложь или нет. */
/** count: появлений за этой строкой (журнал поиска сводится в SQL по тексту и языку); по умолчанию одно. */
export type TopicHit = { source: GapSource; text: string; locale: Locale; moduleId: string | null; on: Date; visitor?: boolean; count?: number };
/** Тема с числом появлений: текст и язык последнего появления, до пяти разных текстов примерами (свежие первыми). */
export type TopicGroup = { source: GapSource; moduleId: string | null; topicKey: string; topic: string; locale: Locale; count: number; lastSeenOn: Date; examples: string[]; agentVisible: boolean };

/**
 * Сгруппировать появления по источнику, модулю и ключу темы. Появление без значащих слов пропускается. Порядок групп
 * по первому появлению во входе. agentVisible: все появления группы это поиск посетителя (решение 0259, уточнение 11).
 */
export function groupTopics(hits: readonly TopicHit[]): TopicGroup[] {
  const groups = new Map<string, TopicGroup & { texts: { text: string; on: Date }[] }>();
  for (const hit of hits) {
    const text = hit.text.replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
    const key = topicKey(text);
    if (!key) continue;
    const id = `${hit.source}\n${hit.moduleId ?? ''}\n${key}`;
    const group = groups.get(id);
    if (!group) {
      groups.set(id, { source: hit.source, moduleId: hit.moduleId, topicKey: key, topic: text, locale: hit.locale, count: hit.count ?? 1, lastSeenOn: hit.on, examples: [], agentVisible: hit.visitor === true, texts: [{ text, on: hit.on }] });
      continue;
    }
    group.count += hit.count ?? 1;
    if (hit.visitor !== true) group.agentVisible = false;
    group.texts.push({ text, on: hit.on });
    if (hit.on.getTime() > group.lastSeenOn.getTime()) Object.assign(group, { topic: text, locale: hit.locale, lastSeenOn: hit.on });
  }
  return [...groups.values()].map(({ texts, ...group }) => {
    const examples: string[] = [];
    for (const { text } of texts.sort((a, b) => b.on.getTime() - a.on.getTime())) {
      if (examples.length >= TOPIC_EXAMPLES_MAX) break;
      if (!examples.includes(text)) examples.push(text);
    }
    return { ...group, examples };
  });
}
