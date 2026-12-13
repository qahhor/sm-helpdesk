import { Extension, mergeAttributes, Node, type Extensions, type NodeViewRenderer } from '@tiptap/core';
import Bold from '@tiptap/extension-bold';
import Code from '@tiptap/extension-code';
import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import Image from '@tiptap/extension-image';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Text from '@tiptap/extension-text';
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { CALLOUT_TONES, CAPTION_MAX, CODE_TITLE_MAX, codeLanguageOf, COLUMNS_MAX, COLUMNS_MIN, HEADING_LEVELS, ID_NODE_TYPES, isAllowedHref, isFileId, TABS_MAX, TABS_MIN } from '@/modules/hdk/api/doc-rules';
import { type GlossaryConfig, GlossaryHighlight } from './glossary-highlight';
import { InternalCopy } from './internal-copy';
import { PendingSelection } from './pending-selection';
import { ReusableBlock } from './reusable-block';
import { moveBlock } from './commands';
import { assignMissingIds, stableIdsPlugin } from './stable-ids';
import { BusyBlocks } from './coedit';

// Набор расширений Tiptap редактора решения (план M5, задача 1): ровно закрытый список блоков документа
// (src/modules/hdk/doc-rules.ts). Тот же набор строит схему в тестах модели, поэтому здесь нет React.
//
// Атрибуты каждого расширения сведены к тем, что есть в схеме документа: ширина колонок, выравнивание, target
// и rel ссылки, title и размеры изображения не хранятся. Ничего из разметки не задаёт встроенный стиль:
// политика CSP портала запрещает атрибут style (поэтому у таблицы свой renderHTML без colgroup).

type Tone = (typeof CALLOUT_TONES)[number];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    solution: {
      /** Шаг из текущего абзаца или обратно в абзац. */
      toggleStep: () => ReturnType;
      /** Предупреждение вокруг текущих блоков или обратно. */
      toggleCallout: (tone: Tone) => ReturnType;
      /** Перенос блока верхнего уровня выше или ниже. */
      moveBlock: (direction: 'up' | 'down') => ReturnType;
      /** Веха K1: блок кода из текущего абзаца или обратно. */
      toggleCodeBlock: () => ReturnType;
      /** Веха K1: сворачиваемый блок с заголовком и пустым абзацем после текущего блока. */
      insertDetails: () => ReturnType;
      /** EXT1-4b: блок из двух вкладок с пустыми названиями после текущего блока. */
      insertTabs: () => ReturnType;
      /** EXT1-4b: ещё одна вкладка после текущей (не больше TABS_MAX). */
      addTab: () => ReturnType;
      /** EXT1-4b: убрать текущую вкладку (не меньше TABS_MIN). */
      removeTab: () => ReturnType;
      /** EXT1-4b: две или три колонки после текущего блока. */
      insertColumns: (count: number) => ReturnType;
    };
  }
}

const clampSpan = (value: string | null, max: number) => Math.min(max, Math.max(1, Number.parseInt(value ?? '1', 10) || 1));

const StableIds = Extension.create({
  name: 'stableIds',
  addGlobalAttributes() {
    return [
      {
        types: [...ID_NODE_TYPES],
        attributes: {
          id: {
            default: null,
            // При разделении абзаца вторая часть получает новый идентификатор, а не копию.
            keepOnSplit: false,
            parseHTML: (element) => element.getAttribute('data-id'),
            renderHTML: (attributes) => (typeof attributes.id === 'string' ? { 'data-id': attributes.id } : {}),
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [stableIdsPlugin()];
  },
  onCreate() {
    const tr = assignMissingIds(this.editor.state);
    if (tr) this.editor.view.dispatch(tr);
  },
});

const SolutionHeading = Heading.extend({
  addAttributes() {
    return { level: { default: 2, rendered: false } };
  },
}).configure({ levels: [...HEADING_LEVELS] });

/** Адрес файла решения для показа в редакторе. Строит страница (решение 16): в документе хранится только fileId. */
export type ImageSrcResolver = (fileId: string) => string | null;

function createImage(imageSrc: ImageSrcResolver | undefined) {
  return Image.extend({
    addAttributes() {
      return {
        // Ссылка на строку hdk_article_files (план M5, решение 16), адреса в документе нет.
        fileId: {
          default: null,
          parseHTML: (element) => element.getAttribute('data-file-id'),
          renderHTML: (attributes) => {
            const fileId = typeof attributes.fileId === 'string' ? attributes.fileId : null;
            const src = fileId ? imageSrc?.(fileId) : null;
            return { 'data-file-id': fileId, ...(src ? { src } : {}) };
          },
        },
        alt: { default: null },
        // Подпись под изображением (KB-37, веха K1). В документе этапа 1 её нет: пустая подпись не сохраняется (convert.ts).
        caption: {
          default: null,
          parseHTML: (element) => element.getAttribute('data-caption')?.slice(0, CAPTION_MAX) ?? null,
          renderHTML: (attributes) => (typeof attributes.caption === 'string' && attributes.caption !== '' ? { 'data-caption': attributes.caption } : {}),
        },
        // Размеры файла (план IMP2, решение 8): ставит сервер при сохранении, редактор только хранит их в документе.
        // В разметку редактора не выводятся: картинка в редакторе по-прежнему подстраивается под ширину.
        width: { default: null, rendered: false },
        height: { default: null, rendered: false },
      };
    },
    parseHTML() {
      // Изображение из буфера без ссылки на файл решения (file://, data:, другой сайт, любой адрес) не вставляется:
      // файлы решения загружаются в хранилище портала (задача 3), в документ попадает только их идентификатор.
      // Рисунки data: из вставки вставка превращает в загрузку через карантин (paste-images.ts, веха K1).
      return [{ tag: 'img[data-file-id]', getAttrs: (element) => (isFileId(element.getAttribute('data-file-id')) ? null : false) }];
    },
  }).configure({ inline: false, allowBase64: false });
}

const SolutionLink = Link.extend({
  addAttributes() {
    return { href: { default: null, parseHTML: (element) => element.getAttribute('href') } };
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  // Ссылки только https и внутренние (план M5, задача 2). Остальные при вставке теряют ссылку, текст остаётся.
  isAllowedUri: (url) => isAllowedHref(url),
  HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
});

const SolutionOrderedList = OrderedList.extend({
  addAttributes() {
    return {
      start: { default: 1, parseHTML: (element) => clampSpan(element.getAttribute('start'), 10_000) },
    };
  },
});

const SolutionListItem = ListItem.extend({ content: 'paragraph (bulletList | orderedList)*' });

const SolutionTable = Table.extend({
  renderHTML({ HTMLAttributes }) {
    return ['table', HTMLAttributes, ['tbody', 0]];
  },
}).configure({ resizable: false, View: null, allowTableNodeSelection: false });

const cellAttributes = () => ({
  colspan: { default: 1, parseHTML: (element: HTMLElement) => clampSpan(element.getAttribute('colspan'), 20) },
  rowspan: { default: 1, parseHTML: (element: HTMLElement) => clampSpan(element.getAttribute('rowspan'), 200) },
});
const SolutionTableCell = TableCell.extend({ content: 'paragraph+', addAttributes: cellAttributes });
const SolutionTableHeader = TableHeader.extend({ content: 'paragraph+', addAttributes: cellAttributes });

const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: '(paragraph | bulletList | orderedList)+',
  defining: true,
  addAttributes() {
    return {
      tone: {
        default: 'info' satisfies Tone,
        parseHTML: (element) => (element.getAttribute('data-tone') === 'warning' ? 'warning' : 'info'),
        renderHTML: (attributes) => ({ 'data-tone': attributes.tone }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['aside', mergeAttributes({ 'data-callout': '', class: 'doc-callout' }, HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleCallout:
        (tone) =>
        ({ editor, commands }) => {
          if (editor.isActive('callout', { tone })) return commands.lift('callout');
          if (editor.isActive('callout')) return commands.updateAttributes('callout', { tone });
          return commands.wrapIn('callout', { tone });
        },
    };
  },
});

function createStep(view: NodeViewRenderer | undefined) {
  return Node.create({
    name: 'step',
    group: 'block',
    // Шаг начинается с текста, к нему прикладывается изображение (UX-W-02).
    content: 'paragraph (paragraph | image)*',
    defining: true,
    // Шаг перетаскивается за ручку (data-drag-handle в виде узла).
    draggable: true,
    parseHTML() {
      return [{ tag: 'div[data-step]' }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['div', mergeAttributes({ 'data-step': '', class: 'doc-step' }, HTMLAttributes), 0];
    },
    addNodeView() {
      return view ?? null;
    },
    addProseMirrorPlugins() {
      // Номер шага по порядку соседних шагов: атрибут вида узла, номер в документе не хранится.
      return [
        new Plugin({
          props: {
            decorations(state) {
              const decorations: Decoration[] = [];
              let number = 0;
              state.doc.forEach((node, offset) => {
                number = node.type.name === 'step' ? number + 1 : 0;
                if (number > 0) decorations.push(Decoration.node(offset, offset + node.nodeSize, { 'data-step-number': String(number) }));
              });
              return DecorationSet.create(state.doc, decorations);
            },
          },
        }),
      ];
    },
    addCommands() {
      return {
        toggleStep:
          () =>
          ({ editor, commands }) =>
            editor.isActive('step') ? commands.lift('step') : commands.wrapIn('step'),
        moveBlock:
          (direction) =>
          ({ state, dispatch }) =>
            moveBlock(direction)(state, dispatch),
      };
    },
    addKeyboardShortcuts() {
      return {
        'Alt-Shift-ArrowUp': () => this.editor.commands.moveBlock('up'),
        'Alt-Shift-ArrowDown': () => this.editor.commands.moveBlock('down'),
        // Enter в пустом последнем абзаце шага начинает следующий шаг, в пустом шаге возвращает обычный абзац.
        Enter: () =>
          this.editor.commands.command(({ state, tr, dispatch }) => {
            const { $from, empty } = state.selection;
            if (!empty || $from.depth !== 2 || $from.node(1).type.name !== 'step') return false;
            const step = $from.node(1);
            if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0 || $from.index(1) !== step.childCount - 1) return false;
            if (!dispatch) return true;
            const paragraph = state.schema.nodes.paragraph!;
            if (step.childCount === 1) {
              tr.replaceWith($from.before(1), $from.after(1), paragraph.create());
              tr.setSelection(TextSelection.create(tr.doc, $from.before(1) + 1));
            } else {
              tr.delete($from.before(2), $from.after(2));
              const at = tr.mapping.map($from.after(1));
              tr.insert(at, step.type.create(null, paragraph.create()));
              tr.setSelection(TextSelection.create(tr.doc, at + 2));
            }
            dispatch(tr.scrollIntoView());
            return true;
          }),
      };
    },
  });
}

// Веха K1, задача 1 (KB-37; план K1, решение 2): код, сворачиваемый блок, видео и ссылка на статью.

const CodeBlock = Node.create({
  name: 'codeBlock',
  group: 'block',
  // Только текст без отметок, без подсветки; переводы строки внутри текста. Язык и подпись (DOC1-1, решение 0490)
  // хранятся свойствами узла; пустые не сохраняются (convert.ts).
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          codeLanguageOf(element.getAttribute('data-language') ?? /(?:^|\s)(?:language|lang)-([\w#+-]+)/i.exec(element.querySelector('code')?.className ?? '')?.[1]),
        renderHTML: (attributes: { language?: string | null }) => (attributes.language ? { 'data-language': attributes.language } : {}),
      },
      title: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-title')?.trim().slice(0, CODE_TITLE_MAX) || null,
        renderHTML: (attributes: { title?: string | null }) => (attributes.title ? { 'data-title': attributes.title } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'pre', preserveWhitespace: 'full' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['pre', mergeAttributes({ class: 'doc-code' }, HTMLAttributes), ['code', 0]];
  },
  addCommands() {
    return {
      toggleCodeBlock:
        () =>
        ({ commands }) =>
          commands.toggleNode('codeBlock', 'paragraph'),
    };
  },
  addKeyboardShortcuts() {
    // Enter внутри кода переводит строку (newlineInCode ядра), выход из кода: Mod+Enter.
    return { 'Mod-Enter': () => this.editor.commands.exitCode() };
  },
});

const DetailsSummary = Node.create({
  name: 'detailsSummary',
  content: 'text*',
  marks: '',
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: 'div[data-details-summary]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-details-summary': '', class: 'doc-details-summary' }, HTMLAttributes), 0];
  },
});

const Details = Node.create({
  name: 'details',
  group: 'block',
  // Заголовок блока и хотя бы один блок; вложенного сворачиваемого блока нет (схема документа).
  content: 'detailsSummary (paragraph | bulletList | orderedList | step | image)+',
  defining: true,
  parseHTML() {
    // Только разметка самого редактора (копия внутри документа). Элемент <details> из вставки блоком не становится:
    // его текст остаётся абзацами (план K1, файлы задачи 1). Вставка снаружи теряет data-атрибуты (word-paste.ts).
    return [{ tag: 'div[data-details]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-details': '', class: 'doc-details' }, HTMLAttributes), 0];
  },
  addCommands() {
    return {
      insertDetails:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: 'details', content: [{ type: 'detailsSummary' }, { type: 'paragraph' }] }),
    };
  },
});

// EXT1-4b (решение 0345): вкладки и колонки. В редакторе вкладки идут одна под другой с названием над содержимым,
// колонки рядом (на узком экране одна под другой); переключение вкладок только у читателя. Содержимое: обычные блоки
// без заголовков и вложенных контейнеров, как в схеме документа (paneBody).
const PANE_BODY = '(paragraph | bulletList | orderedList | step | callout | image | table | codeBlock)+';

function createTabTitle(labels: NodeLabels | undefined) {
  return Node.create({
    name: 'tabTitle',
    content: 'text*',
    marks: '',
    defining: true,
    isolating: true,
    parseHTML() {
      return [{ tag: 'div[data-tab-title]' }];
    },
    renderHTML({ HTMLAttributes }) {
      // Подсказка пустого названия рисуется стилем (editor.css) из атрибута, в документ не попадает.
      return ['div', mergeAttributes({ 'data-tab-title': '', 'data-placeholder': labels?.tabTitle ?? '', class: 'doc-tab-title' }, HTMLAttributes), 0];
    },
  });
}

const Tab = Node.create({
  name: 'tab',
  content: `tabTitle ${PANE_BODY}`,
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: 'div[data-tab]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-tab': '', class: 'doc-tab' }, HTMLAttributes), 0];
  },
});

const emptyTab = () => ({ type: 'tab', content: [{ type: 'tabTitle' }, { type: 'paragraph' }] });

/** Позиция и узел ближайшего предка вида name вокруг выделения. */
function ancestor(state: EditorState, name: string): { pos: number; depth: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type.name === name) return { pos: $from.before(depth), depth };
  return null;
}

const Tabs = Node.create({
  name: 'tabs',
  group: 'block',
  content: `tab{${TABS_MIN},${TABS_MAX}}`,
  defining: true,
  parseHTML() {
    // Только разметка самого редактора: вкладки чужой страницы при вставке остаются текстом.
    return [{ tag: 'div[data-tabs]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-tabs': '', class: 'doc-tabs' }, HTMLAttributes), 0];
  },
  addCommands() {
    return {
      insertTabs:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: 'tabs', content: [emptyTab(), emptyTab()] }),
      addTab:
        () =>
        ({ state, tr, dispatch }) => {
          const tabs = ancestor(state, 'tabs');
          const tab = ancestor(state, 'tab');
          if (!tabs || !tab) return false;
          const node = state.doc.nodeAt(tabs.pos);
          if (!node || node.childCount >= TABS_MAX) return false;
          if (dispatch) {
            const after = tab.pos + state.doc.nodeAt(tab.pos)!.nodeSize;
            tr.insert(after, state.schema.nodeFromJSON(emptyTab()));
            tr.setSelection(TextSelection.near(tr.doc.resolve(after + 2)));
          }
          return true;
        },
      removeTab:
        () =>
        ({ state, tr, dispatch }) => {
          const tabs = ancestor(state, 'tabs');
          const tab = ancestor(state, 'tab');
          if (!tabs || !tab) return false;
          const node = state.doc.nodeAt(tabs.pos);
          if (!node || node.childCount <= TABS_MIN) return false;
          if (dispatch) {
            const size = state.doc.nodeAt(tab.pos)!.nodeSize;
            tr.delete(tab.pos, tab.pos + size);
            // Курсор в конец соседней вкладки слева (у первой вкладки в начало следующей), а не за блок вкладок.
            const first = tab.pos === tabs.pos + 1;
            tr.setSelection(first ? TextSelection.near(tr.doc.resolve(tab.pos + 1), 1) : TextSelection.near(tr.doc.resolve(tab.pos - 1), -1));
          }
          return true;
        },
    };
  },
});

const Column = Node.create({
  name: 'column',
  content: PANE_BODY,
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: 'div[data-column]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-column': '', class: 'doc-column' }, HTMLAttributes), 0];
  },
});

const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: `column{${COLUMNS_MIN},${COLUMNS_MAX}}`,
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-columns]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-columns': '', class: 'doc-columns' }, HTMLAttributes), 0];
  },
  addCommands() {
    return {
      insertColumns:
        (count) =>
        ({ commands }) => {
          const n = Math.min(COLUMNS_MAX, Math.max(COLUMNS_MIN, Math.trunc(count)));
          return commands.insertContent({ type: 'columns', content: Array.from({ length: n }, () => ({ type: 'column', content: [{ type: 'paragraph' }] })) });
        },
    };
  },
});

/** Подписи узлов без текста в документе (видео, ссылка на статью, повторно используемый блок) для показа в редакторе. */
export type NodeLabels = {
  video: string;
  articleLink: (articleNumber: number) => string;
  reusable: string;
  reusableOpen: string;
  /** EXT1-4b: подсказка пустого названия вкладки. */
  tabTitle?: string;
  /** Название блока и адрес его страницы; блок не виден: null. */
  reusableBlock: (blockId: string) => { name: string; href: string } | null;
};

function createVideo(labels: NodeLabels | undefined) {
  return Node.create({
    name: 'video',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes() {
      return { provider: { default: null }, videoId: { default: null }, title: { default: '' } };
    },
    parseHTML() {
      // Из вставки видео не создаётся: адрес разбирает только кнопка видео (src/modules/hdk/video.ts).
      return [];
    },
    renderHTML({ node }) {
      const title = typeof node.attrs.title === 'string' ? node.attrs.title : '';
      return ['div', { 'data-video': '', class: 'doc-atom' }, ['span', { class: 'doc-atom-label' }, labels?.video ?? ''], ['span', {}, title]];
    },
  });
}

function createArticleLink(labels: NodeLabels | undefined) {
  return Node.create({
    name: 'articleLink',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes() {
      return { articleNumber: { default: null } };
    },
    parseHTML() {
      // Из вставки ссылка на статью не создаётся: номер вводит автор, сервер проверяет, что статья ему видна.
      return [];
    },
    renderHTML({ node }) {
      const number = Number(node.attrs.articleNumber);
      return ['div', { 'data-article-link': '', class: 'doc-atom' }, ['span', {}, labels ? labels.articleLink(number) : String(number)]];
    },
  });
}

function createReusableBlock(labels: NodeLabels | undefined) {
  // Узел потока Г (reusable-block.ts) с заставкой: название блока и ссылка на его страницу, содержимого нет.
  return ReusableBlock.extend({
    renderHTML({ node, HTMLAttributes }) {
      const block = typeof node.attrs.blockId === 'string' ? labels?.reusableBlock(node.attrs.blockId) : null;
      const attrs = mergeAttributes({ 'data-reusable-block': '', class: 'doc-reusable-block doc-atom' }, HTMLAttributes);
      if (!block) return ['div', attrs, ['span', { class: 'doc-atom-label' }, labels?.reusable ?? '']];
      return [
        'div',
        attrs,
        ['span', { class: 'doc-atom-label' }, labels?.reusable ?? ''],
        ['span', {}, block.name],
        ['a', { href: block.href, target: '_blank', rel: 'noopener' }, labels?.reusableOpen ?? ''],
      ];
    },
  });
}

export type SolutionExtensionOptions = {
  /** Вид шага с ручкой перетаскивания (React). Без него шаг рисуется разметкой renderHTML: так в тестах модели. */
  stepView?: NodeViewRenderer;
  /** Адрес файла для показа изображения. Без него изображение рисуется без адреса: так в тестах модели. */
  imageSrc?: ImageSrcResolver;
  /** Веха K1: подписи узлов без текста. Без них узлы рисуются без подписей: так в тестах модели. */
  nodeLabels?: NodeLabels;
  /** Веха K1: дополнительные расширения редактора (команда "/"). */
  extra?: Extensions;
  /** Веха K5: глоссарий для подсветки терминов (UX-W-15). Без него подсветки нет, глоссарий можно задать метой позже. */
  glossary?: GlossaryConfig;
};

// Подсветка находок проверки FR-SOL-04 (план M5, задача 4): блоки с находками получают класс doc-finding.
// Список идентификаторов приходит от страницы метой транзакции, документ при этом не меняется.
export const findingsKey = new PluginKey<ReadonlySet<string>>('solutionFindings');

const Findings = Extension.create({
  name: 'solutionFindings',
  addProseMirrorPlugins() {
    return [
      new Plugin<ReadonlySet<string>>({
        key: findingsKey,
        state: {
          init: () => new Set<string>(),
          apply: (tr, value) => (tr.getMeta(findingsKey) as ReadonlySet<string> | undefined) ?? value,
        },
        props: {
          decorations(state: EditorState) {
            const ids = findingsKey.getState(state);
            if (!ids || ids.size === 0) return null;
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (typeof node.attrs.id === 'string' && ids.has(node.attrs.id)) decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'doc-finding' }));
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

export function createSolutionExtensions(options: SolutionExtensionOptions = {}): Extensions {
  return [
    Document,
    Text,
    Paragraph,
    SolutionHeading,
    HardBreak,
    Bold,
    Italic,
    Code,
    SolutionLink,
    BulletList,
    SolutionOrderedList,
    SolutionListItem,
    ListKeymap,
    createStep(options.stepView),
    Callout,
    createImage(options.imageSrc),
    SolutionTable,
    TableRow,
    SolutionTableCell,
    SolutionTableHeader,
    // Веха K1, задача 6: узел повторно используемого блока (поток Г) с заставкой (поток А, задача 1).
    createReusableBlock(options.nodeLabels),
    // Веха K1, задача 1: полный набор блоков KB-37.
    CodeBlock,
    Details,
    DetailsSummary,
    // EXT1-4b: вкладки и колонки.
    Tabs,
    Tab,
    createTabTitle(options.nodeLabels),
    Columns,
    Column,
    createVideo(options.nodeLabels),
    createArticleLink(options.nodeLabels),
    ...(options.extra ?? []),
    // Своя копия внутри редактора: ключ копии и перенос узлов без текста (проверка K1-K2, F11 и F13).
    InternalCopy,
    StableIds,
    Findings,
    // EXT1-4c: блоки, занятые другими авторами, не меняются.
    BusyBlocks,
    // Веха K5, поток Б, задача 6: подсветка терминов не по глоссарию поверх текста (документ не меняется).
    GlossaryHighlight.configure(options.glossary ?? { terms: [], locale: 'ru' }),
    // Клавиша сразу после щелчка правит место щелчка, а не прежнее место курсора.
    PendingSelection,
    UndoRedo,
    Dropcursor,
    Gapcursor,
  ];
}
