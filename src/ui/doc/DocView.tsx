import { Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { type CodeLanguage, headingAnchors, legacyHeadingAnchor, videoPageUrl } from '@/modules/hdk/api/doc-rules';
import type {
  ArticleLinkNode,
  Block,
  CalloutNode,
  CodeBlockNode,
  ColumnsNode,
  DetailsNode,
  ImageNode,
  InlineNode,
  ListItemNode,
  ListNode,
  ParagraphNode,
  SolutionDoc,
  StepNode,
  TableNode,
  TabsNode,
  TextNode,
  VideoNode,
} from '@/modules/hdk/doc-schema';
import type { ReusableBlockNode } from '@/modules/hdk/reusable-node';
import { cn } from '@/ui/cn';
import { CodeCopy } from './CodeCopy';
import { DocTabs } from './DocTabs';
import type { CodeToken, TokenKind } from './highlight';
import { HeadingLink } from './HeadingLink';
import { PAGE_IDS, visibleBlocks } from './outline';
import { VideoPlayer } from './VideoPlayer';

// Отрисовка документа решения (ТЗ 18.10; план M5, задачи 1 и 2): обход проверенной схемой структуры и
// React-компонент на каждый вид блока. Строка HTML не собирается и не вставляется: текст попадает в разметку
// только как текст, React его экранирует. Компонент не тянет редактор и не клиентский: страница рисует его
// на сервере, а ответ AI, виджет и сравнение версий внутри своих клиентских компонентов. Одна и та же отрисовка для
// предпросмотра сотрудника и для страницы клиента. Документ на вход приходит уже проверенным
// (parseSolutionDoc из @/modules/hdk/api/doc).
//
// Изображение в документе это ссылка fileId на файл решения (план M5, решение 16), адрес строит страница по праву
// читателя (imageSrc): клиенту /help/a/{ref}/files/{fileId} (задача 4), сотруднику адрес рабочего места (задача 3).
// Без адреса изображение показывается заглушкой с подписью: документ читается и тогда, когда файл недоступен.
//
// Веха K1, задача 1 (KB-37; план K1, решения 2 и 17): код как текст в pre, сворачиваемый блок элементом details,
// подпись изображения в figcaption. Видео заставкой со ссылкой на страницу поставщика (адрес строится из кода
// поставщика, не из документа). На странице статьи (videoFrames; её политика CSP пускает кадр YouTube без cookie и
// Vimeo, решение 0209) заставка получает кнопку "Смотреть видео": кадр загружается только по нажатию читателя
// (VideoPlayer), до нажатия обращений к сайту видео нет. Ссылка на статью несёт только номер: заголовок и адрес даёт страница
// по видимой читателю копии (articleLinks); статья не видна читателю: "Статья недоступна" без заголовка (K-T3).
// Повторно используемый блок в копии уже подставлен; узел блока виден только сотруднику (предпросмотр черновика)
// заставкой без содержимого.

export type DocViewLabels = {
  /** Подпись предупреждения. */
  warning: string;
  /** Подпись заметки. */
  info: string;
  /** Подпись номера шага для экранного чтения и печати: "Шаг 2". */
  step: (n: number) => string;
  /** Веха K1: ссылка на статью, которую читатель не видит. Без подписи такая ссылка не показывается. */
  articleUnavailable?: string;
  /** Веха K1: подпись ссылки на страницу видео у поставщика. */
  video?: string;
  /** Кнопка кадра видео на странице статьи (videoFrames, решение 0209). */
  videoPlay?: string;
  /** Веха K1: заставка повторно используемого блока в предпросмотре сотрудника. */
  reusable?: string;
  reusableOpen?: string;
  /** DOC1-1 (решение 0490): кнопка "Скопировать" и названия языков кода. Без них код рисуется без шапки. */
  code?: DocCodeLabels;
};

/** Подписи блока кода (DOC1-1): из messages, пространство docCode. */
export type DocCodeLabels = {
  copy: string;
  copied: string;
  languages: Record<CodeLanguage, string>;
  /** Подсветка (план HDK3, А5): передаёт страница сервера, в клиентские компоненты разбор не попадает. */
  highlight?: (code: string, language: CodeLanguage) => CodeToken[];
};

const SCROLL_FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';
const TOKEN: Record<TokenKind, string> = {
  comment: 'text-muted-foreground',
  string: 'text-label-green-fg',
  number: 'text-label-orange-fg',
  keyword: 'text-label-purple-fg',
  name: 'text-label-blue-fg',
};

/** Видимая читателю статья по номеру из ссылки; не видна: null. */
export type DocArticleLinks = (articleNumber: number) => { title: string; href: string } | null;
/** Повторно используемый блок для заставки сотрудника: название и адрес страницы блока; не виден: null. */
export type DocReusableBlocks = (blockId: string) => { name: string; href: string } | null;

/** Адрес файла решения по его идентификатору; null: файл показать нельзя. */
export type DocImageSrc = (fileId: string) => string | null;

type Ctx = {
  labels: DocViewLabels;
  imageSrc?: DocImageSrc;
  renderImage?: (node: ImageNode) => ReactNode;
  articleLinks?: DocArticleLinks;
  onArticleOpen?: (number: number) => void;
  reusableBlocks?: DocReusableBlocks;
  videoFrames?: boolean;
  expandDetails?: boolean;
  eagerImages?: boolean;
  internalHref?: (path: string) => string;
  /** Якоря заголовков видимых блоков (план IMP2, решение 7). */
  anchors: Map<string, string>;
  headingLinks?: { label: string; copied: string };
  /** Первая картинка документа: загружается сразу и с высоким приоритетом (решение 8), остальные лениво. */
  firstImageId: string | null;
};

/**
 * internalHref: статья показана внутри чужой страницы (виджет, UX6, К10, решение 0319). Ссылка на страницу портала
 * из текста ("/...") открывается в новой вкладке по полному адресу портала: переход во фрейме увёл бы виджет.
 */
function TextRun({ node, internalHref }: { node: TextNode; internalHref?: (path: string) => string }) {
  let out: ReactNode = node.text;
  // Порядок вложения постоянный, чтобы одинаковый текст давал одинаковую разметку.
  for (const mark of node.marks ?? []) {
    if (mark.type === 'code') out = <code>{out}</code>;
    else if (mark.type === 'bold') out = <strong>{out}</strong>;
    else if (mark.type === 'italic') out = <em>{out}</em>;
  }
  const link = node.marks?.find((mark) => mark.type === 'link');
  if (link)
    out = link.attrs.href.startsWith('/') && internalHref ? (
      <a href={internalHref(link.attrs.href)} rel="noopener noreferrer" target="_blank">
        {out}
      </a>
    ) : link.attrs.href.startsWith('/') ? (
      <a href={link.attrs.href}>{out}</a>
    ) : (
      <a href={link.attrs.href} rel="noopener noreferrer nofollow" target="_blank">
        {out}
      </a>
    );
  return out;
}

function Inline({ content, internalHref }: { content: InlineNode[] | undefined; internalHref?: (path: string) => string }) {
  return (content ?? []).map((node, index) => (node.type === 'hardBreak' ? <br key={index} /> : <TextRun key={index} node={node} internalHref={internalHref} />));
}

function Paragraph({ node, ctx }: { node: ParagraphNode; ctx?: Ctx }) {
  return (
    <p data-block={node.attrs.id} className="min-h-lh">
      <Inline content={node.content} internalHref={ctx?.internalHref} />
    </p>
  );
}

function ImageBlock({ node, ctx }: { node: ImageNode; ctx: Ctx }) {
  const caption = node.attrs.caption;
  if (!caption) return <ImageOnly node={node} ctx={ctx} />;
  return (
    <figure data-block={node.attrs.id} className="flex flex-col gap-1 self-start">
      <ImageOnly node={node} ctx={ctx} />
      <figcaption className="text-sm text-secondary-foreground">{caption}</figcaption>
    </figure>
  );
}

function ImageOnly({ node, ctx }: { node: ImageNode; ctx: Ctx }) {
  if (ctx.renderImage) return ctx.renderImage(node);
  const src = ctx.imageSrc?.(node.attrs.fileId) ?? null;
  const alt = node.attrs.alt ?? '';
  // С подписью идентификатор блока несёт figure.
  const id = node.attrs.caption ? undefined : node.attrs.id;
  // Размеры файла дают место под картинку до загрузки (решение 8): высота подстраивается под ширину (h-auto).
  const size = node.attrs.width && node.attrs.height ? { width: node.attrs.width, height: node.attrs.height } : {};
  const first = node.attrs.id === ctx.firstImageId;
  if (!src)
    return (
      <div data-block={id} role="img" aria-label={alt} className="flex min-h-row items-center justify-center self-start rounded-control border border-dashed border-border bg-card-soft p-3 text-sm text-muted-foreground">
        {alt}
      </div>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- файл решения отдаёт портал после проверки прав, оптимизатор выключен
    <img
      data-block={id}
      src={src}
      alt={alt}
      {...size}
      loading={ctx.eagerImages || first ? 'eager' : 'lazy'}
      fetchPriority={first ? 'high' : undefined}
      className="h-auto max-w-full self-start rounded-control border border-border"
    />
  );
}

function ListItem({ node, ctx }: { node: ListItemNode; ctx: Ctx }) {
  return (
    <li>
      {node.content.map((child) => (child.type === 'paragraph' ? <Paragraph key={child.attrs.id} node={child} ctx={ctx} /> : <List key={child.attrs.id} node={child} ctx={ctx} />))}
    </li>
  );
}

function List({ node, ctx }: { node: ListNode; ctx: Ctx }) {
  const items = node.content.map((item, index) => <ListItem key={item.content[0].attrs.id ?? index} node={item} ctx={ctx} />);
  return node.type === 'bulletList' ? (
    <ul data-block={node.attrs.id} className="flex list-disc flex-col gap-1 ps-5">
      {items}
    </ul>
  ) : (
    <ol data-block={node.attrs.id} start={node.attrs.start} className="flex list-decimal flex-col gap-1 ps-5">
      {items}
    </ol>
  );
}

function Steps({ steps, ctx }: { steps: StepNode[]; ctx: Ctx }) {
  return (
    <ol data-steps="" className="flex flex-col gap-3">
      {steps.map((step, index) => (
        <li key={step.attrs.id} data-block={step.attrs.id} className="flex gap-3">
          {/* Номер в круге 28 px цвета действия, как на холсте (план U2, шаг U2-5в). */}
          <span aria-hidden="true" className="flex size-step shrink-0 items-center justify-center rounded-chip bg-primary text-xs font-bold text-primary-foreground">
            {index + 1}
          </span>
          <div className="flex min-w-0 flex-col gap-2 pt-0.5">
            <span className="sr-only">{ctx.labels.step(index + 1)}</span>
            {step.content.map((child) => (child.type === 'paragraph' ? <Paragraph key={child.attrs.id} node={child} ctx={ctx} /> : <ImageBlock key={child.attrs.id} node={child} ctx={ctx} />))}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Callout({ node, ctx }: { node: CalloutNode; ctx: Ctx }) {
  const warning = node.attrs.tone === 'warning';
  return (
    <aside
      data-block={node.attrs.id}
      data-tone={node.attrs.tone}
      // Плашка со значком без полосы слева (план U2, шаг U2-5в; холст, метка С5).
      className={cn('flex gap-3 rounded-card px-4 py-3', warning ? 'bg-warning-bg text-warning' : 'bg-card-soft')}
    >
      {warning ? <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden /> : <Info className="mt-0.5 size-5 shrink-0 text-link" aria-hidden />}
      <div className="flex min-w-0 flex-col gap-1">
        <strong className="font-bold">{warning ? ctx.labels.warning : ctx.labels.info}</strong>
        {node.content.map((child) => (child.type === 'paragraph' ? <Paragraph key={child.attrs.id} node={child} ctx={ctx} /> : <List key={child.attrs.id} node={child} ctx={ctx} />))}
      </div>
    </aside>
  );
}

function Table({ node, ctx }: { node: TableNode; ctx: Ctx }) {
  return (
    // Широкую таблицу и длинный код прокручивают и с клавиатуры (WCAG 2.1.1): область получает фокус.
    <div tabIndex={0} className={cn('overflow-x-auto', SCROLL_FOCUS)}>
      <table data-block={node.attrs.id} className="w-full border-collapse text-sm">
        <tbody>
          {node.content.map((row, r) => (
            <tr key={r}>
              {row.content.map((cell, c) => {
                const Cell = cell.type === 'tableHeader' ? 'th' : 'td';
                return (
                  <Cell
                    key={c}
                    colSpan={cell.attrs.colspan > 1 ? cell.attrs.colspan : undefined}
                    rowSpan={cell.attrs.rowspan > 1 ? cell.attrs.rowspan : undefined}
                    className={cn('border border-border p-2 text-start align-top', cell.type === 'tableHeader' && 'bg-card-soft font-semibold')}
                  >
                    {cell.content.map((p) => (
                      <Paragraph key={p.attrs.id} node={p} ctx={ctx} />
                    ))}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CodeBlock({ node, ctx }: { node: CodeBlockNode; ctx: Ctx }) {
  const text = node.content?.[0]?.text ?? '';
  const { language, title } = node.attrs;
  const labels = ctx.labels.code;
  // Без подписей кнопки (печать, ответ AI, предпросмотр без них) код рисуется как до DOC1.
  if (!labels) {
    return (
      <pre data-block={node.attrs.id} data-language={language} tabIndex={0} className={cn('overflow-x-auto rounded-control border border-border bg-card-soft p-3 text-sm', SCROLL_FOCUS)}>
        <code>{text}</code>
      </pre>
    );
  }
  // DOC1-1 (решение 0490): шапка с подписью (имя файла, путь метода), названием языка и кнопкой "Скопировать".
  return (
    <div data-block={node.attrs.id} data-language={language} className="flex min-w-0 flex-col overflow-hidden rounded-control border border-border bg-card-soft">
      <div className="flex min-h-control-small items-center gap-2 border-b border-border ps-3 text-xs text-muted-foreground">
        {title && <span className="min-w-0 truncate font-semibold text-foreground">{title}</span>}
        {language && <span className="shrink-0">{labels.languages[language]}</span>}
        <span className="ms-auto" />
        <CodeCopy text={text} label={labels.copy} copied={labels.copied} />
      </div>
      <pre tabIndex={0} className={cn('overflow-x-auto p-3 text-sm', SCROLL_FOCUS)}>
        <code>{language && labels.highlight ? labels.highlight(text, language).map((token, index) => (token.kind ? <span key={index} data-token={token.kind} className={TOKEN[token.kind]}>{token.text}</span> : token.text)) : text}</code>
      </pre>
    </div>
  );
}

function Details({ node, ctx }: { node: DetailsNode; ctx: Ctx }) {
  const [summary, ...body] = node.content;
  return (
    <details data-block={node.attrs.id} open={ctx.expandDetails || undefined} className="flex flex-col gap-2 rounded-control border border-border p-3">
      <summary className="cursor-pointer font-semibold">{summary.content?.[0]?.text ?? ''}</summary>
      <div className="mt-2 flex flex-col gap-3">
        {group(body as Block[]).map((item) =>
          Array.isArray(item) ? <Steps key={item[0]!.attrs.id} steps={item} ctx={ctx} /> : <BlockView key={item.attrs.id} block={item} ctx={ctx} />,
        )}
      </div>
    </details>
  );
}

/** Блоки вкладки или колонки: соседние шаги одним нумерованным списком, как на верхнем уровне. */
function Pane({ blocks, ctx }: { blocks: Block[]; ctx: Ctx }) {
  return (
    <>
      {group(blocks).map((item) =>
        Array.isArray(item) ? <Steps key={item[0]!.attrs.id} steps={item} ctx={ctx} /> : <BlockView key={item.attrs.id} block={item} ctx={ctx} />,
      )}
    </>
  );
}

// EXT1-4b (решение 0345): вкладки переключаются у читателя (DocTabs, WAI-ARIA Tabs). На странице печати и в выгрузке
// (expandDetails) вкладки идут подряд, каждая со своим названием: бумага не переключается. Пустое название
// показывается номером вкладки.
function TabsView({ node, ctx }: { node: TabsNode; ctx: Ctx }) {
  const titles = node.content.map((tab, index) => tab.content[0].content?.[0]?.text || String(index + 1));
  const panels = node.content.map((tab) => tab.content.slice(1));
  if (ctx.expandDetails)
    return (
      <div data-block={node.attrs.id} data-tabs="" className="flex flex-col gap-3">
        {node.content.map((tab, index) => (
          <section key={tab.attrs.id} data-block={tab.attrs.id} className="flex flex-col gap-2 rounded-control border border-border p-3">
            <p className="font-semibold">{titles[index]}</p>
            <Pane blocks={panels[index] as Block[]} ctx={ctx} />
          </section>
        ))}
      </div>
    );
  return <DocTabs id={node.attrs.id} titles={titles} panels={panels.map((body, index) => <Pane key={index} blocks={body as Block[]} ctx={ctx} />)} />;
}

// Колонки рядом с ширины планшета, на телефоне одна под другой (EXT1-4b).
function ColumnsView({ node, ctx }: { node: ColumnsNode; ctx: Ctx }) {
  return (
    <div data-block={node.attrs.id} data-columns={node.content.length} className={cn('grid grid-cols-1 gap-4', node.content.length === 3 ? 'tablet:grid-cols-3' : 'tablet:grid-cols-2')}>
      {node.content.map((column, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-3">
          <Pane blocks={column.content as Block[]} ctx={ctx} />
        </div>
      ))}
    </div>
  );
}

function Video({ node, ctx }: { node: VideoNode; ctx: Ctx }) {
  // Кадр по нажатию только там, где политика страницы его пускает и есть подпись кнопки.
  if (ctx.videoFrames && ctx.labels.videoPlay)
    return (
      <VideoPlayer
        id={node.attrs.id}
        provider={node.attrs.provider}
        videoId={node.attrs.videoId}
        title={node.attrs.title}
        labels={{ play: ctx.labels.videoPlay, open: ctx.labels.video ?? node.attrs.title }}
      />
    );
  return (
    <div data-block={node.attrs.id} data-video={node.attrs.provider} className="flex flex-col gap-2 rounded-control border border-border bg-card-soft p-3">
      {node.attrs.title && <span className="font-semibold">{node.attrs.title}</span>}
      <a href={videoPageUrl(node.attrs.provider, node.attrs.videoId)} rel="noopener noreferrer nofollow" target="_blank" className="self-start text-sm">
        {ctx.labels.video ?? node.attrs.title}
      </a>
    </div>
  );
}

function ArticleLink({ node, ctx }: { node: ArticleLinkNode; ctx: Ctx }) {
  const target = ctx.articleLinks?.(node.attrs.articleNumber) ?? null;
  if (!target)
    return ctx.labels.articleUnavailable ? (
      <p data-block={node.attrs.id} className="text-sm text-muted-foreground">
        {ctx.labels.articleUnavailable}
      </p>
    ) : null;
  if (ctx.onArticleOpen) return <button type="button" data-block={node.attrs.id} className="min-h-control self-start text-start text-link underline" onClick={() => ctx.onArticleOpen?.(node.attrs.articleNumber)}>{target.title}</button>;
  return (
    <a data-block={node.attrs.id} href={target.href} className="self-start">
      {target.title}
    </a>
  );
}

function ReusablePlaceholder({ node, ctx }: { node: ReusableBlockNode; ctx: Ctx }) {
  const block = ctx.reusableBlocks?.(node.attrs.blockId) ?? null;
  return (
    <div data-block={node.attrs.id} data-reusable-block="" className="flex flex-wrap items-center gap-2 rounded-control border border-dashed border-border bg-card-soft p-3 text-sm">
      <span className="text-muted-foreground">{ctx.labels.reusable}</span>
      {block && <span className="font-semibold">{block.name}</span>}
      {block && ctx.labels.reusableOpen && <a href={block.href}>{ctx.labels.reusableOpen}</a>}
    </div>
  );
}

function BlockView({ block, ctx }: { block: Exclude<Block, StepNode>; ctx: Ctx }) {
  switch (block.type) {
    case 'heading': {
      const Tag = block.attrs.level === 2 ? 'h2' : 'h3';
      // Читаемый якорь из текста (решение 7 плана IMP2); прежний якорь b-{id} остаётся пустым элементом внутри, старые
      // ссылки вида #b-{id} ведут туда же.
      const anchor = ctx.anchors.get(block.attrs.id) ?? legacyHeadingAnchor(block.attrs.id);
      const heading = (
        <Tag id={anchor} className={cn('scroll-mt-6', block.attrs.level === 2 ? 'text-lg font-semibold' : 'font-semibold')}>
          {anchor !== legacyHeadingAnchor(block.attrs.id) && <span id={legacyHeadingAnchor(block.attrs.id)} />}
          <Inline content={block.content} internalHref={ctx.internalHref} />
        </Tag>
      );
      if (block.attrs.level !== 2 || !ctx.headingLinks) return heading;
      return (
        <div className="flex items-center gap-1">
          {heading}
          <HeadingLink anchor={anchor} label={ctx.headingLinks.label} copied={ctx.headingLinks.copied} />
        </div>
      );
    }
    case 'paragraph':
      return <Paragraph node={block} ctx={ctx} />;
    case 'bulletList':
    case 'orderedList':
      return <List node={block} ctx={ctx} />;
    case 'callout':
      return <Callout node={block} ctx={ctx} />;
    case 'table':
      return <Table node={block} ctx={ctx} />;
    case 'image':
      return <ImageBlock node={block} ctx={ctx} />;
    case 'codeBlock':
      return <CodeBlock node={block} ctx={ctx} />;
    case 'details':
      return <Details node={block} ctx={ctx} />;
    case 'tabs':
      return <TabsView node={block} ctx={ctx} />;
    case 'columns':
      return <ColumnsView node={block} ctx={ctx} />;
    case 'video':
      return <Video node={block} ctx={ctx} />;
    case 'articleLink':
      return <ArticleLink node={block} ctx={ctx} />;
    case 'reusableBlock':
      return <ReusablePlaceholder node={block} ctx={ctx} />;
  }
}

/** Соседние шаги собираются в один нумерованный список: нумерация идёт по порядку, без хранимых номеров. */
function group(blocks: Block[]): (Exclude<Block, StepNode> | StepNode[])[] {
  const out: (Exclude<Block, StepNode> | StepNode[])[] = [];
  for (const block of blocks) {
    const last = out.at(-1);
    if (block.type !== 'step') out.push(block);
    else if (Array.isArray(last)) last.push(block);
    else out.push([block]);
  }
  return out;
}

/** Идентификатор первой картинки в порядке документа (в шагах и свёрнутых блоках тоже). */
function firstImage(blocks: Block[]): string | null {
  const find = (nodes: readonly unknown[]): string | null => {
    for (const node of nodes) {
      if (node === null || typeof node !== 'object') continue;
      const { type, attrs, content } = node as { type?: unknown; attrs?: { id?: unknown }; content?: unknown };
      if (type === 'image' && typeof attrs?.id === 'string') return attrs.id;
      if (Array.isArray(content)) {
        const inner = find(content);
        if (inner) return inner;
      }
    }
    return null;
  };
  return find(blocks);
}

export function DocView({
  doc,
  labels,
  imageSrc,
  renderImage,
  articleLinks,
  onArticleOpen,
  reusableBlocks,
  className,
  hideEmptySections = false,
  videoFrames = false,
  expandDetails = false,
  eagerImages = false,
  internalHref,
  headingLinks,
}: {
  doc: SolutionDoc;
  labels: DocViewLabels;
  imageSrc?: DocImageSrc;
  renderImage?: Ctx['renderImage'];
  onArticleOpen?: Ctx['onArticleOpen'];
  /** Веха K1: видимые читателю статьи для ссылок на статью. */
  articleLinks?: DocArticleLinks;
  /** Веха K1: названия повторно используемых блоков для заставки сотрудника. */
  reusableBlocks?: DocReusableBlocks;
  className?: string;
  /** Страница клиента: разделы без содержимого не показываются. Сотруднику в предпросмотре они видны. */
  hideEmptySections?: boolean;
  /** Страница статьи, чья политика CSP пускает кадр видео (src/security/csp.ts, isVideoPagePath): кадр по нажатию. */
  videoFrames?: boolean;
  /** Страница печати (веха K3, задача Г3): свёрнутые блоки раскрыты, браузер не печатает содержимое закрытого details. */
  expandDetails?: boolean;
  /** PDF: дождаться загрузки изображений со всех страниц до печати. */
  eagerImages?: boolean;
  /** Виджет (UX6, К10): полный адрес портала для ссылки "/..." из текста, открывается в новой вкладке. */
  internalHref?: (path: string) => string;
  /** Страница статьи (план IMP2, решение 7): у h2 кнопка "скопировать ссылку на раздел" с этими подписями. */
  headingLinks?: { label: string; copied: string };
}) {
  const blocks = visibleBlocks(doc, hideEmptySections);
  const ctx: Ctx = {
    labels,
    imageSrc,
    renderImage,
    articleLinks,
    onArticleOpen,
    reusableBlocks,
    videoFrames,
    expandDetails,
    eagerImages,
    internalHref,
    anchors: headingAnchors(blocks, PAGE_IDS),
    headingLinks,
    firstImageId: firstImage(blocks),
  };
  return (
    <div className={cn('flex flex-col gap-3 break-words [&_a]:text-link [&_a]:underline [&_code]:rounded-control [&_code]:bg-card-soft [&_code]:px-1', className)}>
      {group(blocks).map((item) =>
        Array.isArray(item) ? <Steps key={item[0]!.attrs.id} steps={item} ctx={ctx} /> : <BlockView key={item.attrs.id} block={item} ctx={ctx} />,
      )}
    </div>
  );
}
