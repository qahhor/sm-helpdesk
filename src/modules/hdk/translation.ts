import { stripInvisible } from '@/modules/hdc/pref';
import { findInText } from './checks';
import { CAPTION_MAX, type SolutionDoc, TAB_TITLE_MAX, VIDEO_TITLE_MAX } from './doc-schema';

// Перевод решения (ТЗ FR-SOL-06, 18, UX-W-06, поправка 101; план M5, задача 6, решение 9). Чистые функции без базы.
//
// Перевод держится на устойчивых идентификаторах блоков: черновик перевода это копия документа оригинала с теми же
// идентификаторами, где заменён только текст. Модель получает куски текста (textSegments) и возвращает их по
// идентификаторам; адреса ссылок, изображения, разметку и порядок блоков переносит код (applySegments), модель их не
// видит и изменить не может.
//
// Перед публикацией машинного перевода код сверяет его с оригиналом (compareInvariants): ссылки, числа, число
// фрагментов в кавычках и число шагов. Расхождение не даёт публиковать машинный текст, пока сотрудник не подтвердит
// перевод. Изменившиеся блоки оригинала подсвечиваются по идентификаторам (changedBlockIds).

type Inline = { type: string; text?: string; marks?: { type: string; attrs?: { href?: string } }[] };
type Node = { type: string; attrs?: { id?: string; caption?: string | null; title?: string }; content?: unknown[] };

export type Segment = { id: string; text: string };

/** Место текста для перевода: идентификатор куска, текст и запись перевода в копию документа. */
type Slot = { id: string; text: string; set: (text: string) => void };

const isCode = (inline: Inline) => (inline.marks ?? []).some((mark) => mark.type === 'code');

/**
 * Места текста документа по порядку обхода (решение 7 плана K5): текстовые узлы абзацев и заголовков без отметки code
 * ("<блок>.<номер узла>"), подпись изображения ("<блок>.caption"), название видео ("<блок>.title") и заголовок
 * сворачиваемого блока ("<блок>.summary"). Код (блок кода и текст с отметкой code), описание изображения для незрячих,
 * повторно используемый блок и ссылка на статью не переводятся: код не переводят, остальное живёт отдельно.
 */
function textSlots(doc: SolutionDoc): Slot[] {
  const out: Slot[] = [];
  const walk = (node: Node) => {
    const id = node.attrs?.id;
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        if (!id) return;
        (node.content ?? []).forEach((child, index) => {
          const inline = child as Inline;
          if (inline.type === 'text' && inline.text && inline.text.trim() !== '' && !isCode(inline))
            out.push({ id: `${id}.${index}`, text: inline.text, set: (text) => (inline.text = text) });
        });
        return;
      case 'codeBlock':
      case 'reusableBlock':
      case 'articleLink':
        return;
      case 'image': {
        const attrs = node.attrs;
        if (id && attrs && typeof attrs.caption === 'string' && attrs.caption.trim() !== '') out.push({ id: `${id}.caption`, text: attrs.caption, set: (text) => (attrs.caption = text.slice(0, CAPTION_MAX)) });
        return;
      }
      case 'video': {
        const attrs = node.attrs;
        if (id && attrs && typeof attrs.title === 'string' && attrs.title.trim() !== '') out.push({ id: `${id}.title`, text: attrs.title, set: (text) => (attrs.title = text.slice(0, VIDEO_TITLE_MAX)) });
        return;
      }
      case 'details': {
        const [summary, ...rest] = (node.content ?? []) as Node[];
        const inline = summary?.content?.[0] as Inline | undefined;
        if (id && inline?.type === 'text' && inline.text && inline.text.trim() !== '') out.push({ id: `${id}.summary`, text: inline.text, set: (text) => (inline.text = text) });
        rest.forEach((child) => child && typeof child === 'object' && walk(child));
        return;
      }
      // EXT1-4b (решение 0345): название вкладки отдельным куском.
      case 'tab': {
        const [title, ...rest] = (node.content ?? []) as Node[];
        const inline = title?.content?.[0] as Inline | undefined;
        if (id && inline?.type === 'text' && inline.text && inline.text.trim() !== '') out.push({ id: `${id}.title`, text: inline.text, set: (text) => (inline.text = text.slice(0, TAB_TITLE_MAX)) });
        rest.forEach((child) => child && typeof child === 'object' && walk(child));
        return;
      }
      default:
        for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as Node);
    }
  };
  for (const block of doc.blocks) walk(block as unknown as Node);
  return out;
}

/** Куски текста документа для перевода (textSlots): то, что уходит в модель. */
export function textSegments(doc: SolutionDoc): Segment[] {
  return textSlots(doc).map(({ id, text }) => ({ id, text }));
}

/**
 * Текст абзацев и заголовков как есть, включая текст с отметкой code (помощник первой линии читает статью целиком;
 * так было до вехи K5).
 */
export function paragraphTexts(doc: SolutionDoc): string[] {
  const out: string[] = [];
  const walk = (node: Node) => {
    if ((node.type === 'paragraph' || node.type === 'heading') && node.attrs?.id) {
      for (const child of node.content ?? []) {
        const inline = child as Inline;
        if (inline.type === 'text' && inline.text && inline.text.trim() !== '') out.push(inline.text);
      }
      return;
    }
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as Node);
  };
  for (const block of doc.blocks) walk(block as unknown as Node);
  return out;
}

/**
 * Документ с переведёнными кусками: копия оригинала, где у каждого куска заменён только текст. Нет перевода хотя бы
 * одного куска или он пустой: null (ответ модели не принимается). Лишние идентификаторы ответа не используются.
 */
export function applySegments(doc: SolutionDoc, translated: ReadonlyMap<string, string>): SolutionDoc | null {
  const copy = structuredClone(doc);
  let complete = true;
  for (const slot of textSlots(copy)) {
    // Невидимые знаки ответа модели (знаки-теги, соединители) в документ не попадают (0057, M1s).
    const raw = translated.get(slot.id);
    const text = raw === undefined ? undefined : stripInvisible(raw).replace(/[\r\n]+/g, ' ');
    if (!text || text.trim() === '') complete = false;
    else slot.set(text);
  }
  return complete ? copy : null;
}

/** Блоки верхнего уровня, которые изменились с версии source: текст или устройство другое, или блока не было. */
export function changedBlockIds(source: SolutionDoc, current: SolutionDoc): string[] {
  const before = new Map(source.blocks.map((block) => [block.attrs.id, JSON.stringify(block)]));
  return current.blocks.filter((block) => before.get(block.attrs.id) !== JSON.stringify(block)).map((block) => block.attrs.id);
}

export const INVARIANT_KINDS = ['links', 'numbers', 'quotes', 'steps', 'data'] as const;
export type InvariantKind = (typeof INVARIANT_KINDS)[number];
/** Расхождение перевода с оригиналом: что в оригинале и что в переводе (для шагов и кавычек их число). */
export type InvariantIssue = { kind: InvariantKind; original: string[]; translation: string[] };

const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/gi;
/** Адрес почты и голый домен без схемы (evil-smartup.com): тоже ссылки, модель не должна их дописывать (0057, M2s). */
// Части адреса ограничены длиной (решение 0480, R1): текст клиента до 20 000 знаков.
const EMAIL_IN_TEXT = /[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,126}\.\p{L}{2,63}/gu;
const DOMAIN_IN_TEXT = /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?![\p{L}\p{N}_-])/giu;
/** Число; разряды через пробел, неразрывный пробел, запятую или точку (1 000, 1,000) считаются одним числом (M4m). */
const NUMBER = /\d{1,3}(?:[ \u00A0\u202F,.]\d{3})+(?!\d)|\d+/g;
const QUOTED = /«[^«»]+»|"[^"]+"|“[^“”]+”|„[^„“”]+[“”]/g;
const TRAILING = /[.,;:!?)\]]+$/;

const numbersOf = (text: string) => (text.replace(URL_IN_TEXT, ' ').match(NUMBER) ?? []).map((n) => n.replace(/\D/g, ''));

function collect(content: { title: string; doc: SolutionDoc }) {
  const texts: string[] = [content.title];
  const links: string[] = [];
  // Числа каждого шага по порядку шагов: число, переставленное в другой шаг, тоже расхождение (M4m).
  const stepNumbers: string[][] = [];
  let step = -1;
  let steps = 0;
  const walk = (node: Node) => {
    if (node.type === 'step') {
      steps += 1;
      const outer = step;
      step = stepNumbers.push([]) - 1;
      for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as Node);
      step = outer;
      return;
    }
    // Подпись изображения, название видео и заголовок сворачиваемого блока тоже текст читателя (веха K5, решение 7).
    const extra = node.type === 'image' ? node.attrs?.caption : node.type === 'video' ? node.attrs?.title : null;
    if (typeof extra === 'string' && extra !== '') {
      texts.push(extra);
      if (step >= 0) stepNumbers[step]!.push(...numbersOf(extra));
    }
    if (node.type === 'detailsSummary' || node.type === 'tabTitle') {
      texts.push((node.content ?? []).map((child) => (child as Inline).text ?? '').join(''));
      return;
    }
    if (node.type === 'paragraph' || node.type === 'heading') {
      const line: string[] = [];
      for (const child of node.content ?? []) {
        const inline = child as Inline;
        if (inline.type === 'text') line.push(inline.text ?? '');
        for (const mark of inline.marks ?? []) if (mark.type === 'link' && mark.attrs?.href) links.push(mark.attrs.href);
      }
      const text = line.join('');
      texts.push(text);
      if (step >= 0) stepNumbers[step]!.push(...numbersOf(text));
      return;
    }
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as Node);
  };
  for (const block of content.doc.blocks) walk(block as unknown as Node);
  return summarize(texts, links, stepNumbers, steps);
}

type Summary = { links: string[]; numbers: string[]; stepNumbers: string[][]; quotes: number; steps: number; findings: string[] };

/** Сводка для сверки по строкам текста: адреса в тексте, числа, кавычки, находки FR-SOL-04. links: адреса из разметки. */
function summarize(texts: readonly string[], links: string[], stepNumbers: string[][], steps: number): Summary {
  for (const text of texts) {
    for (const match of text.matchAll(URL_IN_TEXT)) links.push(match[0].replace(TRAILING, ''));
    const rest = text.replace(URL_IN_TEXT, ' ');
    for (const match of rest.matchAll(EMAIL_IN_TEXT)) links.push(match[0].toLowerCase());
    for (const match of rest.replace(EMAIL_IN_TEXT, ' ').matchAll(DOMAIN_IN_TEXT)) links.push(match[0].toLowerCase());
  }
  const numbers = texts.flatMap(numbersOf);
  const quotes = texts.reduce((sum, text) => sum + (text.match(QUOTED)?.length ?? 0), 0);
  // Находки проверки FR-SOL-04 (телефоны, почта, внутренние имена, серверы): перевод не приносит новых (M2s).
  const findings = texts.flatMap((text) => findInText(text).map((hit) => hit.text));
  return { links: links.sort(), numbers: numbers.sort(), stepNumbers: stepNumbers.map((list) => list.sort()), quotes, steps, findings };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

/** Находки перевода, которых нет в оригинале (с учётом повторов). */
function extraFindings(original: readonly string[], translation: readonly string[]): string[] {
  const left = [...original];
  return translation.filter((text) => {
    const index = left.indexOf(text);
    if (index < 0) return true;
    left.splice(index, 1);
    return false;
  });
}

/**
 * Сверка перевода с оригиналом (поправка 101): те же адреса ссылок (и голые домены, и адреса почты), те же числа (и в
 * тех же шагах), столько же фрагментов в кавычках (названия экранов и кнопок; сам текст в кавычках переводится),
 * столько же шагов и ни одной находки проверки FR-SOL-04, которой нет в оригинале. Пусто: расхождений нет.
 */
export function compareInvariants(original: { title: string; doc: SolutionDoc }, translation: { title: string; doc: SolutionDoc }): InvariantIssue[] {
  return diffSummaries(collect(original), collect(translation));
}

/**
 * Та же сверка для простого текста без разметки (план M7, решение 11: заголовок и описание идеи): адреса в тексте,
 * числа, фрагменты в кавычках и находки FR-SOL-04 по строкам; шагов у простого текста нет.
 */
export function comparePlainInvariants(original: { title: string; body: string }, translation: { title: string; body: string }): InvariantIssue[] {
  const lines = (content: { title: string; body: string }) => [content.title, ...content.body.split(/\r?\n/)];
  return diffSummaries(summarize(lines(original), [], [], 0), summarize(lines(translation), [], [], 0));
}

/** Адрес словами: "узел точка com", "узел (dot) com", "uzel nuqta uz". Домена в тексте нет, сверка ссылок его не видит. */
const SPELLED_ADDRESS = /[\p{L}\p{N}_-]{2,63}[\s([{]{1,8}(?:точка|тчк|dot|nuqta)[\s)\]}]{1,8}(?:com|net|org|ru|uz|io|info|biz|xyz|kz|su|рф|ком|ру|уз|орг)(?![\p{L}\p{N}])/giu;
/** Слова, с которых начинается адрес или контакт вне портала. */
const ADDRESS_WORDS = /(?<![\p{L}\p{N}])(?:https?|www|ftp|telegram\p{L}*|телеграм\p{L}*|whatsapp\p{L}*|ватсап\p{L}*|viber\p{L}*|вайбер\p{L}*)(?![\p{L}\p{N}])/giu;
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

export type ClientTextIssue = { kind: InvariantKind | 'length' | 'spelled_address' | 'address_words' };

/**
 * Сверка перевода текста клиента, который увидят другие организации без проверки человеком (идея; проверка на
 * AI-инъекции, волна 7, S-I3; решение 0150). К сверке простого текста добавлено:
 *   - длина перевода от половины до двух длин оригинала (у короткого текста запас 40 знаков): дописанное моделью
 *     указание или выброшенный текст не проходят;
 *   - в переводе не больше адресов словами ("точка", "dot", "nuqta" перед зоной домена), чем в оригинале;
 *   - в переводе не больше слов адреса (http, www, названия мессенджеров), чем в оригинале.
 * Расхождение: перевод получает rejected, клиенты видят оригинал.
 */
export function compareClientTextInvariants(original: { title: string; body: string }, translation: { title: string; body: string }): ClientTextIssue[] {
  const issues: ClientTextIssue[] = comparePlainInvariants(original, translation).map((issue) => ({ kind: issue.kind }));
  const text = (content: { title: string; body: string }) => `${content.title.trim()}\n${content.body.trim()}`;
  const [a, b] = [text(original), text(translation)];
  if (b.length > Math.max(a.length * 2, a.length + 40) || (a.length >= 40 && b.length < a.length / 2)) issues.push({ kind: 'length' });
  if (count(b, SPELLED_ADDRESS) > count(a, SPELLED_ADDRESS)) issues.push({ kind: 'spelled_address' });
  if (count(b, ADDRESS_WORDS) > count(a, ADDRESS_WORDS)) issues.push({ kind: 'address_words' });
  return issues;
}

function diffSummaries(a: Summary, b: Summary): InvariantIssue[] {
  const issues: InvariantIssue[] = [];
  if (!same(a.links, b.links)) issues.push({ kind: 'links', original: a.links, translation: b.links });
  if (!same(a.numbers, b.numbers)) issues.push({ kind: 'numbers', original: a.numbers, translation: b.numbers });
  else if (a.steps === b.steps && a.stepNumbers.some((list, i) => !same(list, b.stepNumbers[i] ?? []))) {
    const byStep = (lists: string[][]) => lists.map((list, i) => `${i + 1}: ${list.join(' ')}`.trim());
    issues.push({ kind: 'numbers', original: byStep(a.stepNumbers), translation: byStep(b.stepNumbers) });
  }
  if (a.quotes !== b.quotes) issues.push({ kind: 'quotes', original: [String(a.quotes)], translation: [String(b.quotes)] });
  if (a.steps !== b.steps) issues.push({ kind: 'steps', original: [String(a.steps)], translation: [String(b.steps)] });
  const extra = extraFindings(a.findings, b.findings);
  if (extra.length > 0) issues.push({ kind: 'data', original: [], translation: extra });
  return issues;
}
