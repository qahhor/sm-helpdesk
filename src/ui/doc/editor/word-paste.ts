// Вставка из Word (UX-W-11; план M5, задача 1, проверка 3). Word кладёт в буфер HTML со своими приметами:
// списки это абзацы MsoListParagraph со стилем mso-list и номером внутри условного комментария
// <![if !supportLists]>, пустые абзацы с <o:p>&nbsp;</o:p>, заголовок документа как p.MsoTitle, VML-рисунки.
// Здесь эта разметка приводится к обычному HTML: настоящие <ol>/<ul>, заголовки второго и третьего уровня,
// без пустых абзацев и служебных элементов. Остальное делает разбор ProseMirror по закрытой схеме: стили,
// цвета, шрифты, подчёркивание, ссылки и изображения вне списка допустимых до документа не доходят.
// Работает в браузере (DOMParser); разметка разбирается в отдельном неактивном документе, скрипты в нём не идут.
//
// Веха K1, задача 1 (K-T5, K-T6; план K1, решение 16): любая вставка, не только из Word и Google Docs, проходит одну
// очистку до разбора по схеме: опасные элементы и комментарии уходят, атрибуты остаются только те, что понимает схема
// редактора (адрес ссылки, объединение ячеек, начало списка), невидимые знаки и знаки направления письма убираются,
// таблица режется до 200 строк и 20 колонок, списки глубже трёх уровней поднимаются на третий. Рисунки data: вынимаются
// и уходят в загрузку через карантин (paste-images.ts), рисунки по адресу (другой сайт, file:) не вставляются и не
// скачиваются, их число видит автор. Код из Word (шрифт Courier, Consolas) становится блоком кода. Разметка самого
// редактора (копия внутри документа) сохраняет свои data-атрибуты: из неё же собираются шаги, предупреждения и
// сворачиваемые блоки; документ после вставки всё равно проверяет схема на сервере. Своей копию делает не метка
// data-pm-slice (её ставит кто угодно), а ключ копии этой страницы (internal-copy.ts; проверка K1-K2, F13).
// Содержимое xmp, noembed, noframes и plaintext браузер разбирает как текст: элементы уходят целиком (F14).

import { CODE_TEXT_MAX, isFileId, stripInvisible } from '@/modules/hdk/api/doc-rules';
import { isOwnCopy } from './internal-copy';

const WORD_SIGNS = /urn:schemas-microsoft-com:office|class=["']?Mso|mso-[a-z-]+:/i;
const ORDERED_MARKER = /^\(?(?:\d{1,3}|[a-zа-я]{1,2}|[ivxlcdm]{1,5})[.)]/i;
const DROP =
  'script, style, meta, link, title, template, iframe, frame, frameset, object, embed, applet, noscript, base, svg, math, canvas, audio, video, source, track, map, input, button, select, textarea, option, dialog, xmp, noembed, noframes, plaintext';
/** Атрибуты, которые понимает схема редактора. Остальные (стили, обработчики событий, классы) уходят. */
const KEEP_ATTRIBUTES: Record<string, readonly string[]> = { A: ['href'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan'], OL: ['start'] };
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLS = 20;
const MAX_LIST_DEPTH = 3;
// Свойство font-family само по себе, а не mso-fareast-font-family и подобные служебные свойства Word.
const MONOSPACE = /(?:^|;)\s*font-family\s*:\s*["']?(?:courier|consolas|lucida console|monaco|menlo|monospace)/i;

/** Что вставка не перенесла в документ: рисунки data: для загрузки и число отброшенных рисунков по адресу. */
export type PasteReport = { dataImages: string[]; dropped: number };

export function looksLikeWord(html: string): boolean {
  return WORD_SIGNS.test(html);
}

function styleOf(element: Element): string {
  return element.getAttribute('style') ?? '';
}

function isListParagraph(element: Element): boolean {
  return element.tagName === 'P' && (/^MsoListParagraph/i.test(element.getAttribute('class') ?? '') || /mso-list:\s*l\d/i.test(styleOf(element)));
}

/** Номер пункта ("1.", "a)", "·") и удаление его из абзаца. */
function takeMarker(paragraph: Element): string {
  let marker = '';
  // Номер внутри <![if !supportLists]> ... <![endif]>: разбор HTML делает из этих скобок комментарии.
  const nodes = [...paragraph.childNodes];
  const open = nodes.findIndex((node) => node.nodeType === 8 && /\[if !supportLists\]/i.test(node.textContent ?? ''));
  if (open >= 0) {
    const close = nodes.findIndex((node, index) => index > open && node.nodeType === 8 && /\[endif\]/i.test(node.textContent ?? ''));
    const inside = nodes.slice(open, close >= 0 ? close + 1 : open + 1);
    marker = inside.map((node) => (node.nodeType === 8 ? '' : (node.textContent ?? ''))).join('');
    inside.forEach((node) => node.parentNode?.removeChild(node));
  }
  // Запасной путь: номер в <span style="mso-list:Ignore">.
  for (const span of paragraph.querySelectorAll('span')) {
    if (!/mso-list:\s*Ignore/i.test(styleOf(span))) continue;
    marker ||= span.textContent ?? '';
    span.remove();
  }
  return marker.replace(/[\s ]+/g, ' ').trim();
}

/** Подряд идущие абзацы-пункты Word превращаются во вложенные списки. */
function convertLists(body: HTMLElement) {
  const doc = body.ownerDocument;
  for (const first of [...body.querySelectorAll('p')]) {
    if (!first.isConnected || !isListParagraph(first)) continue;
    const group: Element[] = [first];
    let next = first.nextElementSibling;
    while (next && isListParagraph(next)) {
      group.push(next);
      next = next.nextElementSibling;
    }
    const stack: { level: number; list: HTMLElement }[] = [];
    let root: HTMLElement | null = null;
    for (const paragraph of group) {
      const level = Number(/level(\d+)/i.exec(styleOf(paragraph))?.[1] ?? '1');
      const ordered = ORDERED_MARKER.test(takeMarker(paragraph));
      while (stack.length > 0 && stack.at(-1)!.level > level) stack.pop();
      if (stack.length === 0 || stack.at(-1)!.level < level) {
        const list = doc.createElement(ordered ? 'ol' : 'ul');
        const parent = stack.at(-1);
        if (parent) (parent.list.lastElementChild ?? parent.list.appendChild(doc.createElement('li'))).appendChild(list);
        else root = list;
        stack.push({ level, list });
      }
      const item = doc.createElement('li');
      const text = doc.createElement('p');
      while (paragraph.firstChild) text.appendChild(paragraph.firstChild);
      item.appendChild(text);
      stack.at(-1)!.list.appendChild(item);
    }
    first.replaceWith(root!);
    group.slice(1).forEach((paragraph) => paragraph.remove());
  }
}

function rename(element: Element, tag: string) {
  const replacement = element.ownerDocument.createElement(tag);
  while (element.firstChild) replacement.appendChild(element.firstChild);
  element.replaceWith(replacement);
}

// Google Docs (UX-W-11; план M5, задача 3) кладёт в буфер документ внутри <b style="font-weight:normal"
// id="docs-internal-guid-...">, заголовок документа как h1, вложенные списки прямо внутри списка (их разбор ProseMirror
// переносит в пункт выше), рисунки по временным адресам googleusercontent, переводы строк <br> между блоками.
const GDOCS_SIGNS = /id=["']?docs-internal-guid-/i;

export function looksLikeGoogleDocs(html: string): boolean {
  return GDOCS_SIGNS.test(html);
}

function cleanGoogleDocsBody(doc: Document, body: HTMLElement) {
  // Обёртка всего документа: снимается, её содержимое остаётся.
  body.querySelectorAll('b[id^="docs-internal-guid-"]').forEach((wrapper) => wrapper.replaceWith(...wrapper.childNodes));
  // Жирный и курсив Google Docs задаёт стилем span (font-weight:700, font-style:italic), а разбор редактора берёт
  // отметки по тегам: стиль становится тегом, сам span со стилями уходит.
  for (const span of [...body.querySelectorAll('span[style]')]) {
    const style = span.getAttribute('style') ?? '';
    let content: Node[] = [...span.childNodes];
    const wrap = (tag: string) => {
      const element = doc.createElement(tag);
      element.append(...content);
      content = [element];
    };
    if (/font-weight\s*:\s*(?:bold|[6-9]00)/i.test(style)) wrap('strong');
    if (/font-style\s*:\s*italic/i.test(style)) wrap('em');
    span.replaceWith(...content);
  }
  // Переводы строк между блоками стали бы пустыми абзацами с переносом.
  body.querySelectorAll('br').forEach((br) => {
    if (br.parentElement === body || br.classList.contains('Apple-interchange-newline')) br.remove();
  });
}

/** Заголовки по уровням решения, рисунки только файлами решения, без пустых абзацев. */
function normalizeBlocks(body: HTMLElement, removeEmpty: boolean) {
  // Заголовки: в теле решения только второй и третий уровень, первый это заголовок решения.
  body.querySelectorAll('h1').forEach((h) => rename(h, 'h2'));
  body.querySelectorAll('h4, h5, h6').forEach((h) => rename(h, 'h3'));
  // Рисунки разобраны раньше (takeImages): по адресу не вставляются, data: уходят в загрузку через карантин.
  // Пустые абзацы (у Word <o:p>&nbsp;</o:p>) не нужны: отступы задаёт портал. Копия внутри редактора их сохраняет.
  if (!removeEmpty) return;
  body.querySelectorAll('p').forEach((p) => {
    if ((p.textContent ?? '').replace(/[\s\u00a0]/g, '') === '' && !p.querySelector('img')) p.remove();
  });
}

/** Подряд идущие абзацы Word моноширинным шрифтом становятся одним блоком кода (строки через перевод строки). */
function convertCode(body: HTMLElement) {
  const isCode = (element: Element | null): element is Element => {
    if (!element || element.tagName !== 'P') return false;
    if (MONOSPACE.test(styleOf(element))) return true;
    // Весь текст абзаца набран моноширинным шрифтом: слово кодом внутри обычного абзаца блоком кода не становится.
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let any = false;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if ((node.nodeValue ?? '').replace(/[\s\u00a0]/g, '') === '') continue;
      any = true;
      let mono = false;
      for (let at = node.parentElement; at && at !== element; at = at.parentElement) if (MONOSPACE.test(styleOf(at))) mono = true;
      if (!mono) return false;
    }
    return any;
  };
  for (const first of [...body.querySelectorAll('p')]) {
    if (!first.isConnected || !isCode(first) || isCode(first.previousElementSibling)) continue;
    const lines: Element[] = [first];
    let next = first.nextElementSibling;
    while (isCode(next)) {
      lines.push(next);
      next = next.nextElementSibling;
    }
    const pre = body.ownerDocument.createElement('pre');
    pre.textContent = lines.map((line) => (line.textContent ?? '').replace(/\u00a0/g, ' ')).join('\n');
    first.replaceWith(pre);
    lines.slice(1).forEach((line) => line.remove());
  }
}

/** Изображения: свои (ссылка на файл статьи) остаются, data: уходят в загрузку, по адресу отбрасываются. */
function takeImages(body: HTMLElement, internal: boolean, report: PasteReport) {
  for (const img of [...body.querySelectorAll('img')]) {
    const src = img.getAttribute('src') ?? '';
    if (internal && isFileId(img.getAttribute('data-file-id'))) continue;
    if (/^data:image\//i.test(src.trim())) report.dataImages.push(src.trim());
    else report.dropped += 1;
    img.remove();
  }
}

/** Таблица не больше 200 строк и 20 колонок (схема документа): лишнее отрезается, а не отклоняет всю вставку. */
function limitTables(body: HTMLElement) {
  for (const table of body.querySelectorAll('table')) {
    [...table.querySelectorAll('tr')].slice(MAX_TABLE_ROWS).forEach((row) => row.remove());
    for (const row of table.querySelectorAll('tr')) [...row.children].slice(MAX_TABLE_COLS).forEach((cell) => cell.remove());
  }
}

/** Код не длиннее предела схемы: лишнее отрезается. */
function limitCode(body: HTMLElement) {
  for (const pre of body.querySelectorAll('pre')) {
    const text = pre.textContent ?? '';
    if (text.length > CODE_TEXT_MAX) pre.textContent = text.slice(0, CODE_TEXT_MAX);
  }
}

/**
 * Списки глубже трёх уровней: пункты глубже поднимаются соседними пунктами списка выше, пока не окажутся на третьем
 * уровне (пункт схемы держит один абзац и вложенные списки, поэтому абзацами внутри пункта их не сделать).
 */
function limitListDepth(body: HTMLElement) {
  const depth = (list: Element) => {
    let level = 0;
    for (let at: Element | null = list; at && at !== body; at = at.parentElement) if (at.tagName === 'UL' || at.tagName === 'OL') level += 1;
    return level;
  };
  // Сначала самые глубокие: их пункты переходят в список выше, затем он сам поднимается, если ещё глубже предела.
  const deep = [...body.querySelectorAll('ul, ol')].filter((list) => depth(list) > MAX_LIST_DEPTH).reverse();
  for (const list of deep) {
    const parentItem = list.parentElement;
    if (!parentItem || parentItem.tagName !== 'LI') {
      list.replaceWith(...list.childNodes);
      continue;
    }
    let after: Element = parentItem;
    for (const item of [...list.children]) {
      if (item.tagName !== 'LI') continue;
      after.after(item);
      after = item;
    }
    list.remove();
  }
}

function removeComments(doc: Document, body: HTMLElement) {
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((comment) => comment.parentNode?.removeChild(comment));
}

/** Невидимые знаки и знаки направления письма из всего текста вставки. */
function stripText(doc: Document, body: HTMLElement) {
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const clean = stripInvisible(node.nodeValue ?? '');
    if (clean !== node.nodeValue) node.nodeValue = clean;
  }
}

/** Атрибуты только из списка схемы; у разметки самого редактора остаются её data-атрибуты. */
function stripAttributes(body: HTMLElement, internal: boolean) {
  for (const element of body.querySelectorAll('*')) {
    const keep = KEEP_ATTRIBUTES[element.tagName] ?? [];
    for (const { name } of [...element.attributes]) {
      if (keep.includes(name)) continue;
      if (internal && name.startsWith('data-')) continue;
      element.removeAttribute(name);
    }
  }
}

function cleanWord(doc: Document, body: HTMLElement) {
  convertLists(body);
  convertCode(body);
  // Служебные элементы Word с приставкой (o:p, v:shape, w:sdt): у o:p остаётся текст, VML-рисунки уходят целиком.
  for (const element of [...body.querySelectorAll('*')]) {
    if (!element.isConnected || !element.tagName.includes(':')) continue;
    if (/^O:P$/i.test(element.tagName)) element.replaceWith(...element.childNodes);
    else element.remove();
  }
  body.querySelectorAll('p.MsoTitle').forEach((p) => rename(p, 'h2'));
  body.querySelectorAll('p.MsoSubtitle').forEach((p) => rename(p, 'h3'));
  void doc;
}

/**
 * Чистит любой вставленный HTML; Word и Google Docs дополнительно приводятся к обычной разметке. report получает
 * рисунки data: для загрузки и число отброшенных рисунков.
 */
export function cleanPastedHtml(html: string, report?: (result: PasteReport) => void): string {
  const internal = /data-pm-slice/.test(html) && isOwnCopy(html);
  const gdocs = looksLikeGoogleDocs(html);
  const word = !gdocs && looksLikeWord(html);
  const result: PasteReport = { dataImages: [], dropped: 0 };
  // Разбор в отдельном документе DOMParser: в нём не идут скрипты и не грузятся рисунки. Он наследует CSP страницы,
  // поэтому браузер сообщает о заблокированных обработчиках, стилях и <base> вставки: это отказ, а не выполнение.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const body = doc.body;
  body.querySelectorAll(DROP).forEach((element) => element.remove());
  takeImages(body, internal, result);
  if (gdocs) cleanGoogleDocsBody(doc, body);
  else if (word) cleanWord(doc, body);
  removeComments(doc, body);
  normalizeBlocks(body, !internal);
  limitTables(body);
  limitCode(body);
  limitListDepth(body);
  stripText(doc, body);
  stripAttributes(body, internal);
  report?.(result);
  return body.innerHTML;
}
