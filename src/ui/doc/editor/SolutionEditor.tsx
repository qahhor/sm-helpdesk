'use client';

import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, useEditorState, type Editor, type UseEditorOptions } from '@tiptap/react';
import {
  ArrowDown,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenVerticalEnd,
  Braces,
  Bold,
  Blocks,
  ChevronDown,
  ChevronsDownUp,
  Code,
  Columns2,
  FileCode,
  FileText,
  Footprints,
  GripVertical,
  Heading2,
  Heading3,
  ImagePlus,
  Info,
  Italic,
  Link,
  List,
  ListOrdered,
  Minus,
  PanelsTopLeft,
  Pilcrow,
  Plus,
  Redo2,
  Subtitles,
  Table,
  Trash2,
  TriangleAlert,
  Undo2,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Locale } from '@/i18n/locales';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import type { GlossaryTerm } from '@/modules/hdk/api/glossary-rules';
import { ARTICLE_LINK_MAX, CAPTION_MAX, CODE_LANGUAGES, CODE_TITLE_MAX, codeLanguageOf, docMeasures, isAllowedHref, parseVideoUrl, stripInvisible, VIDEO_PROVIDERS } from '@/modules/hdk/api/doc-rules';
import { cn } from '@/ui/cn';
import type { EditorBlockLabels } from './block-labels';
import { BlockHandle } from './block-handle';
import { fromEditorJson, toEditorJson } from './convert';
import { currentTopBlockId, REMOTE_META, replaceDocRemote, setBusyBlocks } from './coedit';
import { createSolutionExtensions, findingsKey, type ImageSrcResolver, type NodeLabels } from './extensions';
import { type GlossaryCursorHit, glossaryHitAt, glossarySignature, replaceGlossaryHit, setGlossary } from './glossary-highlight';
import { pasteMarkdown } from './markdown-paste';
import { pasteLimits } from './paste-limits';
import { planPastedImages } from './paste-images';
import { SlashMenu } from './SlashMenu';
import { type SlashItem, SlashMenuExtension } from './slash-menu';
import { cleanPastedHtml, type PasteReport } from './word-paste';
import './editor.css';

// Редактор решения на Tiptap (план M5, задача 1: проба). Блоки только из закрытого списка, панель своя,
// из компонентов портала. Панель инструментов по образцу WAI-ARIA toolbar: одна остановка Tab, внутри
// стрелки, Home и End. Перетаскивание шагов дублируется переносом с клавиатуры (Alt+Shift+стрелка).
// Страницы клиента редактор не подключают никогда (проверяют линтер и tests/e2e/editor-isolation.spec.ts).
//
// Веха K1, задача 1 (KB-37, UX-W-13, KB-59; план K1, решения 16 и 17): кнопки и команда "/" для полного набора блоков,
// подпись изображения, пределы документа при вставке, рисунки data: из вставки в загрузку через карантин страницы.
//
// Веха K5, поток Б, задача 6 (UX-W-15; решение 9 плана K5): термины не по глоссарию подсвечены (glossary-highlight.ts).
// Курсор на подсвеченном слове показывает под панелью подсказку: термин, пояснение и "Заменить" одним нажатием у точной
// формы; у формы с окончанием замены нет, автор правит слово сам.

export type SolutionEditorLabels = {
  area: string;
  toolbar: string;
  bold: string;
  italic: string;
  code: string;
  link: string;
  linkPrompt: string;
  heading2: string;
  heading3: string;
  paragraph: string;
  bulletList: string;
  orderedList: string;
  step: string;
  calloutWarning: string;
  calloutInfo: string;
  image: string;
  table: string;
  addRow: string;
  addColumn: string;
  deleteTable: string;
  moveUp: string;
  moveDown: string;
  undo: string;
  redo: string;
  /** "Ещё": остальные кнопки панели. */
  more: string;
  /** Веха K1, задача 1: подписи новых блоков, команды "/" и вставки. Без них новых кнопок и команды "/" нет. */
  blocks?: EditorBlockLabels;
};

function StepView() {
  return (
    <NodeViewWrapper className="doc-step" data-step="">
      {/* Ручка только для мыши: с клавиатуры шаг переносится кнопками панели и сочетанием клавиш. */}
      <span className="doc-step-handle" contentEditable={false} draggable data-drag-handle="" aria-hidden="true">
        <GripVertical className="size-4" />
      </span>
      <NodeViewContent className="doc-step-body" />
    </NodeViewWrapper>
  );
}

type Tool = { key: string; label: string; icon: LucideIcon; run: (editor: Editor) => void; active?: (editor: Editor) => boolean; enabled?: (editor: Editor) => boolean };
type ToolSpec = Omit<Tool, 'label'> & { key: Exclude<keyof SolutionEditorLabels, 'blocks'> };

/**
 * Панель (план HDK3, У8): эти кнопки видны всегда, остальные под "Ещё". Кнопки таблицы, вкладок, подписи и языка кода
 * появляются сами, когда курсор стоит в таком блоке, и в "Ещё" не лежат.
 */
const PRIMARY_TOOLS = new Set(['bold', 'italic', 'link', 'heading2', 'bulletList', 'orderedList', 'step', 'image', 'table', 'undo']);
const CONTEXT_TOOLS = new Set(['addRow', 'addColumn', 'deleteTable', 'addTab', 'removeTab', 'caption', 'codeSettings']);
const MORE_KEY = 'hub:editor-tools';
const moreOpen = () => {
  try {
    return localStorage.getItem(MORE_KEY) === 'open';
  } catch {
    return false;
  }
};

type ImageSource = { fileId: string; alt: string } | (() => Promise<{ fileId: string; alt: string } | null>);

/** Изображение в текущее место: файл решения уже загружен и проверен. */
function insertImageNode(editor: Editor, image: { fileId: string; alt: string }) {
  editor.chain().focus().insertContent({ type: 'image', attrs: { fileId: image.fileId, alt: image.alt } }).run();
}

/** Повторно используемый блок, выбранный автором (окно выбора страницы, ReusablePicker). */
export type PickedReusable = { blockId: string; name: string };

type BlockActions = {
  image: (editor: Editor) => void;
  video: (editor: Editor) => void;
  articleLink: (editor: Editor) => void;
  reusable: ((editor: Editor) => void) | null;
  caption: (editor: Editor) => void;
  codeSettings: (editor: Editor) => void;
};

function stageOneTools(labels: SolutionEditorLabels, actions: BlockActions): Tool[][] {
  const specs: ToolSpec[][] = [
    [
      { key: 'bold', icon: Bold, run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
      { key: 'italic', icon: Italic, run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
      { key: 'code', icon: Code, run: (e) => e.chain().focus().toggleCode().run(), active: (e) => e.isActive('code') },
      {
        key: 'link',
        icon: Link,
        active: (e) => e.isActive('link'),
        run: (e) => {
          const href = window.prompt(labels.linkPrompt, e.getAttributes('link').href ?? 'https://')?.trim();
          if (href === undefined) return;
          if (href === '') e.chain().focus().extendMarkRange('link').unsetLink().run();
          else if (isAllowedHref(href)) e.chain().focus().extendMarkRange('link').setLink({ href }).run();
        },
      },
    ],
    [
      { key: 'paragraph', icon: Pilcrow, run: (e) => e.chain().focus().setParagraph().run(), active: (e) => e.isActive('paragraph') && !e.isActive('step') },
      { key: 'heading2', icon: Heading2, run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), active: (e) => e.isActive('heading', { level: 2 }) },
      { key: 'heading3', icon: Heading3, run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(), active: (e) => e.isActive('heading', { level: 3 }) },
      { key: 'bulletList', icon: List, run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
      { key: 'orderedList', icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
    ],
    [
      { key: 'step', icon: Footprints, run: (e) => e.chain().focus().toggleStep().run(), active: (e) => e.isActive('step') },
      { key: 'calloutWarning', icon: TriangleAlert, run: (e) => e.chain().focus().toggleCallout('warning').run(), active: (e) => e.isActive('callout', { tone: 'warning' }) },
      { key: 'calloutInfo', icon: Info, run: (e) => e.chain().focus().toggleCallout('info').run(), active: (e) => e.isActive('callout', { tone: 'info' }) },
      { key: 'image', icon: ImagePlus, run: actions.image },
    ],
    [
      { key: 'table', icon: Table, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run(), enabled: (e) => !e.isActive('table') },
      { key: 'addRow', icon: BetweenHorizontalEnd, run: (e) => e.chain().focus().addRowAfter().run(), enabled: (e) => e.isActive('table') },
      { key: 'addColumn', icon: BetweenVerticalEnd, run: (e) => e.chain().focus().addColumnAfter().run(), enabled: (e) => e.isActive('table') },
      { key: 'deleteTable', icon: Trash2, run: (e) => e.chain().focus().deleteTable().run(), enabled: (e) => e.isActive('table') },
    ],
    [
      { key: 'moveUp', icon: ArrowUp, run: (e) => e.chain().focus().moveBlock('up').run(), enabled: (e) => e.can().moveBlock('up') },
      { key: 'moveDown', icon: ArrowDown, run: (e) => e.chain().focus().moveBlock('down').run(), enabled: (e) => e.can().moveBlock('down') },
      { key: 'undo', icon: Undo2, run: (e) => e.chain().focus().undo().run(), enabled: (e) => e.can().undo() },
      { key: 'redo', icon: Redo2, run: (e) => e.chain().focus().redo().run(), enabled: (e) => e.can().redo() },
    ],
  ];
  return specs.map((group) => group.map((tool) => ({ ...tool, label: labels[tool.key] })));
}

/** Курсор внутри вкладок, колонок или сворачиваемого блока: туда новый контейнер не вставляется. */
const inContainer = (e: Editor) => e.isActive('tabs') || e.isActive('columns') || e.isActive('details');

/** Кнопки новых блоков K1 (KB-37): код, сворачиваемый блок, видео, ссылка на статью, повторно используемый блок, подпись. */
function blockTools(labels: EditorBlockLabels, actions: BlockActions): Tool[] {
  const tools: Tool[] = [
    { key: 'codeBlock', label: labels.codeBlock, icon: FileCode, run: (e) => e.chain().focus().toggleCodeBlock().run(), active: (e) => e.isActive('codeBlock') },
    { key: 'details', label: labels.details, icon: ChevronsDownUp, run: (e) => e.chain().focus().insertDetails().run(), enabled: (e) => !e.isActive('details') },
    // EXT1-4b (решение 0345): вкладки и колонки только на верхнем уровне, без вложения друг в друга.
    { key: 'tabs', label: labels.tabs, icon: PanelsTopLeft, run: (e) => e.chain().focus().insertTabs().run(), enabled: (e) => !inContainer(e) },
    { key: 'addTab', label: labels.addTab, icon: Plus, run: (e) => e.chain().focus().addTab().run(), enabled: (e) => e.can().addTab() },
    { key: 'removeTab', label: labels.removeTab, icon: Minus, run: (e) => e.chain().focus().removeTab().run(), enabled: (e) => e.can().removeTab() },
    { key: 'columns', label: labels.columns, icon: Columns2, run: (e) => e.chain().focus().insertColumns(2).run(), enabled: (e) => !inContainer(e) },
  ];
  // Видео с утверждённых сайтов (VIDEO_PROVIDERS: YouTube и Vimeo, решение владельца 0220, пункт 3).
  if (VIDEO_PROVIDERS.length > 0) tools.push({ key: 'video', label: labels.video, icon: Video, run: actions.video });
  tools.push({ key: 'articleLink', label: labels.articleLink, icon: FileText, run: actions.articleLink });
  if (actions.reusable) tools.push({ key: 'reusableBlock', label: labels.reusableBlock, icon: Blocks, run: actions.reusable });
  tools.push({ key: 'caption', label: labels.caption, icon: Subtitles, run: actions.caption, enabled: (e) => e.isActive('image') });
  tools.push({ key: 'codeSettings', label: labels.codeSettings, icon: Braces, run: actions.codeSettings, enabled: (e) => e.isActive('codeBlock') });
  return tools;
}

/** Пункты команды "/" (UX-W-13; план K1, решение 17): блоки KB-37 в порядке плана, затем заголовки и списки. */
function slashItems(labels: SolutionEditorLabels, blocks: EditorBlockLabels, actions: BlockActions): SlashItem[] {
  const items: (SlashItem | null)[] = [
    { key: 'step', node: 'step', label: labels.step, keywords: blocks.keywords.step, run: (e) => e.chain().focus().toggleStep().run() },
    { key: 'calloutWarning', node: 'callout', label: labels.calloutWarning, keywords: blocks.keywords.calloutWarning, run: (e) => e.chain().focus().toggleCallout('warning').run() },
    { key: 'calloutInfo', node: 'callout', label: labels.calloutInfo, keywords: blocks.keywords.calloutInfo, run: (e) => e.chain().focus().toggleCallout('info').run() },
    { key: 'table', node: 'table', label: labels.table, keywords: blocks.keywords.table, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run() },
    { key: 'image', node: 'image', label: labels.image, keywords: blocks.keywords.image, run: actions.image },
    VIDEO_PROVIDERS.length > 0 ? { key: 'video', node: 'video', label: blocks.video, keywords: blocks.keywords.video, run: actions.video } : null,
    { key: 'codeBlock', node: 'codeBlock', label: blocks.codeBlock, keywords: blocks.keywords.codeBlock, run: (e) => e.chain().focus().toggleCodeBlock().run() },
    { key: 'details', node: 'details', label: blocks.details, keywords: blocks.keywords.details, run: (e) => e.chain().focus().insertDetails().run() },
    { key: 'tabs', node: 'tabs', label: blocks.tabs, keywords: blocks.keywords.tabs, run: (e) => e.chain().focus().insertTabs().run() },
    { key: 'columns', node: 'columns', label: blocks.columns, keywords: blocks.keywords.columns, run: (e) => e.chain().focus().insertColumns(2).run() },
    { key: 'articleLink', node: 'articleLink', label: blocks.articleLink, keywords: blocks.keywords.articleLink, run: actions.articleLink },
    actions.reusable ? { key: 'reusableBlock', node: 'reusableBlock', label: blocks.reusableBlock, keywords: blocks.keywords.reusableBlock, run: actions.reusable } : null,
    { key: 'heading2', node: 'heading', label: labels.heading2, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
    { key: 'heading3', node: 'heading', label: labels.heading3, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
    { key: 'bulletList', node: 'bulletList', label: labels.bulletList, run: (e) => e.chain().focus().toggleBulletList().run() },
    { key: 'orderedList', node: 'orderedList', label: labels.orderedList, run: (e) => e.chain().focus().toggleOrderedList().run() },
  ];
  return items.filter((item): item is SlashItem => item !== null);
}

function Toolbar({ editor, labels, groups }: { editor: Editor; labels: SolutionEditorLabels; groups: Tool[][] }) {
  // Набор кнопок может смениться (подписи, выбор блока): состояние считается по ключам, а не по функциям.
  // Редактор живёт только в браузере (immediatelyRender: false), поэтому выбор автора читается сразу.
  const [open, setOpen] = useState(moreOpen);
  const all = groups.flat();
  const contexts = useEditorState({ editor, selector: ({ editor: e }) => all.filter((tool) => CONTEXT_TOOLS.has(tool.key) && tool.enabled?.(e)).map((tool) => tool.key).join(' ') });
  const shown = groups.map((group) => group.filter((tool) => (CONTEXT_TOOLS.has(tool.key) ? contexts?.split(' ').includes(tool.key) : open || PRIMARY_TOOLS.has(tool.key)))).filter((group) => group.length > 0);
  const flat = shown.flat();
  const keys = flat.map((tool) => tool.key).join(' ');
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(MORE_KEY, open ? '' : 'open');
    } catch {
      // Хранилище закрыто: выбор действует до закрытия страницы.
    }
  };
  const [focusIndex, setFocusIndex] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // Состояние кнопок пересчитывается при каждой правке и смене выделения.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ keys, state: flat.map((tool) => ({ active: tool.active?.(e) ?? false, enabled: tool.enabled?.(e) ?? true })) }),
    equalityFn: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })?.state;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowRight: focusIndex + 1, ArrowLeft: focusIndex - 1, Home: 0, End: flat.length };
    if (!(event.key in moves)) return;
    event.preventDefault();
    // Последняя остановка это "Ещё".
    const next = (moves[event.key]! + flat.length + 1) % (flat.length + 1);
    setFocusIndex(next);
    refs.current[next]?.focus();
  };

  const offsets = shown.map((_, g) => shown.slice(0, g).reduce((sum, group) => sum + group.length, 0));
  // Набор кнопок сменился под фокусом: остановка Tab остаётся на существующей кнопке.
  const stop = Math.min(focusIndex, flat.length);
  return (
    <div role="toolbar" aria-label={labels.toolbar} aria-orientation="horizontal" onKeyDown={onKeyDown} className="flex flex-wrap items-center gap-1 border-b border-border p-2">
      {shown.map((group, g) => (
        <div key={g} role="group" className="flex flex-wrap items-center gap-1 pe-2 not-last:border-e not-last:border-border">
          {group.map((tool, t) => {
            const i = offsets[g]! + t;
            const { active, enabled } = state?.[i] ?? { active: false, enabled: true };
            const Icon = tool.icon;
            return (
              <button
                key={tool.key}
                ref={(element) => {
                  refs.current[i] = element;
                }}
                type="button"
                tabIndex={i === stop ? 0 : -1}
                aria-label={tool.label}
                title={tool.label}
                aria-pressed={tool.active ? active : undefined}
                disabled={!enabled}
                onFocus={() => setFocusIndex(i)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => tool.run(editor)}
                className={cn(
                  'inline-flex size-control-small items-center justify-center rounded-control text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                  active && 'bg-selected text-selected-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      ))}
      <button
        ref={(element) => {
          refs.current[flat.length] = element;
        }}
        type="button"
        tabIndex={stop === flat.length ? 0 : -1}
        aria-expanded={open}
        onFocus={() => setFocusIndex(flat.length)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className="inline-flex h-control-small items-center gap-1 rounded-control px-2 text-sm text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {labels.more}
        <ChevronDown className={cn('size-4 motion-safe:transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Последнее значение для кода, который создаётся один раз и живёт дольше отрисовки (расширения редактора): значение
 * кладёт эффект после отрисовки, читают обработчики событий.
 */
function latestValue<T>(initial: T): { get: () => T; set: (next: T) => void } {
  let current = initial;
  return {
    get: () => current,
    set: (next) => {
      current = next;
    },
  };
}

const fill = (template: string, values: Record<string, string | number>) => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

/** Подписи подсказки глоссария (веха K5). Подстановки: {found} найденное слово, {term} термин. */
export type GlossaryHintLabels = {
  found: string;
  term: string;
  noTerm: string;
  replace: string;
  /** Форма слова с окончанием: замены одним нажатием нет. */
  noReplace: string;
  /** Сочетание клавиш замены в тексте (Alt+Enter, решение 0244, U-I4). */
  shortcut: string;
};

/** Глоссарий редактора (веха K5): термины с запрещёнными вариантами языка документа и подписи подсказки. */
export type EditorGlossary = { terms: readonly GlossaryTerm[]; locale: Locale; labels: GlossaryHintLabels };

/**
 * Строка подсказки к подсвеченному слову. Живая область отдельная и короткая: термин и пояснение, без найденной формы
 * слова, поэтому набор внутри слова и движение по нему не повторяют фразу (решение 0244, U-M11). Замена кнопкой или
 * Alt+Enter в тексте (U-I4).
 */
export function GlossaryHintView({ hit, labels, onReplace }: { hit: GlossaryCursorHit | null; labels: GlossaryHintLabels; onReplace: () => void }) {
  const announce = hit ? [hit.term ? fill(labels.term, { term: hit.term }) : labels.noTerm, hit.note ?? '', hit.replacement ? labels.shortcut : ''].filter(Boolean).join(' ') : '';
  return (
    <>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      {hit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning bg-warning-bg px-4 py-2 text-sm" data-testid="glossary-hint" data-term={hit.termId}>
          <span>{fill(labels.found, { found: hit.found })}</span>
          <span className="font-semibold">{hit.term ? fill(labels.term, { term: hit.term }) : labels.noTerm}</span>
          {hit.note && <span className="text-secondary-foreground">{hit.note}</span>}
          {hit.replacement ? (
            <>
              <button
                type="button"
                aria-keyshortcuts="Alt+Enter"
                onMouseDown={(event) => event.preventDefault()}
                onClick={onReplace}
                className="inline-flex h-control-small items-center rounded-control border border-input bg-card px-3 text-foreground outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring"
              >
                {fill(labels.replace, { term: hit.replacement })}
              </button>
              <span className="text-secondary-foreground">{labels.shortcut}</span>
            </>
          ) : (
            hit.term && <span className="text-secondary-foreground">{labels.noReplace}</span>
          )}
        </div>
      )}
    </>
  );
}

/** Подсказка к подсвеченному слову под курсором: термин, пояснение и замена. Кнопка не уводит курсор из текста. */
function GlossaryHint({ editor, labels }: { editor: Editor; labels: GlossaryHintLabels }) {
  const hit = useEditorState({
    editor,
    selector: ({ editor: e }) => glossaryHitAt(e.state),
    equalityFn: (a: GlossaryCursorHit | null, b: GlossaryCursorHit | null) => JSON.stringify(a) === JSON.stringify(b),
  });
  const replace = () => {
    if (!hit) return;
    const tr = replaceGlossaryHit(editor.state, hit);
    if (tr) editor.view.dispatch(tr);
    editor.commands.focus();
  };
  return <GlossaryHintView hit={hit} labels={labels} onReplace={replace} />;
}

export type SolutionEditorProps = {
  initial: SolutionDoc;
  labels: SolutionEditorLabels;
  /** Адрес файла решения для показа изображения: в документе хранится только fileId (план M5, решение 16). */
  imageSrc: ImageSrcResolver;
  /**
   * Кнопка "Изображение": готовый файл (страница пробы) или выбор изображения страницей (страница решения: окно загрузки
   * и разметки снимка, задача 3; веха K1: медиатека), который отдаёт проверенный файл или null. Редактор сам окно
   * загрузки не открывает.
   */
  pickImage: ImageSource;
  /** Снимок экрана вставлен из буфера прямо в текст: страница открывает окно разметки (UX-W-03). */
  onPasteImage?: ((file: File) => void) | undefined;
  /**
   * Веха K1: рисунки data: из вставленного HTML уже файлами (PNG, JPEG, WebP до 5 МБ, в пределе 60 изображений).
   * Страница загружает их через карантин и вставляет готовые изображения. Без обработчика рисунки не вставляются.
   */
  onPasteImages?: ((files: File[]) => void) | undefined;
  /** Веха K1: выбор повторно используемого блока страницей. Без него кнопки и пункта "/" нет. */
  pickReusable?: (() => Promise<PickedReusable | null>) | undefined;
  /** Веха K1: название и страница повторно используемого блока для заставки в редакторе. */
  reusableBlock?: ((blockId: string) => { name: string; href: string } | null) | undefined;
  /** Блоки с находками проверки FR-SOL-04: подсвечиваются (задача 4). */
  findingIds?: readonly string[];
  /** Веха K5: глоссарий языка документа для подсветки терминов и подсказки с заменой. Без него подсветки нет. */
  glossary?: EditorGlossary | undefined;
  /** Готовый редактор: страница вставляет изображение после окна разметки. */
  onReady?: (api: { insertImage: (image: { fileId: string; alt: string }) => void; replaceDoc: (blocks: unknown[]) => void }) => void;
  /** EXT1-4c: блоки, занятые другими авторами: идентификатор и имя. */
  busyBlocks?: ReadonlyMap<string, string>;
  /** EXT1-4c: курсор перешёл в другой блок верхнего уровня. */
  onBlockChange?: (blockId: string | null) => void;
  /** Только чтение: редактор показывает документ без правки. */
  editable?: boolean;
  /** Документ для сохранения после каждой правки (ещё не проверен схемой). */
  onChange?: (doc: { version: 1; blocks: unknown[] }) => void;
  /** Только на странице пробы: редактор доступен браузерному тесту как window.__solutionEditor. */
  exposeForTests?: boolean;
};

export function SolutionEditor({
  initial,
  labels,
  imageSrc,
  pickImage,
  onPasteImage,
  onPasteImages,
  pickReusable,
  reusableBlock,
  findingIds,
  glossary,
  onReady,
  editable = true,
  onChange,
  exposeForTests,
  busyBlocks,
  onBlockChange,
}: SolutionEditorProps) {
  // Свойства страницы, которые читают расширения и обработчики редактора. Страница решения отрисовывается на каждую
  // правку документа и каждый раз передаёт новые функции; настройки редактора при этом одни и те же объекты (ниже), а
  // свежие свойства берутся отсюда в момент события.
  const [live] = useState(() => latestValue({ labels, imageSrc, reusableBlock, onPasteImage, onPasteImages, onChange }));
  // Блоки, выбранные в этом сеансе: заставка показывает название и до перезагрузки страницы.
  const [picked] = useState(() => new Map<string, PickedReusable>());
  const pasteReport = useRef<PasteReport | null>(null);
  /** Последнее сочетание с Shift: "вставить без оформления" не превращает Markdown в блоки. */
  const plainPaste = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    live.set({ labels, imageSrc, reusableBlock, onPasteImage, onPasteImages, onChange });
  }, [live, labels, imageSrc, reusableBlock, onPasteImage, onPasteImages, onChange]);
  const blocks = labels.blocks;

  const actions = useMemo<BlockActions>(() => {
    const at = (e: Editor) => e.state.selection.from;
    return {
      image: (e) => {
        if (typeof pickImage !== 'function') return insertImageNode(e, pickImage);
        // Выбор изображения страницей: изображение встаёт туда, где был курсор.
        const from = at(e);
        void pickImage().then((result) => {
          if (!result || e.isDestroyed) return;
          e.chain().focus(from).insertContent({ type: 'image', attrs: { fileId: result.fileId, alt: result.alt } }).run();
        });
      },
      video: (e) => {
        if (!blocks) return;
        const href = window.prompt(blocks.videoPrompt, 'https://')?.trim();
        if (!href) return;
        const parsed = parseVideoUrl(href);
        if (!parsed) return setNotice(blocks.videoInvalid);
        e.chain().focus().insertContent({ type: 'video', attrs: { ...parsed, title: '' } }).run();
      },
      articleLink: (e) => {
        if (!blocks) return;
        const value = window.prompt(blocks.articleLinkPrompt)?.trim().replace(/^№\s*/, '');
        if (!value) return;
        const number = Number(value);
        if (!Number.isInteger(number) || number < 1 || number > ARTICLE_LINK_MAX) return setNotice(blocks.articleLinkInvalid);
        e.chain().focus().insertContent({ type: 'articleLink', attrs: { articleNumber: number } }).run();
      },
      reusable: pickReusable
        ? (e) => {
            const from = at(e);
            void pickReusable().then((result) => {
              if (!result || e.isDestroyed) return;
              picked.set(result.blockId.toLowerCase(), result);
              e.chain().focus(from).insertContent({ type: 'reusableBlock', attrs: { blockId: result.blockId } }).run();
            });
          }
        : null,
      caption: (e) => {
        if (!blocks || !e.isActive('image')) return;
        const value = window.prompt(blocks.captionPrompt, e.getAttributes('image').caption ?? '');
        if (value === null) return;
        const caption = stripInvisible(value).trim().slice(0, CAPTION_MAX);
        e.chain().focus().updateAttributes('image', { caption: caption === '' ? null : caption }).run();
      },
      // DOC1-1 (решение 0490): язык из списка и подпись кода. Отмена любого вопроса ничего не меняет; пустой ответ
      // убирает значение; язык вне списка не ставится, автор видит почему.
      codeSettings: (e) => {
        if (!blocks || !e.isActive('codeBlock')) return;
        const current = e.getAttributes('codeBlock') as { language?: string | null; title?: string | null };
        const languageText = window.prompt(fill(blocks.codeLanguagePrompt, { languages: CODE_LANGUAGES.join(', ') }), current.language ?? '');
        if (languageText === null) return;
        const language = codeLanguageOf(languageText);
        if (languageText.trim() !== '' && !language) return setNotice(blocks.codeLanguageInvalid);
        const titleText = window.prompt(blocks.codeTitlePrompt, current.title ?? '');
        if (titleText === null) return;
        const title = stripInvisible(titleText).trim().slice(0, CODE_TITLE_MAX);
        e.chain().focus().updateAttributes('codeBlock', { language, title: title === '' ? null : title }).run();
      },
    };
  }, [blocks, pickImage, pickReusable, picked]);
  const items = useMemo(() => (blocks ? slashItems(labels, blocks, actions) : []), [labels, blocks, actions]);

  // Настройки редактора постоянны между отрисовками (находка 01.12.2026, решение 0222, пункт 4). useEditor сравнивает
  // расширения, content и editorProps с прежними по ссылке и при любом отличии зовёт setOptions: новые свойства вида и
  // updateState. Пока эти объекты собирались при каждой отрисовке, так было на каждое нажатие клавиши. Расширения и
  // начальный документ Tiptap читает один раз при создании редактора, поэтому они собираются один раз; подписи и
  // функции страницы расширения берут из live в момент показа узла или события.
  const [extensions] = useState(() => {
    const blockLabels = () => live.get().labels.blocks;
    const nodeLabels: NodeLabels = {
      get video() {
        return blockLabels()?.video ?? '';
      },
      articleLink: (number) => fill(blockLabels()?.articleLinkLabel ?? '{number}', { number }),
      get reusable() {
        return blockLabels()?.reusableBlock ?? '';
      },
      get reusableOpen() {
        return blockLabels()?.reusableOpen ?? '';
      },
      get tabTitle() {
        return blockLabels()?.tabTitle ?? '';
      },
      reusableBlock: (blockId) => {
        const known = live.get().reusableBlock?.(blockId);
        if (known) return known;
        const fresh = picked.get(blockId.toLowerCase());
        return fresh ? { name: fresh.name, href: '' } : null;
      },
    };
    return createSolutionExtensions({
      stepView: ReactNodeViewRenderer(StepView),
      imageSrc: (fileId) => live.get().imageSrc(fileId),
      // Без подписей блоков K1 (страница пробы этапа 1) узлы рисуются без подписей, как раньше.
      ...(blocks ? { nodeLabels } : {}),
      // Веха K5: глоссарий на момент создания; смену терминов или языка передаёт эффект ниже метой.
      ...(glossary ? { glossary: { terms: glossary.terms, locale: glossary.locale } } : {}),
      extra: [
        // Команда "/": пункты кладёт эффект ниже (setSlashItems), расширение читает их при каждом нажатии.
        SlashMenuExtension,
        // Ручка у любого блока верхнего уровня (план HDK3, А4).
        BlockHandle,
        // Пределы KB-59 и 400 блоков при вставке: вставка сверх предела не применяется, автор видит почему.
        pasteLimits(() => {
          const current = blockLabels();
          if (current) setNotice(current.pasteTooLarge);
        }),
      ],
    });
  });
  const [content] = useState(() => toEditorJson(initial));
  const area = labels.area;
  // Свойства вида меняются только вместе с подписью области; обработчики вставки читают страницу через live.
  const editorProps = useMemo<NonNullable<UseEditorOptions['editorProps']>>(
    () => ({
      attributes: { class: 'doc-editor', 'aria-label': area, 'aria-multiline': 'true', role: 'textbox' },
      transformPastedHTML: (html) =>
        cleanPastedHtml(html, (report) => {
          pasteReport.current = report;
        }),
      // Невидимые знаки и знаки направления письма уходят и из вставки обычного текста (план K1, решение 16).
      transformPastedText: (text) => stripInvisible(text),
      // Снимок экрана из буфера: файл, а не HTML. Его забирает окно разметки страницы.
      handlePaste: (view, event) => {
        const page = live.get();
        const report = pasteReport.current;
        pasteReport.current = null;
        const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'));
        if (file && page.onPasteImage) {
          page.onPasteImage(file);
          return true;
        }
        if (report && (report.dataImages.length > 0 || report.dropped > 0)) {
          const existing = docMeasures({ blocks: view.state.doc.toJSON().content ?? [] }).images;
          const plan = page.onPasteImages ? planPastedImages(report.dataImages, existing) : { files: [], refused: report.dataImages.length };
          const notInserted = report.dropped + plan.refused;
          if (plan.files.length > 0) queueMicrotask(() => live.get().onPasteImages?.(plan.files));
          if (notInserted > 0 && page.labels.blocks) setNotice(fill(page.labels.blocks.pasteDropped, { count: notInserted }));
        }
        return pasteMarkdown(view, event, plainPaste.current);
      },
      handleKeyDown: (_, event) => {
        plainPaste.current = event.shiftKey && (event.ctrlKey || event.metaKey);
        return false;
      },
    }),
    [area, live],
  );

  const editor = useEditor({
    editable,
    extensions,
    content,
    immediatelyRender: false,
    injectCSS: false,
    editorProps,
    // Чужие правки соавтора (EXT1-4c) не считаются правкой автора: их не нужно сохранять.
    onUpdate: ({ editor: e, transaction }) => {
      if (!transaction.getMeta(REMOTE_META)) live.get().onChange?.(fromEditorJson(e.getJSON()));
    },
    onSelectionUpdate: ({ editor: e }) => {
      const id = currentTopBlockId(e.state);
      if (id !== lastBlock.current) {
        lastBlock.current = id;
        blockChange.current?.(id);
      }
    },
  });

  const lastBlock = useRef<string | null>(null);
  const blockChange = useRef(onBlockChange);
  useEffect(() => {
    blockChange.current = onBlockChange;
  }, [onBlockChange]);
  const busyKeyText = busyBlocks ? [...busyBlocks].map(([id, name]) => `${id}=${name}`).join('|') : '';
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    setBusyBlocks(editor, new Map(busyKeyText ? busyKeyText.split('|').map((pair) => pair.split('=') as [string, string]) : []));
  }, [editor, busyKeyText]);

  // Смена права правки после создания редактора (блокировку взял другой сотрудник, проверка K1-K2, F5).
  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);

  const findingKey = (findingIds ?? []).join(' ');
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta(findingsKey, new Set(findingKey ? findingKey.split(' ') : [])));
  }, [editor, findingKey]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setSlashItems(items);
  }, [editor, items]);

  // Глоссарий сменился после создания редактора (другие термины или язык): оформление пересчитывается, текст тот же.
  // Сравнение по содержимому: обновление страницы приносит те же термины новым массивом (решение 0244, U-I3).
  const glossaryTerms = glossary?.terms;
  const glossaryLocale = glossary?.locale;
  const glossaryKey = useMemo(() => glossarySignature({ terms: glossaryTerms ?? [], locale: glossaryLocale ?? 'ru' }), [glossaryTerms, glossaryLocale]);
  const glossaryShown = useRef(glossaryKey);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (glossaryShown.current === glossaryKey) return;
    glossaryShown.current = glossaryKey;
    editor.view.dispatch(setGlossary(editor.state.tr, { terms: glossaryTerms ?? [], locale: glossaryLocale ?? 'ru' }));
  }, [editor, glossaryKey, glossaryTerms, glossaryLocale]);

  useEffect(() => {
    if (editor && onReady) onReady({ insertImage: (image) => insertImageNode(editor, image), replaceDoc: (blocks) => replaceDocRemote(editor, toEditorJson({ version: 1, blocks } as SolutionDoc).content ?? []) });
  }, [editor, onReady]);

  useEffect(() => {
    if (!editor || !exposeForTests) return;
    (window as unknown as { __solutionEditor?: Editor }).__solutionEditor = editor;
    return () => {
      delete (window as unknown as { __solutionEditor?: Editor }).__solutionEditor;
    };
  }, [editor, exposeForTests]);

  if (!editor) return <div className="min-h-row rounded-card border border-border bg-card" aria-busy="true" />;
  const groups = stageOneTools(labels, actions);
  if (blocks) groups.splice(3, 0, blockTools(blocks, actions));
  return (
    <div className="relative rounded-card border border-border bg-card">
      {editable && <Toolbar editor={editor} labels={labels} groups={groups} />}
      {editable && glossary && glossary.terms.length > 0 && <GlossaryHint editor={editor} labels={glossary.labels} />}
      {/* Что вставка или кнопка не перенесли в документ: объявляется экранному чтению. */}
      <p aria-live="polite" className={cn('px-4 text-sm text-secondary-foreground', notice ? 'pt-2' : 'sr-only')} data-testid="editor-notice">
        {notice}
      </p>
      <EditorContent editor={editor} />
      {editable && blocks && <SlashMenu editor={editor} items={items} labels={blocks} />}
    </div>
  );
}
