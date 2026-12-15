import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { micromark } from 'micromark';
import { parse, parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import {
  CODE_TEXT_MAX, codeLanguageOf, DOC_IMAGES_MAX, DOC_TEXT_MAX_BYTES, MAX_BLOCKS, TEXT_NODE_MAX, stripInvisible,
  type Block, type ImageNode, type InlineNode, type ListItemNode, type ListNode, type Mark, type ParagraphNode, type SolutionDoc,
} from '../doc-schema';
import type { Locale } from '@/i18n/locales';
import { extractDocxHtml } from './input-docx';
import { openApiArticles, readOpenApi } from './openapi';
import { openApiLabels } from './openapi-labels';
import { transferImageExtension, type TransferImageAsset } from './model';
import { readTransferZip } from './zip';
import { TransferError } from './errors';

export type ParsedTransferArticle = {
  title: string;
  sourceKey: string;
  document: SolutionDoc;
  images: Record<string, TransferImageAsset | { src: string }>;
  warnings: string[];
};

type Element = DefaultTreeAdapterMap['element'];
type Node = DefaultTreeAdapterMap['childNode'];
type Parent = DefaultTreeAdapterMap['parentNode'];
type AssetResolver = (src: string) => TransferImageAsset | 'too_large' | undefined;

const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPE_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};
const archiveImages = /\.(?:png|jpe?g|gif|webp)$/i;
const OMITTED = new Set(['script', 'style', 'head', 'template', 'nav', 'footer', 'noscript', 'aside', 'form', 'button', 'svg', 'canvas', 'iframe', 'video', 'audio', 'object', 'embed']);
const CONTAINERS = new Set(['html', 'body', 'main', 'article', 'section', 'div', 'header', 'figure']);
const INLINE_ONLY = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 's', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
const SUPPORTED_MARKS: Record<string, 'bold' | 'italic' | 'code'> = {
  strong: 'bold', b: 'bold', i: 'italic', em: 'italic', code: 'code',
};
const XML_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const decoder = new TextDecoder('utf-8', { fatal: true });

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function attribute(node: Element, name: string): string {
  return node.attrs.find((attr) => attr.name === name)?.value ?? '';
}

function clean(value: string): string {
  return stripInvisible(value.replace(XML_TEXT, ''));
}

function elements(parent: Parent): Element[] {
  return parent.childNodes.filter(isElement);
}

function rawText(parent: Parent): string {
  const pending = [...parent.childNodes].reverse();
  const parts: string[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    if ('value' in node) parts.push(node.value);
    else if (isElement(node) && !OMITTED.has(node.tagName)) {
      if (node.tagName === 'br') parts.push('\n');
      else for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]);
    }
  }
  return clean(parts.join(''));
}

/** Язык блока кода из class="language-xxx" (или lang-xxx) у самого <pre> или первого <code> в нём. */
function codeClassLanguage(pre: Element): string | null {
  const code = elements(pre).find((child) => child.tagName === 'code');
  for (const node of [pre, ...(code ? [code] : [])]) {
    const match = /(?:^|\s)(?:language|lang)-([\w#+-]+)/i.exec(attribute(node, 'class'));
    if (match) return match[1]!;
  }
  return null;
}

function descendants(parent: Parent, tags: ReadonlySet<string>): Element[] {
  const pending = elements(parent).reverse();
  const matches: Element[] = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (tags.has(node.tagName)) matches.push(node);
    else if (!OMITTED.has(node.tagName)) pending.push(...elements(node).reverse());
  }
  return matches;
}

export function relativeTransferPath(path: string, base: string): string | undefined {
  const pathname = path.split(/[?#]/, 1)[0];
  try {
    const decoded = decodeURIComponent(pathname);
    if (!decoded || decoded.startsWith('/') || /[\\:\u0000-\u001f]/.test(decoded)) return;
    const resolved = posix.normalize(posix.join(posix.dirname(base), decoded));
    return resolved.startsWith('../') || resolved === '..' ? undefined : resolved;
  } catch {
    return;
  }
}

function archiveAsset(src: string, files: ReadonlyMap<string, Uint8Array>): TransferImageAsset | undefined {
  const bytes = files.get(src);
  const mediaType = IMAGE_TYPE_BY_EXTENSION[posix.extname(src).toLowerCase()];
  if (bytes && mediaType && bytes.length <= MAX_IMAGE_BYTES) return { filename: posix.basename(src), mediaType, bytes };
}

function embeddedAsset(src: string): TransferImageAsset | undefined {
  if (src.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 80) return;
  const embedded = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!embedded) return;
  const bytes = Buffer.from(embedded[2], 'base64');
  if (bytes.length && bytes.length <= MAX_IMAGE_BYTES) {
    return { bytes, mediaType: embedded[1], filename: 'image.' + transferImageExtension(embedded[1]) };
  }
}

function convertHtml(
  root: Parent,
  sourceKey: string,
  resolveAsset?: AssetResolver,
  warnings: string[] = [],
  fallbackTitle?: string,
): ParsedTransferArticle {
  const warningSet = new Set(warnings);
  const images: ParsedTransferArticle['images'] = Object.create(null);
  let imageCount = 0;
  const warning = (code: string) => {
    if (warningSet.size < 100) warningSet.add(code);
  };
  const id = () => ({ id: randomUUID() });

  function addImage(node: Element): ImageNode | undefined {
    const src = attribute(node, 'src').trim();
    if (!src) {
      warning('missing_image');
      return;
    }
    if (imageCount >= DOC_IMAGES_MAX) {
      warning('image_count_limit');
      return;
    }
    const image = resolveAsset?.(src) ?? embeddedAsset(src);
    if (image === 'too_large') {
      warning('image_too_large:' + src.split(/[?#]/, 1)[0]);
      return;
    }
    if (!image && /^(?:data:|javascript:|vbscript:|file:|blob:)/i.test(src)) {
      warning('unsupported_image');
      return;
    }
    const fileId = randomUUID();
    images[fileId] = image ?? { src };
    imageCount++;
    return { type: 'image', attrs: { ...id(), fileId, alt: clean(attribute(node, 'alt')).slice(0, 300) || null } };
  }

  function inline(nodes: Node[], depth = 0): Array<InlineNode | ImageNode> {
    const result: Array<InlineNode | ImageNode> = [];
    function visit(node: Node, marks: Mark[], level: number) {
      if (level > 80 || result.length >= 2000) {
        warning('inline_limit');
        return;
      }
      if ('value' in node) {
        const contents = clean(node.value).replace(/[ \t\r\n\f]+/g, ' ');
        for (let cursor = 0; cursor < contents.length && result.length < 2000;) {
          let end = Math.min(cursor + TEXT_NODE_MAX, contents.length);
          if (end < contents.length && /[\ud800-\udbff]/.test(contents[end - 1])) end--;
          const text = contents.slice(cursor, end);
          if (text) result.push({ type: 'text', text, ...(marks.length ? { marks } : {}) });
          cursor = end;
        }
        return;
      }
      if (!isElement(node)) return;
      const tag = node.tagName;
      if (OMITTED.has(tag)) {
        if (!['script', 'style', 'head', 'template'].includes(tag)) warning('unsupported:' + tag);
        return;
      }
      if (tag === 'img') {
        const image = addImage(node);
        if (image) result.push(image);
        return;
      }
      if (tag === 'br') {
        result.push({ type: 'hardBreak' });
        return;
      }
      const mark = Object.hasOwn(SUPPORTED_MARKS, tag) ? SUPPORTED_MARKS[tag] : undefined;
      if (mark && !marks.some((entry) => entry.type === mark)) marks = [...marks, { type: mark }];
      if (tag === 'a') {
        const href = attribute(node, 'href').trim();
        if (href && !/^(?:javascript|data|vbscript|file):/i.test(href) && !marks.some((entry) => entry.type === 'link')) {
          marks = [...marks, { type: 'link', attrs: { href } }];
        } else if (href) warning('unsupported_link');
      }
      if (['s', 'del', 'u', 'sub', 'sup', 'strike'].includes(tag)) warning('unsupported:' + tag);
      for (const child of node.childNodes) visit(child, marks, level + 1);
    }
    for (const node of nodes) visit(node, [], depth);
    return result;
  }

  function paragraphs(nodes: Node[], allowImages = false): Array<ParagraphNode | ImageNode> {
    const result: Array<ParagraphNode | ImageNode> = [];
    let content: InlineNode[] = [];
    const flush = () => {
      const first = content.at(0);
      const last = content.at(-1);
      if (first?.type === 'text') first.text = first.text.trimStart();
      if (last?.type === 'text') last.text = last.text.trimEnd();
      const meaningful = content.filter((entry) => entry.type !== 'text' || entry.text.length > 0);
      if (meaningful.length) result.push({ type: 'paragraph', attrs: id(), content: meaningful });
      content = [];
    };
    for (const entry of inline(nodes)) {
      if (entry.type === 'image') {
        if (allowImages) {
          flush();
          result.push(entry);
        } else {
          delete images[entry.attrs.fileId];
          imageCount--;
          warning('unsupported_nested_image');
          if (entry.attrs.alt) content.push({ type: 'text', text: entry.attrs.alt });
        }
      } else content.push(entry);
    }
    flush();
    return result;
  }

  function asParagraphs(nodes: Node[]): ParagraphNode[] {
    return paragraphs(nodes).filter((node): node is ParagraphNode => node.type === 'paragraph');
  }

  function convertList(node: Element, depth: number): ListNode | undefined {
    const items: ListItemNode[] = [];
    const children = elements(node).filter((child) => child.tagName === 'li');
    if (children.length > 200) warning('list_item_limit');
    for (const child of children.slice(0, 200)) {
      const body: (ParagraphNode | ListNode)[] = [];
      let current: Node[] = [];
      const flush = () => {
        body.push(...asParagraphs(current));
        current = [];
      };
      for (const part of child.childNodes) {
        if (isElement(part) && ['ul', 'ol'].includes(part.tagName)) {
          flush();
          if (depth >= 3) {
            warning('list_depth_limit');
            body.push(...asParagraphs(part.childNodes));
          } else {
            const nested = convertList(part, depth + 1);
            if (nested) body.push(nested);
          }
        } else if (isElement(part) && part.tagName === 'p') {
          flush();
          body.push(...asParagraphs(part.childNodes));
        } else current.push(part);
      }
      flush();
      const first = body[0]?.type === 'paragraph' ? body.shift() as ParagraphNode : { type: 'paragraph' as const, attrs: id() };
      if (body.length > 49) warning('list_content_limit');
      items.push({ type: 'listItem', content: [first, ...body.slice(0, 49)] });
    }
    if (!items.length) return;
    const start = Number.parseInt(attribute(node, 'start'), 10);
    return node.tagName === 'ul'
      ? { type: 'bulletList', attrs: id(), content: items }
      : { type: 'orderedList', attrs: { ...id(), start: Math.min(10_000, Math.max(1, start || 1)) }, content: items };
  }

  function convertTable(node: Element): Block | undefined {
    const rows = descendants(node, new Set(['tr', 'table'])).filter((child) => child.tagName === 'tr');
    if (rows.length > 200) warning('table_row_limit');
    const content = rows.slice(0, 200).flatMap((row) => {
      const cells = elements(row).filter((child) => child.tagName === 'td' || child.tagName === 'th');
      if (cells.length > 20) warning('table_column_limit');
      const content = cells.slice(0, 20).map((cell) => {
        const colspan = Math.min(20, Math.max(1, Number.parseInt(attribute(cell, 'colspan'), 10) || 1));
        const rowspan = Math.min(200, Math.max(1, Number.parseInt(attribute(cell, 'rowspan'), 10) || 1));
        const nested = elements(cell).filter((child) => child.tagName === 'p');
        const paragraphs = nested.length ? nested.flatMap((child) => asParagraphs(child.childNodes)) : asParagraphs(cell.childNodes);
        if (paragraphs.length > 20) warning('table_cell_limit');
        return {
          type: cell.tagName === 'td' ? 'tableCell' as const : 'tableHeader' as const,
          attrs: { colspan, rowspan },
          content: paragraphs.length ? paragraphs.slice(0, 20) : [{ type: 'paragraph' as const, attrs: id() }],
        };
      });
      return content.length ? [{ type: 'tableRow' as const, content }] : [];
    });
    return content.length ? { type: 'table', attrs: id(), content } : undefined;
  }

  let title = '';
  function convert(nodes: Node[], depth = 0): Block[] {
    if (depth > 80) {
      warning('block_depth_limit');
      return [];
    }
    const result: Block[] = [];
    let inlineGroup: Node[] = [];
    const flush = () => {
      result.push(...paragraphs(inlineGroup, true));
      inlineGroup = [];
    };
    for (const node of nodes) {
      if (!isElement(node) || INLINE_ONLY.has(node.tagName)) {
        inlineGroup.push(node);
        continue;
      }
      flush();
      const tag = node.tagName;
      if (OMITTED.has(tag)) {
        if (!['script', 'style', 'head', 'template'].includes(tag)) warning('unsupported:' + tag);
      } else if (CONTAINERS.has(tag)) {
        result.push(...convert(node.childNodes, depth + 1));
      } else if (tag === 'p') {
        result.push(...paragraphs(node.childNodes, true));
      } else if (/^h[1-6]$/.test(tag)) {
        if (tag === 'h1' && !title && rawText(node).trim()) title = rawText(node).trim();
        else {
          if (!['h2', 'h3'].includes(tag)) warning('heading_level_simplified');
          result.push(...paragraphs(node.childNodes, true).map((part) => part.type === 'paragraph'
            ? { ...part, type: 'heading' as const, attrs: { ...part.attrs, level: tag === 'h1' || tag === 'h2' ? 2 as const : 3 as const } }
            : part));
        }
      } else if (tag === 'ul' || tag === 'ol') {
        const list = convertList(node, 1);
        if (list) result.push(list);
      } else if (tag === 'table') {
        const table = convertTable(node);
        if (table) result.push(table);
      } else if (tag === 'blockquote') {
        const inner = convert(node.childNodes, depth + 1);
        const content = inner.filter((child) => child.type === 'paragraph' || child.type === 'bulletList' || child.type === 'orderedList');
        if (content.length) result.push({ type: 'callout', attrs: { ...id(), tone: 'info' }, content: content.slice(0, 20) });
        result.push(...inner.filter((child) => !content.includes(child as typeof content[number])));
        if (content.length > 20) warning('callout_limit');
      } else if (tag === 'pre') {
        const value = rawText(node);
        if (value.length > CODE_TEXT_MAX) warning('code_length_limit');
        // DOC1-1 (решение 0490): язык из class="language-xxx" у <code> или <pre>, только из списка.
        const language = codeLanguageOf(codeClassLanguage(node));
        result.push({ type: 'codeBlock', attrs: { ...id(), ...(language ? { language } : {}) }, content: value ? [{ type: 'text', text: value.slice(0, CODE_TEXT_MAX) }] : [] });
      } else if (tag === 'img') {
        const image = addImage(node);
        if (image) result.push(image);
      } else if (tag === 'figcaption') {
        const previous = result.at(-1);
        const caption = rawText(node).trim();
        if (previous?.type === 'image' && caption) previous.attrs.caption = caption.slice(0, 300);
        else result.push(...paragraphs(node.childNodes, true));
      } else {
        warning('unsupported:' + tag.slice(0, 40));
        result.push(...convert(node.childNodes, depth + 1));
      }
      if (result.length > MAX_BLOCKS) throw new TransferError('article_block_limit');
    }
    flush();
    if (result.length > MAX_BLOCKS) throw new TransferError('article_block_limit');
    return result;
  }

  const document: SolutionDoc = { version: 1, blocks: convert(root.childNodes) };
  let textBytes = 0;
  const pending: Array<{ text?: unknown; attrs?: unknown; content?: unknown }> = [...document.blocks];
  while (pending.length) {
    const node = pending.pop()!;
    if (typeof node.text === 'string') textBytes += Buffer.byteLength(node.text);
    if (node.attrs && typeof node.attrs === 'object' && 'caption' in node.attrs && typeof node.attrs.caption === 'string') {
      textBytes += Buffer.byteLength(node.attrs.caption);
    }
    if (Array.isArray(node.content)) pending.push(...node.content);
  }
  if (textBytes > DOC_TEXT_MAX_BYTES) throw new TransferError('article_text_limit');
  const base = posix.basename(sourceKey).replace(/\.[^.]+$/, '');
  return { title: (title || clean(fallbackTitle ?? '').trim() || clean(base).trim() || 'Untitled').slice(0, 200), sourceKey, document, images, warnings: [...warningSet] };
}

export function parseTransferHtml(html: string, sourceKey: string): ParsedTransferArticle {
  if (Buffer.byteLength(html) > MAX_SOURCE_BYTES) throw new TransferError('input_size_limit');
  const parsed = parse(html);
  const document = elements(parsed).find((node) => node.tagName === 'html');
  const head = document && elements(document).find((node) => node.tagName === 'head');
  const title = head && elements(head).find((node) => node.tagName === 'title');
  const body = document && elements(document).find((node) => node.tagName === 'body');
  const content = body && descendants(body, new Set(['main', 'article']))[0];
  return convertHtml(content ?? body ?? parsed, sourceKey, undefined, [], title && rawText(title));
}

function renderMarkdown(source: string): string {
  // This HTML goes to a detached parse5 tree. Conversion retains only supported blocks and marks.
  return micromark(source, { allowDangerousHtml: true, allowDangerousProtocol: true });
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function markdownHtml(source: string): string {
  if (!source.includes('|')) return renderMarkdown(source);
  const lines = source.split(/\r?\n/);
  const output: string[] = [];
  let sectionStart = 0;
  let fence = '';
  for (let index = 0; index < lines.length - 1; index++) {
    const line = lines[index];
    const marker = /^\s{0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) {
      fence = marker;
      continue;
    }
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = '';
      continue;
    }
    if (!line.includes('|') || /^\s{4}|^\t|^\s*[-+*>]\s/.test(line)) continue;
    const headers = splitTableRow(line);
    const separator = splitTableRow(lines[index + 1]);
    if (headers.length !== separator.length || separator.some((cell) => !/^:?-{3,}:?$/.test(cell))) continue;
    output.push(renderMarkdown(lines.slice(sectionStart, index).join('\n')));
    const cellHtml = (cell: string) => renderMarkdown(cell).replace(/^<p>|<\/p>$/g, '');
    output.push('<table><thead><tr>' + headers.map((cell) => '<th>' + cellHtml(cell) + '</th>').join('') + '</tr></thead><tbody>');
    index += 2;
    while (index < lines.length && lines[index].includes('|')) {
      const row = splitTableRow(lines[index]);
      output.push('<tr>' + headers.map((_, i) => '<td>' + cellHtml(row[i] ?? '') + '</td>').join('') + '</tr>');
      index++;
    }
    output.push('</tbody></table>');
    sectionStart = index;
    index--;
  }
  output.push(renderMarkdown(lines.slice(sectionStart).join('\n')));
  return output.join('\n');
}

function parseMarkdown(bytes: Uint8Array, sourceKey: string, resolveAsset?: AssetResolver): ParsedTransferArticle {
  if (bytes.length > MAX_SOURCE_BYTES) throw new TransferError('input_size_limit');
  const source = decoder.decode(bytes);
  return convertHtml(parseFragment(markdownHtml(source)), sourceKey, resolveAsset);
}

export async function parseTransferInput({ filename, bytes, locale = 'ru' }: { filename: string; bytes: Uint8Array; locale?: Locale }): Promise<ParsedTransferArticle[]> {
  const sourceKey = posix.basename(filename.replaceAll('\\', '/'));
  const extension = posix.extname(sourceKey).toLowerCase();
  // DOC1-3 (решение 0490): спецификация OpenAPI в черновики API-справочника; подписи статей на языке импорта.
  if (extension === '.json' || extension === '.yaml' || extension === '.yml') return openApiArticles(readOpenApi(bytes, sourceKey), sourceKey, openApiLabels(locale));
  if (extension === '.md' || extension === '.markdown') return [parseMarkdown(bytes, sourceKey)];
  if (extension === '.html' || extension === '.htm') {
    if (bytes.length > MAX_SOURCE_BYTES) throw new TransferError('input_size_limit');
    return [parseTransferHtml(decoder.decode(bytes), sourceKey)];
  }
  if (extension === '.docx') {
    const oversized = new Set<string>();
    const files = readTransferZip(
      bytes,
      (name) => /^word\/(?:document\.xml|styles\.xml|numbering\.xml|_rels\/document\.xml\.rels|media\/[^/]+)$/i.test(name),
      (name) => {
        if (!/^word\/media\//i.test(name)) return false;
        oversized.add(name);
        return true;
      },
    );
    const { html, warnings } = extractDocxHtml(files, oversized);
    return [convertHtml(parseFragment(html), sourceKey, (src) => archiveAsset(src, files), warnings)];
  }
  if (extension === '.zip') {
    const oversized = new Set<string>();
    const files = readTransferZip(
      bytes,
      (name) => (/\.(?:markdown|md)$/i.test(name) || archiveImages.test(name)) && !name.startsWith('__MACOSX/'),
      (name) => {
        if (!archiveImages.test(name)) return false;
        oversized.add(name);
        return true;
      },
    );
    const articles: ParsedTransferArticle[] = [];
    for (const [path, value] of files) {
      if (!/\.(?:md|markdown)$/i.test(path)) continue;
      try {
        articles.push(parseMarkdown(value, path, (src) => {
          const resolved = relativeTransferPath(src, path);
          if (resolved && oversized.has(resolved)) return 'too_large';
          return resolved ? archiveAsset(resolved, files) : undefined;
        }));
      } catch (error) {
        const code = error instanceof Error && ['article_text_limit', 'article_block_limit', 'input_size_limit'].includes(error.message)
          ? error.message : 'invalid_markdown';
        articles.push({
          sourceKey: path,
          title: clean(posix.basename(path, posix.extname(path))).trim().slice(0, 200),
          document: { version: 1, blocks: [] },
          images: {},
          warnings: [code],
        });
      }
    }
    if (!articles.length) throw new TransferError('zip_no_markdown');
    return articles;
  }
  throw new TransferError('unsupported_input_type');
}
