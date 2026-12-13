import { z } from 'zod';
import {
  ARTICLE_LINK_MAX,
  BLOCK_ID,
  CALLOUT_TONES,
  CAPTION_MAX,
  CODE_LANGUAGES,
  CODE_TEXT_MAX,
  CODE_TITLE_MAX,
  COLUMNS_MAX,
  COLUMNS_MIN,
  DOC_IMAGES_MAX,
  DOC_TEXT_MAX_BYTES,
  docMeasures,
  FILE_ID,
  FORBIDDEN_TEXT_CHARS,
  HEADING_LEVELS,
  ID_NODE_TYPES,
  isAllowedHref,
  MARK_TYPES,
  MAX_BLOCKS,
  stripInvisible,
  TAB_TITLE_MAX,
  TABS_MAX,
  TABS_MIN,
  TEXT_NODE_MAX,
  VIDEO_ID,
  VIDEO_PROVIDERS,
  VIDEO_TITLE_MAX,
  type VideoProvider,
} from './doc-rules';
import { type ReusableBlockNode, reusableBlockNode } from './reusable-node';

export * from './doc-rules';

// Документ решения (ТЗ 18.10, правка 2 раздела 10.6; план M5, решение 1 и задача 2).
// Источник истины: структура, а не HTML. Документ хранится как { version: 1, blocks }, где blocks это узлы
// ProseMirror в формате JSON редактора Tiptap (содержимое узла doc). Список блоков закрыт: всё, чего нет в схеме,
// отклоняется, а не пропускается. Отрисовка идёт компонентами по виду блока (src/ui/doc/DocView.tsx),
// HTML из документа не вставляется никогда.
//
// Устойчивый идентификатор (attrs.id) есть у каждого блока, в том числе у абзацев внутри шагов, списков,
// предупреждений и ячеек таблицы: на нём держатся перевод по абзацам (UX-W-06), замечания к абзацу (UX-W-14),
// проверка качества (KB-10) и выбор блоков для ответа AI (KB-46). Идентификаторы в документе не повторяются.
//
// Изображение несёт не адрес, а ссылку fileId на строку hdk_article_files (план M5, решение 16). Адрес строит страница
// по праву читателя: клиенту GET /help/a/{ref}/files/{fileId}, который отдаёт файл, только если он упомянут в видимой
// клиенту строке hdk_published (колонка file_ids, задача 4); сотруднику адрес рабочего места (задача 3). Чужой адрес,
// data: или путь к произвольному ресурсу портала в документ попасть не могут.
//
// Веха K1, задача 1 (KB-36, KB-37, KB-59; план K1, решения 1-3): видео без адреса (поставщик из перечня и его
// идентификатор), код без отметок, сворачиваемый блок с заголовком, ссылка на статью только номером, подпись
// изображения; пределы текста и изображений считает superRefine. Формат документа прежний ({ version: 1 }).
//
// EXT1-4b (решение 0345): вкладки (tabs > tab > tabTitle и блоки) и колонки (columns > column > блоки).

const MAX_TEXT = TEXT_NODE_MAX;
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLS = 20;
const MAX_LIST_DEPTH = 3;
/** Наибольшая сторона картинки в точках: та же граница, что у hdk_media (ограничение hdk_media_c9). */
const IMAGE_SIDE_MAX = 100_000;

const blockId = z.string().regex(BLOCK_ID);

const markSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('bold') }),
  z.strictObject({ type: z.literal('italic') }),
  z.strictObject({ type: z.literal('code') }),
  z.strictObject({ type: z.literal('link'), attrs: z.strictObject({ href: z.string().refine(isAllowedHref, 'ссылка вне списка допустимых') }) }),
]);

/** Текст без подмены направления письма и без NUL (план K1, решение 16): так и у вставки в обход редактора. */
const safeText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => !FORBIDDEN_TEXT_CHARS.test(text), 'недопустимый знак в тексте');

const textNode = z.strictObject({
  type: z.literal('text'),
  text: safeText(MAX_TEXT),
  marks: z
    .array(markSchema)
    .max(MARK_TYPES.length)
    .refine((marks) => new Set(marks.map((m) => m.type)).size === marks.length, 'отметка повторяется')
    .optional(),
});
const hardBreak = z.strictObject({ type: z.literal('hardBreak') });
const inline = z.array(z.discriminatedUnion('type', [textNode, hardBreak])).max(2000);

const paragraph = z.strictObject({ type: z.literal('paragraph'), attrs: z.strictObject({ id: blockId }), content: inline.optional() });
const heading = z.strictObject({
  type: z.literal('heading'),
  attrs: z.strictObject({ id: blockId, level: z.union(HEADING_LEVELS.map((level) => z.literal(level))) }),
  content: inline.optional(),
});
const image = z.strictObject({
  type: z.literal('image'),
  attrs: z.strictObject({
    id: blockId,
    fileId: z.string().regex(FILE_ID, 'ссылка на файл решения'),
    // Знаки направления письма и невидимые знаки убирает та же функция, что вставка (решение 0218, находка B5).
    alt: z
      .string()
      .overwrite(stripInvisible)
      .max(300)
      .refine((text) => !FORBIDDEN_TEXT_CHARS.test(text))
      .nullable(),
    // Подпись под изображением (KB-37, веха K1): текст на языке документа. У документов этапа 1 её нет.
    caption: z.string().max(CAPTION_MAX).refine((text) => !FORBIDDEN_TEXT_CHARS.test(text)).nullable().optional(),
    // Размеры файла в точках (план IMP2, решение 8): ставит сервер при сохранении из медиатеки (hdk_media.width,
    // height), отрисовка выводит их в <img>, чтобы место под картинку было до загрузки. У прежних документов их нет.
    width: z.int().min(1).max(IMAGE_SIDE_MAX).optional(),
    height: z.int().min(1).max(IMAGE_SIDE_MAX).optional(),
  }),
});
/** Текст без отметок: код и заголовок сворачиваемого блока. */
const plainText = (max: number) => z.strictObject({ type: z.literal('text'), text: safeText(max) });

/** Видео по списку поставщиков. Адреса в документе нет: страницу видео строит отрисовка из кода поставщика. */
export function videoNodeFor(providers: readonly VideoProvider[]) {
  return z.strictObject({
    type: z.literal('video'),
    attrs: z.strictObject({
      id: z.string().regex(BLOCK_ID),
      provider: z.string().refine((value) => (providers as readonly string[]).includes(value), 'сайт видео вне списка'),
      videoId: z.string().regex(VIDEO_ID),
      title: z.string().max(VIDEO_TITLE_MAX).refine((text) => !FORBIDDEN_TEXT_CHARS.test(text)),
    }),
  });
}
const video = videoNodeFor(VIDEO_PROVIDERS);
const codeBlock = z.strictObject({
  type: z.literal('codeBlock'),
  // DOC1-1 (решение 0490): язык из закрытого списка и подпись (имя файла, путь метода); у прежних документов их нет.
  attrs: z.strictObject({ id: blockId, language: z.enum(CODE_LANGUAGES).optional(), title: safeText(CODE_TITLE_MAX).optional() }),
  // Код это один текст без отметок, переводы строки внутри текста (план K1, решение 2).
  content: z.array(plainText(CODE_TEXT_MAX)).max(1).optional(),
});
const articleLink = z.strictObject({
  type: z.literal('articleLink'),
  // Только номер: заголовок и адрес берёт отрисовка из видимой читателю копии (K-T3).
  attrs: z.strictObject({ id: blockId, articleNumber: z.int().min(1).max(ARTICLE_LINK_MAX) }),
});

export type TextNode = z.infer<typeof textNode>;
export type InlineNode = TextNode | z.infer<typeof hardBreak>;
export type Mark = z.infer<typeof markSchema>;
export type ParagraphNode = z.infer<typeof paragraph>;
export type HeadingNode = z.infer<typeof heading>;
export type ImageNode = z.infer<typeof image>;
export type VideoNode = { type: 'video'; attrs: { id: string; provider: VideoProvider; videoId: string; title: string } };
export type CodeBlockNode = z.infer<typeof codeBlock>;
export type ArticleLinkNode = z.infer<typeof articleLink>;
export type ListItemNode = { type: 'listItem'; content: [ParagraphNode, ...(ParagraphNode | ListNode)[]] };
export type BulletListNode = { type: 'bulletList'; attrs: { id: string }; content: ListItemNode[] };
export type OrderedListNode = { type: 'orderedList'; attrs: { id: string; start: number }; content: ListItemNode[] };
export type ListNode = BulletListNode | OrderedListNode;

// Списки вложены не глубже трёх уровней: схема строится по уровням, без рекурсии.
function listSchemas(depth: number): z.ZodType<ListNode> {
  const nested = depth > 1 ? [listSchemas(depth - 1)] : [];
  const item = z.strictObject({
    type: z.literal('listItem'),
    content: z.tuple([paragraph], nested.length > 0 ? z.union([paragraph, ...nested]) : paragraph).check(z.maxLength(50)),
  });
  const items = z.array(item).min(1).max(200);
  return z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('bulletList'), attrs: z.strictObject({ id: blockId }), content: items }),
    z.strictObject({ type: z.literal('orderedList'), attrs: z.strictObject({ id: blockId, start: z.int().min(1).max(10_000) }), content: items }),
  ]) as unknown as z.ZodType<ListNode>;
}
const list = listSchemas(MAX_LIST_DEPTH);

const step = z.strictObject({
  type: z.literal('step'),
  attrs: z.strictObject({ id: blockId }),
  // Шаг начинается с текста, дальше абзацы и изображения (UX-W-02: к шагу прикладывается скриншот).
  content: z.tuple([paragraph], z.union([paragraph, image])).check(z.maxLength(20)),
});
const callout = z.strictObject({
  type: z.literal('callout'),
  attrs: z.strictObject({ id: blockId, tone: z.enum(CALLOUT_TONES) }),
  content: z.array(z.union([paragraph, list])).min(1).max(20),
});
const cell = z.strictObject({
  type: z.enum(['tableCell', 'tableHeader']),
  attrs: z.strictObject({ colspan: z.int().min(1).max(MAX_TABLE_COLS), rowspan: z.int().min(1).max(MAX_TABLE_ROWS) }),
  content: z.array(paragraph).min(1).max(20),
});
const table = z.strictObject({
  type: z.literal('table'),
  attrs: z.strictObject({ id: blockId }),
  content: z.array(z.strictObject({ type: z.literal('tableRow'), content: z.array(cell).min(1).max(MAX_TABLE_COLS) })).min(1).max(MAX_TABLE_ROWS),
});

const detailsSummary = z.strictObject({ type: z.literal('detailsSummary'), content: z.array(plainText(MAX_TEXT)).max(1).optional() });
const detailsBody = z.union([paragraph, list, step, image]);
const details = z.strictObject({
  type: z.literal('details'),
  attrs: z.strictObject({ id: blockId }),
  // Первым узлом заголовок блока, дальше хотя бы один блок; вложенного сворачиваемого блока нет (план K1, решение 2).
  content: z.tuple([detailsSummary, detailsBody], detailsBody).check(z.maxLength(100)),
});

// EXT1-4b (решение 0345): содержимое вкладки и колонки. Заголовков нет (оглавление и якоря статьи плоские),
// вложенных вкладок, колонок и сворачиваемых блоков тоже.
const paneBody = z.union([paragraph, list, step, callout, image, table, codeBlock]);
const tabTitle = z.strictObject({ type: z.literal('tabTitle'), content: z.array(plainText(TAB_TITLE_MAX)).max(1).optional() });
const tab = z.strictObject({
  type: z.literal('tab'),
  attrs: z.strictObject({ id: blockId }),
  content: z.tuple([tabTitle, paneBody], paneBody).check(z.maxLength(100)),
});
const tabs = z.strictObject({
  type: z.literal('tabs'),
  attrs: z.strictObject({ id: blockId }),
  content: z.array(tab).min(TABS_MIN).max(TABS_MAX),
});
const column = z.strictObject({ type: z.literal('column'), content: z.array(paneBody).min(1).max(100) });
const columns = z.strictObject({
  type: z.literal('columns'),
  attrs: z.strictObject({ id: blockId }),
  content: z.array(column).min(COLUMNS_MIN).max(COLUMNS_MAX),
});

export type StepNode = z.infer<typeof step>;
export type DetailsSummaryNode = z.infer<typeof detailsSummary>;
export type DetailsNode = { type: 'details'; attrs: { id: string }; content: [DetailsSummaryNode, ...(ParagraphNode | ListNode | StepNode | ImageNode)[]] };
export type CalloutNode = { type: 'callout'; attrs: { id: string; tone: (typeof CALLOUT_TONES)[number] }; content: (ParagraphNode | ListNode)[] };
export type TableNode = z.infer<typeof table>;
export type PaneBlock = ParagraphNode | ListNode | StepNode | CalloutNode | ImageNode | TableNode | CodeBlockNode;
export type TabTitleNode = z.infer<typeof tabTitle>;
export type TabNode = { type: 'tab'; attrs: { id: string }; content: [TabTitleNode, ...PaneBlock[]] };
export type TabsNode = { type: 'tabs'; attrs: { id: string }; content: TabNode[] };
export type ColumnNode = { type: 'column'; content: PaneBlock[] };
export type ColumnsNode = { type: 'columns'; attrs: { id: string }; content: ColumnNode[] };
export type TableCellNode = z.infer<typeof cell>;
// Веха K1, задача 6: повторно используемый блок (узел задан в reusable-node.ts, поток Г).
// Веха K1, задача 1: видео, код, сворачиваемый блок и ссылка на статью (KB-37).
export type Block =
  | HeadingNode
  | ParagraphNode
  | ListNode
  | StepNode
  | CalloutNode
  | TableNode
  | ImageNode
  | ReusableBlockNode
  | VideoNode
  | CodeBlockNode
  | DetailsNode
  | ArticleLinkNode
  | TabsNode
  | ColumnsNode;
export type SolutionDoc = { version: 1; blocks: Block[] };

const block = z.union([heading, paragraph, list, step, callout, table, image, reusableBlockNode, video, codeBlock, details, articleLink, tabs, columns]);

/** Все идентификаторы блоков документа в порядке обхода. */
export function collectBlockIds(value: unknown): string[] {
  const ids: string[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    const { type, attrs, content } = node as { type?: unknown; attrs?: { id?: unknown }; content?: unknown };
    if (typeof type === 'string' && (ID_NODE_TYPES as readonly string[]).includes(type) && typeof attrs?.id === 'string') ids.push(attrs.id);
    if (Array.isArray(content)) content.forEach(walk);
  };
  if (value && typeof value === 'object' && Array.isArray((value as { blocks?: unknown }).blocks)) (value as { blocks: unknown[] }).blocks.forEach(walk);
  return ids;
}

/** Файлы решения, на которые ссылается документ, без повторов, в порядке обхода. Пишутся в hdk_published.file_ids. */
export function collectImageFileIds(doc: SolutionDoc): string[] {
  const ids = new Set<string>();
  const walk = (node: { type: string; attrs?: unknown; content?: unknown }) => {
    if (node.type === 'image') ids.add((node as ImageNode).attrs.fileId.toLowerCase());
    if (Array.isArray(node.content)) for (const child of node.content) if (child && typeof child === 'object') walk(child as { type: string });
  };
  doc.blocks.forEach(walk);
  return [...ids];
}

/** Номера статей, на которые ссылается документ, без повторов, в порядке обхода (проверка при сохранении, отрисовка). */
export function collectArticleLinks(doc: SolutionDoc): number[] {
  const numbers = new Set<number>();
  for (const block of doc.blocks) if (block.type === 'articleLink') numbers.add(block.attrs.articleNumber);
  return [...numbers];
}

export const solutionDocSchema = z
  .strictObject({ version: z.literal(1), blocks: z.array(block).max(MAX_BLOCKS) })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const id of collectBlockIds(value)) {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `идентификатор блока повторяется: ${id}` });
      seen.add(id);
    }
    const { textBytes, images } = docMeasures(value);
    if (textBytes > DOC_TEXT_MAX_BYTES) ctx.addIssue({ code: 'custom', message: `текст документа больше ${DOC_TEXT_MAX_BYTES} байт` });
    if (images > DOC_IMAGES_MAX) ctx.addIssue({ code: 'custom', message: `изображений больше ${DOC_IMAGES_MAX}` });
  }) as unknown as z.ZodType<SolutionDoc>;

/** Проверка документа перед сохранением и перед отрисовкой. Бросает ошибку Zod. */
export function parseSolutionDoc(value: unknown): SolutionDoc {
  return solutionDocSchema.parse(value);
}

export function safeParseSolutionDoc(value: unknown) {
  return solutionDocSchema.safeParse(value);
}
