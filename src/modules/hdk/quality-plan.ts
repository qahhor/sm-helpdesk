import type { Locale } from '@/i18n/locales';
import { findInText } from './checks';
import { FORBIDDEN_TEXT_CHARS, stripInvisible, TEXT_NODE_MAX } from './doc-rules';
import type { SolutionDoc } from './doc-schema';
import { type GlossaryTerm, glossaryInDoc, matchGlossary } from './glossary-match';
import type { QualityKind } from './pref';

// План проверки качества Claude (веха K5, поток В, задача 8; KB-10, K-T7; критерий 18.14 "Замечания AI привязаны к
// блокам"; решения 13 и 14 плана K5; перечень 14.3 с решением владельца 0245). Чистые функции без базы: их берут
// задача kb.quality, точки входа и панель "Замечания AI" (хеш блока считается и в браузере).
//
// - Блок проверки: заголовок (title), "Коротко" (summary) и каждый абзац с устойчивым идентификатором: абзац, заголовок,
//   абзац шага, предупреждения, совета, пункта списка и ячейки таблицы, заголовок сворачиваемого блока, подпись
//   изображения, блок кода. Текст без разметки: текст ссылки остаётся, адрес ссылки нет. Не блоки: изображение без
//   подписи и его описание для незрячих, видео, повторно используемый блок (его текст живёт в своей статье), ссылка на
//   статью.
// - Модели показываются заголовок, "Коротко" и не больше 60 блоков по порядку документа, всего не больше 20 000 знаков
//   текста. Замечание к идентификатору, которого не было в показанном, отбрасывается и считается.
// - Хеш блока: устойчивый хеш узла документа с упорядоченными ключами. Блок изменён после проверки, если хеш его узла
//   сейчас другой ("stale"); у заголовка и "Коротко" хеш текста.
// - "Применить" (решение 14): абзац, заголовок или абзац шага до 1000 знаков без отметок, ссылок, переводов строки,
//   адресов и находок проверки FR-SOL-04; предложение одной строкой без новых ссылок, адресов, чисел, контактов и
//   находок findInText.

/** Вид блока проверки: атрибут kind во входе модели. */
export const QUALITY_BLOCK_KINDS = ['title', 'summary', 'paragraph', 'heading', 'step', 'list', 'warning', 'tip', 'cell', 'details', 'caption', 'video', 'code', 'tab'] as const;
export type QualityBlockKind = (typeof QUALITY_BLOCK_KINDS)[number];

/** Блок проверки: идентификатор (title, summary или attrs.id), вид, текст без разметки, хеш узла, можно ли применить. */
export type QualityBlock = { id: string; kind: QualityBlockKind; text: string; hash: string; applicable: boolean };

/** Блоков документа во входе модели не больше (план K5, "Что уходит в модель"). */
export const QUALITY_BLOCKS_MAX = 60;
/** Знаков текста во входе модели не больше, вместе с заголовком и "Коротко". */
export const QUALITY_TEXT_MAX = 20_000;
/** Текст замечания и предложение модели (схема qualityAnswer). */
export const QUALITY_TEXT_LEN = 300;
export const QUALITY_SUGGESTION_LEN = 1000;
/** Замечаний "термин" по глоссарию в одном отчёте не больше: как замечаний модели. */
export const QUALITY_CODE_FINDINGS_MAX = 30;
/** Предел частоты: 10 проверок в час на сотрудника (решение 11 плана K5). */
export const QUALITY_HOURLY_RULE = { limit: 10, windowSec: 3600 } as const;
/**
 * Через сколько минут ждущий отчёт считается брошенным (решение 0244, I2): три попытки задачи по 300 секунд с паузами
 * укладываются в 15 минут; позже новый запрос ставит прежнему отчёту failed и проверяет заново.
 */
export const QUALITY_PENDING_STALE_MIN = 15;
/** Идентификаторы заголовка и "Коротко" в замечаниях (решение 13). */
export const QUALITY_TITLE_ID = 'title';
export const QUALITY_SUMMARY_ID = 'summary';

/** Замечание после сверки с показанными блоками: блок и его хеш на момент проверки. */
export type CheckedFinding = { blockId: string; blockHash: string; kind: QualityKind; source: 'model' | 'code'; text: string; suggestion: string | null };

/** Ответ модели в форме схемы qualityAnswer (модуль hda): здесь только поля, без зависимости от модуля. */
export type QualityAnswerLike = { findings: readonly { blockId: string; kind: QualityKind; text: string; suggestion: string | null }[] };

// --- Хеш ---

type TextLike = { type: 'text'; text: string; marks?: unknown };
const isText = (value: unknown): value is TextLike => !!value && typeof value === 'object' && (value as { type?: unknown }).type === 'text' && typeof (value as { text?: unknown }).text === 'string';

/**
 * Соседние текстовые узлы с одинаковыми отметками одним узлом, как их склеивает ProseMirror при разборе документа
 * (решение 0244, U-M4): документ, собранный сервером из нескольких кусков, и тот же абзац в редакторе дают один хеш.
 */
function mergeTexts(items: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (isText(item) && isText(last) && canonical(last.marks ?? []) === canonical(item.marks ?? [])) out[out.length - 1] = { ...last, text: last.text + item.text };
    else out.push(item);
  }
  return out;
}

/** JSON с ключами по алфавиту: узел из базы (jsonb переставляет ключи) и узел редактора дают одну строку. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${mergeTexts(value).map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** cyrb53: 53 бита, без node:crypto (хеш нужен и в браузере). Не защита: сравнение блока с самим собой. */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Хеш узла документа (или узла заголовка, "Коротко", подписи) для сравнения "блок изменён после проверки". */
export function qualityNodeHash(node: unknown): string {
  return cyrb53(canonical(node));
}

// --- Блоки ---

type DocNode = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown[]; text?: unknown; marks?: unknown[] };

/** Текст строки узлов: текстовые узлы подряд, перевод строки одним знаком; отметки не важны. */
function inlineText(content: readonly unknown[] | undefined): string {
  let out = '';
  for (const child of content ?? []) {
    const node = child as DocNode;
    if (node.type === 'hardBreak') out += '\n';
    else if (node.type === 'text' && typeof node.text === 'string') out += node.text;
  }
  return out;
}

/** Только текст без отметок и переводов строки: такой абзац можно заменить предложением целиком. */
const plainInline = (content: readonly unknown[] | undefined) => (content ?? []).every((child) => (child as DocNode).type === 'text' && !((child as DocNode).marks?.length ?? 0));

/** Адреса в тексте: ссылка, почта, голый домен (как в сверке перевода). */
const ADDRESS = [
  /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/iu,
  // Части ограничены длиной (решение 0480, R1): текст блока до 20 000 знаков.
  /[\p{L}\p{N}._%+-]{1,64} ?@ ?[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,126}\.\p{L}{2,63}/u,
  /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?![\p{L}\p{N}_-])/iu,
];
const hasAddress = (text: string) => ADDRESS.some((regex) => regex.test(text));
const NUMBER = /\d{1,3}(?:[   ,.]\d{3})+(?!\d)|\d+/g;
const numbersOf = (text: string) => (text.match(NUMBER) ?? []).map((n) => n.replace(/\D/g, ''));
/** Метки очистки входа модели: в предложении они значат вырезанный текст, а не текст статьи. */
const REDACTION_LABEL = /\[(?:email|phone|contact|ссылка|link)\]/iu;

const APPLICABLE_KINDS: ReadonlySet<QualityBlockKind> = new Set(['paragraph', 'heading', 'step']);

function block(id: string, kind: QualityBlockKind, text: string, node: unknown, plain: boolean): QualityBlock {
  // Длина первой: блок длиннее предела предложения заменить нельзя, а поиск находок на длинном тексте дорогой.
  const applicable =
    plain && APPLICABLE_KINDS.has(kind) && text.trim() !== '' && text.length <= QUALITY_SUGGESTION_LEN && !/[\n\r]/.test(text) && !hasAddress(text) && findInText(text).length === 0;
  return { id, kind, text, hash: qualityNodeHash(node), applicable };
}

/** Узел заголовка и "Коротко" для хеша: только текст. */
const titleNode = (text: string) => ({ type: QUALITY_TITLE_ID, text });
const summaryNode = (text: string) => ({ type: QUALITY_SUMMARY_ID, text });

/** Все блоки проверки документа по порядку, без пределов: заголовок, "Коротко", затем блоки документа. */
export function qualityBlocksOf(input: { title: string; summary: string; doc: SolutionDoc }): QualityBlock[] {
  const out: QualityBlock[] = [block(QUALITY_TITLE_ID, 'title', input.title, titleNode(input.title), false), block(QUALITY_SUMMARY_ID, 'summary', input.summary, summaryNode(input.summary), false)];
  const walk = (value: unknown, container: QualityBlockKind) => {
    if (!value || typeof value !== 'object') return;
    const node = value as DocNode;
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : null;
    switch (node.type) {
      case 'paragraph': {
        const text = inlineText(node.content);
        if (id && text.trim() !== '') out.push(block(id, container, text, node, plainInline(node.content)));
        return;
      }
      case 'heading': {
        const text = inlineText(node.content);
        if (id && text.trim() !== '') out.push(block(id, 'heading', text, node, plainInline(node.content)));
        return;
      }
      case 'codeBlock': {
        const text = inlineText(node.content);
        if (id && text.trim() !== '') out.push(block(id, 'code', text, node, false));
        return;
      }
      case 'image': {
        const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption : '';
        if (id && caption.trim() !== '') out.push(block(id, 'caption', caption, { type: 'caption', id, caption }, false));
        return;
      }
      // Название видео это видимый текст статьи (решение владельца 0245, п. 3): уходит, как подпись изображения;
      // поставщик и код видео нет. Повторно используемый блок и ссылка на статью в модель не уходят.
      case 'video': {
        const title = typeof node.attrs?.title === 'string' ? node.attrs.title : '';
        if (id && title.trim() !== '') out.push(block(id, 'video', title, { type: 'video', id, title }, false));
        return;
      }
      case 'reusableBlock':
      case 'articleLink':
        return;
      case 'details': {
        const [summary, ...rest] = node.content ?? [];
        const text = inlineText((summary as DocNode | undefined)?.content);
        if (id && text.trim() !== '') out.push(block(id, 'details', text, { type: 'details', id, summary }, false));
        rest.forEach((child) => walk(child, 'paragraph'));
        return;
      }
      // EXT1-4b (решение 0345): название вкладки своим блоком, содержимое вкладок и колонок как обычный текст.
      case 'tab': {
        const [title, ...rest] = node.content ?? [];
        const text = inlineText((title as DocNode | undefined)?.content);
        if (id && text.trim() !== '') out.push(block(id, 'tab', text, { type: 'tab', id, title }, false));
        rest.forEach((child) => walk(child, 'paragraph'));
        return;
      }
      case 'column':
        (node.content ?? []).forEach((child) => walk(child, 'paragraph'));
        return;
      case 'step':
        (node.content ?? []).forEach((child) => walk(child, 'step'));
        return;
      case 'callout':
        (node.content ?? []).forEach((child) => walk(child, node.attrs?.tone === 'warning' ? 'warning' : 'tip'));
        return;
      case 'bulletList':
      case 'orderedList':
        (node.content ?? []).forEach((child) => walk(child, 'list'));
        return;
      case 'table':
        (node.content ?? []).forEach((child) => walk(child, 'cell'));
        return;
      default:
        (node.content ?? []).forEach((child) => walk(child, container));
    }
  };
  input.doc.blocks.forEach((child) => walk(child, 'paragraph'));
  return out;
}

/**
 * Блоки, которые видит модель: заголовок и "Коротко" всегда, затем блоки документа по порядку, пока их не больше 60 и
 * текста всего не больше 20 000 знаков. Блок, который не помещается, и все после него не показываются.
 */
export function buildQualityBlocks(input: { title: string; summary: string; doc: SolutionDoc }): QualityBlock[] {
  const [title, summary, ...rest] = qualityBlocksOf(input);
  const shown: QualityBlock[] = [title!, summary!];
  let left = QUALITY_TEXT_MAX - title!.text.length - summary!.text.length;
  for (const item of rest) {
    if (shown.length - 2 >= QUALITY_BLOCKS_MAX || item.text.length > left) break;
    shown.push(item);
    left -= item.text.length;
  }
  return shown;
}

// --- Сверка ответа модели ---

/** Вход модели экранирован (escapeData модуля hda): сущности возвращаются знаками, "&" последним. */
const unescape = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const clean = (text: string, max: number) => stripInvisible(unescape(text)).trim().slice(0, max).trim();

/**
 * Сверка ответа модели с показанными блоками (решение 13): замечание к блоку, которого не было во входе, и замечание
 * без текста отбрасываются и считаются. Текст и предложение становятся простым текстом. Предложение к "Коротко" не
 * сохраняется: "Коротко" пишет только человек (решение 0209).
 */
export function checkQualityFindings(answer: QualityAnswerLike, shown: readonly QualityBlock[]): { findings: CheckedFinding[]; dropped: number } {
  const byId = new Map(shown.map((item) => [item.id, item]));
  const findings: CheckedFinding[] = [];
  let dropped = 0;
  for (const finding of answer.findings) {
    const target = byId.get(finding.blockId);
    const text = clean(finding.text, QUALITY_TEXT_LEN);
    if (!target || text === '') {
      dropped += 1;
      continue;
    }
    const suggestion = finding.suggestion === null || target.kind === 'summary' ? '' : clean(finding.suggestion, QUALITY_SUGGESTION_LEN);
    findings.push({ blockId: target.id, blockHash: target.hash, kind: finding.kind, source: 'model', text, suggestion: suggestion === '' ? null : suggestion });
  }
  return { findings, dropped };
}

/**
 * Можно ли применить предложение к блоку одним нажатием (решение 14): блок применимый, предложение одной строкой, не
 * пустое и не то же самое, без адресов, меток очистки и находок проверки FR-SOL-04, все его числа есть в блоке.
 */
/**
 * Хеш блока после "Применить" (решение 0244, U-I1): узел абзаца, заголовка или абзаца шага с тем же идентификатором и
 * атрибутами, текст которого целиком заменён простым текстом, как это делает редактор. Блока нет: null.
 */
export function appliedBlockHash(doc: SolutionDoc, blockId: string, text: string): string | null {
  let found: DocNode | null = null;
  const walk = (value: unknown) => {
    if (found || !value || typeof value !== 'object') return;
    const node = value as DocNode;
    if ((node.type === 'paragraph' || node.type === 'heading') && node.attrs?.id === blockId) {
      found = node;
      return;
    }
    (node.content ?? []).forEach(walk);
  };
  doc.blocks.forEach(walk);
  if (!found) return null;
  return qualityNodeHash({ ...(found as DocNode), content: [{ type: 'text', text }] });
}

export function suggestionAllowed(target: QualityBlock, suggestion: string): boolean {
  if (!target.applicable) return false;
  const text = suggestion.trim();
  if (text === '' || text === target.text.trim() || text.length > Math.min(QUALITY_SUGGESTION_LEN, TEXT_NODE_MAX)) return false;
  if (/[\n\r]/.test(text) || FORBIDDEN_TEXT_CHARS.test(text) || stripInvisible(text) !== text) return false;
  if (hasAddress(text) || REDACTION_LABEL.test(text) || findInText(text).length > 0) return false;
  const left = numbersOf(target.text);
  for (const number of numbersOf(text)) {
    const index = left.indexOf(number);
    if (index < 0) return false;
    left.splice(index, 1);
  }
  return true;
}

// --- Глоссарий ---

/**
 * Замечания "термин" (решение 9 плана K5, KB-40): запрещённые варианты глоссария в заголовке, "Коротко" и всём
 * документе, их находит код, а не модель. Текст замечания "«найдено» → «термин»"; предложение есть только у точной
 * формы в применимом блоке: текст блока с заменой.
 */
export function glossaryFindings(input: { blocks: readonly QualityBlock[]; doc: SolutionDoc; title: string; summary: string; locale: Locale; terms: readonly GlossaryTerm[] }): CheckedFinding[] {
  if (input.terms.length === 0) return [];
  const byId = new Map(input.blocks.map((item) => [item.id, item]));
  const termOf = new Map(input.terms.map((term) => [term.termId, term.terms[input.locale]?.trim() || null]));
  const hits = [
    ...matchGlossary(input.title, input.locale, input.terms).map((hit) => ({ ...hit, blockId: QUALITY_TITLE_ID })),
    ...matchGlossary(input.summary, input.locale, input.terms).map((hit) => ({ ...hit, blockId: QUALITY_SUMMARY_ID })),
    ...glossaryInDoc(input.doc, input.locale, input.terms),
  ];
  const out: CheckedFinding[] = [];
  for (const hit of hits) {
    const target = byId.get(hit.blockId);
    if (!target) continue;
    const term = termOf.get(hit.termId) ?? hit.replacement;
    const text = term ? `«${hit.found}» → «${term}»` : `«${hit.found}»`;
    const replaced = hit.replacement && target.applicable ? target.text.slice(0, hit.start) + hit.replacement + target.text.slice(hit.end) : null;
    const suggestion = replaced && suggestionAllowed(target, replaced) ? replaced : null;
    out.push({ blockId: target.id, blockHash: target.hash, kind: 'term', source: 'code', text: text.slice(0, QUALITY_TEXT_LEN), suggestion });
    if (out.length >= QUALITY_CODE_FINDINGS_MAX) break;
  }
  return out;
}
