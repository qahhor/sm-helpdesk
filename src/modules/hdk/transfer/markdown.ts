import { micromark } from 'micromark';
import { formatDate } from '@/i18n/format';
import type { Block, InlineNode, ListNode, TableNode } from '../doc-schema';
import { videoPageUrl } from '../video';
import { isTransferHref, transferImageExtension, transferLabels, type TransferExportDocument } from './model';

function text(value: string): string {
  return value.replace(/[\\\x60*_[\]{}<>#!|~]/g, '\\$&').replace(/\r?\n/g, ' ')
    .replace(/^(\d+)([.)])(?=\s)/, '$1\\$2').replace(/^([-+])(?=\s)/, '\\$1');
}

function link(label: string, href: string): string {
  return isTransferHref(href) || /^#article-\d+$/.test(href)
    ? '[' + label + '](<' + href.replace(/[<>]/g, (character) => encodeURIComponent(character)) + '>)'
    : label;
}

function inline(nodes: InlineNode[] = []): string {
  return nodes.map((node) => {
    if (node.type === 'hardBreak') return '  \n';
    let value = text(node.text);
    if (node.marks?.some((mark) => mark.type === 'code')) {
      const delimiter = '\x60'.repeat(Math.max(0, ...(node.text.match(/\x60+/g) ?? []).map((run) => run.length)) + 1);
      value = delimiter + ' ' + node.text + ' ' + delimiter;
    }
    if (node.marks?.some((mark) => mark.type === 'italic')) value = '*' + value + '*';
    if (node.marks?.some((mark) => mark.type === 'bold')) value = '**' + value + '**';
    const destination = node.marks?.find((mark) => mark.type === 'link');
    return destination ? link(value, destination.attrs.href) : value;
  }).join('');
}

function list(block: ListNode): string {
  return block.content.map((item, index) => {
    const marker = block.type === 'orderedList' ? (block.attrs.start + index) + '. ' : '- ';
    const indent = ' '.repeat(marker.length);
    return marker + item.content.map((child) => child.type === 'paragraph' ? inline(child.content) : list(child))
      .join('\n\n').replace(/\n(?=.)/g, '\n' + indent);
  }).join('\n');
}

function table(block: TableNode): string {
  const hasMergedCells = block.content.some((row) => row.content.some((cell) => cell.attrs.colspan > 1 || cell.attrs.rowspan > 1));
  const firstRowIsHeader = block.content[0]?.content.every((cell) => cell.type === 'tableHeader');
  if (hasMergedCells || !firstRowIsHeader) {
    return '<table>\n' + block.content.map((row) => '<tr>' + row.content.map((cell) => {
      const tag = cell.type === 'tableHeader' ? 'th' : 'td';
      const paragraphs = cell.content.map((part) => micromark(inline(part.content))).join('');
      return '<' + tag + ' colspan="' + cell.attrs.colspan + '" rowspan="' + cell.attrs.rowspan + '">' + paragraphs + '</' + tag + '>';
    }).join('') + '</tr>').join('\n') + '\n</table>';
  }
  const rows = block.content.map((row) => row.content.map((cell) =>
    cell.content.map((paragraph) => inline(paragraph.content).replace(/\n/g, '<br>')).join('<br>')));
  const width = Math.max(...rows.map((row) => row.length));
  rows.splice(1, 0, Array<string>(width).fill('---'));
  return rows.map((row) => '| ' + Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ') + ' |').join('\n');
}

export function serializeTransferMarkdown(model: TransferExportDocument): Uint8Array {
  const { text, images } = markdownParts(model);
  const pieces = [text];
  for (const id of images) {
    const asset = model.images[id]!;
    pieces.push('[image-' + id + ']: <data:' + asset.mediaType + ';base64,' + Buffer.from(asset.bytes).toString('base64') + '>');
  }
  return Buffer.from(pieces.join('\n\n') + '\n');
}

export function markdownParts(model: TransferExportDocument, publicImageUrl?: (fileId: string) => string) {
  const references = new Set<string>();
  const blocks = (nodes: Block[], headingOffset = 0): string => {
    let stepNumber = 0;
    return nodes.map((block): string => {
      if (block.type !== 'step') stepNumber = 0;
      switch (block.type) {
        case 'paragraph': return inline(block.content);
        case 'heading': return '#'.repeat(block.attrs.level + headingOffset) + ' ' + inline(block.content);
        case 'orderedList':
        case 'bulletList': return list(block);
        case 'step': {
          const marker = String(++stepNumber) + '. ';
          return marker + blocks(block.content, headingOffset).replace(/\n(?=.)/g, '\n' + ' '.repeat(marker.length));
        }
        case 'callout': return blocks(block.content, headingOffset).split('\n').map((line) => '> ' + line).join('\n');
        case 'details': {
          const [title, ...body] = block.content;
          return '**' + inline(title.content) + '**\n\n' + blocks(body, headingOffset);
        }
        // EXT1-4b (решение 0345): вкладки подряд с названием, колонки одна за другой.
        case 'tabs': return block.content.map((tab) => {
          const [title, ...body] = tab.content;
          return '**' + inline(title.content) + '**\n\n' + blocks(body, headingOffset);
        }).join('\n\n');
        case 'columns': return block.content.map((column) => blocks(column.content, headingOffset)).join('\n\n');
        case 'codeBlock': {
          const contents = block.content?.[0]?.text ?? '';
          const fence = '\x60'.repeat(Math.max(2, ...(contents.match(/\x60+/g) ?? []).map((run) => run.length)) + 1);
          // DOC1-1 (решение 0490): язык в ограде, подпись строкой над кодом.
          const titleLine = block.attrs.title ? '**' + text(block.attrs.title) + '**\n\n' : '';
          return titleLine + fence + (block.attrs.language ?? '') + '\n' + contents + '\n' + fence;
        }
        case 'image': {
          const { fileId, alt, caption } = block.attrs;
          const key = fileId.toLowerCase();
          if (publicImageUrl) return '![' + text(alt ?? '') + '](<' + publicImageUrl(key) + '>)' + (caption ? '\n\n' + text(caption) : '');
          const asset = Object.hasOwn(model.images, key) ? model.images[key] : undefined;
          if (asset && transferImageExtension(asset.mediaType)) {
            const reference = 'image-' + key;
            references.add(key);
            return '![' + text(alt ?? '') + '][' + reference + ']' + (caption ? '\n\n' + text(caption) : '');
          }
          return [alt, caption].filter(Boolean).map((value) => text(value!)).join('\n\n');
        }
        case 'articleLink': {
          const number = block.attrs.articleNumber;
          const href = model.articleLinks[String(number)];
          return href ? link('#' + number, href) : '';
        }
        case 'video': return link(text(block.attrs.title), videoPageUrl(block.attrs.provider, block.attrs.videoId));
        case 'table': return table(block);
        case 'reusableBlock': return '';
      }
    }).filter(Boolean).join('\n\n');
  };

  const locale = model.locale;
  const lines = ['# ' + text(model.title)];
  if (model.scope === 'section') {
    lines.push('## ' + transferLabels[locale].contents, model.articles.map((article) =>
      '- ' + link(text(article.title), '#article-' + article.number)).join('\n'));
  }
  for (const article of model.articles) {
    const labels = transferLabels[article.locale];
    lines.push('<a id="article-' + article.number + '"></a>');
    if (model.scope === 'section' || article.title !== model.title) lines.push('## ' + text(article.title));
    if (article.sections.length) lines.push(article.sections.map(text).join(' / '));
    lines.push([
      labels.language + ' ' + article.locale,
      article.productVersion ? labels.version + ' ' + text(article.productVersion) : '',
      labels.date + ' ' + formatDate(new Date(article.publishedOn), article.locale),
      link(text(article.url), article.url),
    ].filter(Boolean).join('  \n'));
    if (article.summary) lines.push(text(article.summary));
    lines.push(blocks(article.doc.blocks, model.scope === 'section' ? 1 : 0));
  }
  return { text: lines.filter(Boolean).join('\n\n'), images: references };
}
