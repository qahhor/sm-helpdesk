import { Extension } from '@tiptap/core';
import type { Mark, Node as PmNode } from '@tiptap/pm/model';
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Locale } from '@/i18n/locales';
import { type GlossaryHit, type GlossaryTerm, matchGlossary } from '@/modules/hdk/api/glossary-rules';

// Подсветка терминов не по глоссарию в редакторе статьи (веха K5, поток Б, задача 6; UX-W-15; решение 9 плана K5,
// решение 0241). Оформление ProseMirror поверх текста: документ не меняется, в сохранённой статье подсветки нет.
//
// Позиции считает matchGlossary (задача 0) по тексту каждого текстового блока (абзац, заголовок, заголовок
// сворачиваемого блока), как glossaryInDoc: текст с отметкой code заменён пробелами той же длины, перевод строки одним
// знаком, поэтому знак текста блока это ровно одна позиция документа. Блок кода не ищется. Текст ссылки ищется, адрес
// ссылки и адреса внутри текста нет (их отсекает matchGlossary). После правки пересчитываются только затронутые блоки.
//
// Замена одним нажатием есть только у точной формы варианта (replacement не пуст): одна транзакция редактора, новый
// текст получает отметки, общие для всего найденного текста (ссылка, жирный), поэтому ссылка в абзаце сохраняется.
// Цвет подсветки задаёт класс doc-glossary в editor.css токенами слоя 1.

/** Находка в документе редактора: позиции документа и данные matchGlossary. */
export type GlossaryEditorHit = GlossaryHit & { from: number; to: number };
/** Находка под курсором для подсказки: термин языка документа (нет перевода: null) и пояснение. */
export type GlossaryCursorHit = GlossaryEditorHit & { term: string | null; note: string | null };
/** Глоссарий редактора: термины с запрещёнными вариантами языка документа. */
export type GlossaryConfig = { terms: readonly GlossaryTerm[]; locale: Locale };

type GlossaryState = GlossaryConfig & { decorations: DecorationSet; signature: string };

/**
 * Глоссарий по содержимому (решение 0244, U-I3): страница при каждом обновлении приносит те же термины новым массивом,
 * сравнение по ссылке пересчитывало бы подсветку всего документа раз в несколько секунд.
 */
export function glossarySignature(config: GlossaryConfig): string {
  return `${config.locale}\n${JSON.stringify(config.terms)}`;
}

export const glossaryPluginKey = new PluginKey<GlossaryState>('glossaryHighlight');

/** Текст блока для поиска: код пробелами той же длины, узел без текста (перевод строки) одним знаком на позицию. */
function blockText(node: PmNode): string {
  let out = '';
  node.forEach((child) => {
    if (child.isText) out += child.marks.some((mark) => mark.type.name === 'code') ? ' '.repeat(child.text!.length) : child.text!;
    else out += child.type.name === 'hardBreak' ? '\n' : ' '.repeat(child.nodeSize);
  });
  return out;
}

/** Находки одного текстового блока, начинающегося в позиции pos. */
function blockHits(node: PmNode, pos: number, config: GlossaryConfig): GlossaryEditorHit[] {
  if (node.type.spec.code || node.content.size === 0) return [];
  return matchGlossary(blockText(node), config.locale, config.terms).map((hit) => ({ ...hit, from: pos + 1 + hit.start, to: pos + 1 + hit.end }));
}

/** Все находки документа по порядку. Пустой глоссарий: пусто. */
export function glossaryHits(doc: PmNode, locale: Locale, terms: readonly GlossaryTerm[]): GlossaryEditorHit[] {
  if (terms.length === 0) return [];
  const out: GlossaryEditorHit[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    out.push(...blockHits(node, pos, { terms, locale }));
    return false;
  });
  return out;
}

const decorationOf = (hit: GlossaryEditorHit) =>
  Decoration.inline(hit.from, hit.to, { class: 'doc-glossary', 'data-glossary': hit.termId }, { hit: { start: hit.start, end: hit.end, termId: hit.termId, found: hit.found, replacement: hit.replacement } });

function fullSet(doc: PmNode, config: GlossaryConfig): DecorationSet {
  return DecorationSet.create(doc, glossaryHits(doc, config.locale, config.terms).map(decorationOf));
}

/**
 * Текстовые блоки нового документа, которых коснулась транзакция: позиция и узел, без повторов. Шаги отметок
 * (AddMarkStep, RemoveMarkStep) карты позиций не дают, их диапазон берётся из самого шага (решение 0244, U-M1): отметка
 * code на подсвеченном слове снимает подсветку, снятие отметки её возвращает.
 */
function touchedBlocks(tr: Transaction): { pos: number; node: PmNode }[] {
  const found = new Map<number, PmNode>();
  const size = tr.doc.content.size;
  const collect = (start: number, end: number) =>
    tr.doc.nodesBetween(Math.max(0, start - 1), Math.min(size, end + 1), (node, pos) => {
      if (!node.isTextblock) return true;
      found.set(pos, node);
      return false;
    });
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => collect(rest.map(newStart, -1), rest.map(newEnd, 1)));
    const step = tr.steps[index] as { from?: unknown; to?: unknown } | undefined;
    if (step && typeof step.from === 'number' && typeof step.to === 'number') collect(rest.map(step.from, -1), rest.map(step.to, 1));
  });
  return [...found].map(([pos, node]) => ({ pos, node }));
}

/** Плагин подсветки: состояние держит глоссарий и оформление; мета glossaryPluginKey меняет глоссарий целиком. */
export function glossaryPlugin(initial: GlossaryConfig): Plugin<GlossaryState> {
  return new Plugin<GlossaryState>({
    key: glossaryPluginKey,
    state: {
      init: (_, state) => ({ ...initial, decorations: fullSet(state.doc, initial), signature: glossarySignature(initial) }),
      apply: (tr, value) => {
        const next = tr.getMeta(glossaryPluginKey) as GlossaryConfig | undefined;
        if (next) {
          const signature = glossarySignature(next);
          // Тот же глоссарий: оформление остаётся (если документ менялся, ниже его сдвинет и пересчитает обычный путь).
          if (signature !== value.signature) return { ...next, decorations: fullSet(tr.doc, next), signature };
        }
        if (!tr.docChanged) return value;
        if (value.terms.length === 0) return value;
        let decorations = value.decorations.map(tr.mapping, tr.doc);
        for (const { pos, node } of touchedBlocks(tr)) {
          decorations = decorations.remove(decorations.find(pos, pos + node.nodeSize));
          decorations = decorations.add(tr.doc, blockHits(node, pos, value).map(decorationOf));
        }
        return { ...value, decorations };
      },
    },
    props: {
      decorations: (state) => glossaryPluginKey.getState(state)?.decorations ?? null,
    },
  });
}

/** Транзакция с новым глоссарием (страница передала другие термины или язык): документ не меняется. */
export function setGlossary(tr: Transaction, config: GlossaryConfig): Transaction {
  return tr.setMeta(glossaryPluginKey, config);
}

/** Находка под курсором (начало выделения внутри или на краю найденного слова) с термином и пояснением; нет: null. */
export function glossaryHitAt(state: EditorState): GlossaryCursorHit | null {
  const plugin = glossaryPluginKey.getState(state);
  if (!plugin) return null;
  const at = state.selection.from;
  const [decoration] = plugin.decorations.find(at, at);
  if (!decoration) return null;
  const hit = (decoration.spec as { hit: GlossaryHit }).hit;
  const term = plugin.terms.find((item) => item.termId === hit.termId);
  return { ...hit, from: decoration.from, to: decoration.to, term: term?.terms[plugin.locale] ?? null, note: term?.note ?? null };
}

/**
 * Замена найденного варианта термином одной транзакцией. Новый текст получает отметки, общие для всех текстовых узлов
 * найденного места: ссылка и жирный сохраняются (insertText с диапазоном теряет ссылку на краю, поэтому replaceWith).
 * Нет замены (форма с окончанием, термина нет на языке) или текст на месте уже другой: null.
 */
export function replaceGlossaryHit(state: EditorState, hit: Pick<GlossaryEditorHit, 'from' | 'to' | 'found' | 'replacement'>): Transaction | null {
  if (!hit.replacement || hit.from >= hit.to || hit.to > state.doc.content.size) return null;
  if (state.doc.textBetween(hit.from, hit.to) !== hit.found) return null;
  let marks: readonly Mark[] | null = null;
  state.doc.nodesBetween(hit.from, hit.to, (node) => {
    if (!node.isText) return true;
    marks = marks === null ? node.marks : marks.filter((mark) => mark.isInSet(node.marks));
    return false;
  });
  return state.tr.replaceWith(hit.from, hit.to, state.schema.text(hit.replacement, marks ?? [])).scrollIntoView();
}

/**
 * Замена слова под курсором командой ProseMirror (решение 0244, U-I4): Alt+Enter в редакторе. Кнопка подсказки стоит
 * над редактором, а в списке и таблице Shift+Tab меняет документ, а не уводит фокус: с клавиатуры замена доступна
 * только так. Нет находки под курсором или замены у неё: false, клавиша достаётся другим.
 */
export function replaceGlossaryAtCursor(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const hit = glossaryHitAt(state);
  const tr = hit ? replaceGlossaryHit(state, hit) : null;
  if (!tr) return false;
  dispatch?.(tr);
  return true;
}

export type GlossaryHighlightOptions = GlossaryConfig;

/** Расширение Tiptap: GlossaryHighlight.configure({ terms, locale }). Без терминов оформления нет. */
export const GlossaryHighlight = Extension.create<GlossaryHighlightOptions>({
  name: 'glossaryHighlight',
  addOptions() {
    return { terms: [], locale: 'ru' };
  },
  addProseMirrorPlugins() {
    return [glossaryPlugin({ terms: this.options.terms, locale: this.options.locale })];
  },
  addKeyboardShortcuts() {
    return { 'Alt-Enter': () => replaceGlossaryAtCursor(this.editor.state, (tr) => this.editor.view.dispatch(tr)) };
  },
});
