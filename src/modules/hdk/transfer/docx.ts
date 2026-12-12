import { formatDate } from '@/i18n/format';
import type { Block, InlineNode, ListNode } from '../doc-schema';
import { imageSize, IMAGE_SIZE_HEAD_BYTES } from '../image-size';
import { videoPageUrl } from '../video';
import { isTransferHref, transferImageExtension, transferLabels, transferLanguageTags, type TransferExportDocument, type TransferLocale } from './model';
import { writeTransferZip } from './zip';

const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const picture = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xml(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[<>&"']/g, (character) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]!);
}

function run(value: string, locale: TransferLocale, styling = ''): string {
  const language = '<w:lang w:val="' + transferLanguageTags[locale] + '"/>';
  const contents = value.split(/(\r?\n|\t)/).map((part) => {
    if (part === '\t') return '<w:tab/>';
    if (part.endsWith('\n')) return '<w:br/>';
    return '<w:t xml:space="preserve">' + xml(part) + '</w:t>';
  }).join('');
  return '<w:r><w:rPr>' + styling + language + '</w:rPr>' + contents + '</w:r>';
}

function paragraph(contents: string, props = ''): string {
  return '<w:p>' + (props ? '<w:pPr>' + props + '</w:pPr>' : '') + contents + '</w:p>';
}

function heading(contents: string, level: number): string {
  return paragraph(contents, '<w:pStyle w:val="Heading' + level + '"/>');
}

function relationships(items: string[]): string {
  return xmlHeader + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + items.join('') + '</Relationships>';
}

export async function serializeTransferDocx(model: TransferExportDocument): Promise<Uint8Array> {
  return writeTransferZip(docxEntries(model));
}

export function docxEntries(model: TransferExportDocument, dimensionsById?: ReadonlyMap<string, string>) {
  const files = new Map<string, Uint8Array>();
  const putXml = (filename: string, value: string) => files.set(filename, Buffer.from(value));
  const rels: string[] = [];
  const types = new Map<string, string>();
  const media = new Map<string, string>();
  let drawings = 0;
  const listDefinitions: string[] = [];
  const addRel = (type: string, target: string, external = false) => {
    const id = 'rId' + (rels.length + 1);
    rels.push('<Relationship Id="' + id + '" Type="' + office + '/' + type + '" Target="' + xml(target) + '"' + (external ? ' TargetMode="External"' : '') + '/>');
    return id;
  };
  addRel('styles', 'styles.xml');
  addRel('numbering', 'numbering.xml');
  const hyperlink = (label: string, href: string) => isTransferHref(href)
    ? '<w:hyperlink r:id="' + addRel('hyperlink', href, true) + '">' + label + '</w:hyperlink>'
    : label;
  const locale = model.locale;
  const language = transferLanguageTags[locale];

  const inline = (nodes: InlineNode[] = [], articleLocale: TransferLocale) => nodes.map((node) => {
    if (node.type === 'hardBreak') return '<w:r><w:br/></w:r>';
    const marks = node.marks ?? [];
    const destination = marks.find((mark) => mark.type === 'link');
    const style =
      (marks.some((mark) => mark.type === 'code') ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '') +
      (marks.some((mark) => mark.type === 'bold') ? '<w:b/>' : '') +
      (marks.some((mark) => mark.type === 'italic') ? '<w:i/>' : '') +
      (destination ? '<w:color w:val="0563C1"/><w:u w:val="single"/>' : '');
    const contents = run(node.text, articleLocale, style);
    return destination ? hyperlink(contents, destination.attrs.href) : contents;
  }).join('');

  const list = (block: ListNode, articleLocale: TransferLocale, depth = 0): string => {
    const ordered = block.type === 'orderedList';
    const id = listDefinitions.length + 1;
    const indent = (depth + 1) * 360;
    listDefinitions.push('<w:abstractNum w:abstractNumId="' + id + '"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0">' +
      '<w:start w:val="' + (ordered ? block.attrs.start : 1) + '"/><w:numFmt w:val="' + (ordered ? 'decimal' : 'bullet') + '"/>' +
      '<w:lvlText w:val="' + (ordered ? '%1.' : '•') + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + indent +
      '" w:hanging="270"/></w:pPr></w:lvl></w:abstractNum>');
    return block.content.map((item) => item.content.map((child, index) => {
      if (child.type !== 'paragraph') return list(child, articleLocale, depth + 1);
      const props = index === 0 ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + id + '"/></w:numPr>'
        : '<w:ind w:left="' + indent + '"/>';
      return paragraph(inline(child.content, articleLocale), props);
    }).join('')).join('');
  };

  const blocks = (nodes: Block[], articleLocale: TransferLocale, offset: number): string => nodes.map((block): string => {
    const localRun = (value: string, style?: string) => run(value, articleLocale, style);
    switch (block.type) {
      case 'paragraph': return paragraph(inline(block.content, articleLocale));
      case 'heading': return heading(inline(block.content, articleLocale), block.attrs.level + offset);
      case 'bulletList':
      case 'orderedList': return list(block, articleLocale);
      case 'step':
      case 'callout': return blocks(block.content, articleLocale, offset);
      case 'details': {
        const [title, ...body] = block.content;
        return paragraph(localRun(title.content?.[0]?.text ?? '', '<w:b/>')) + blocks(body, articleLocale, offset);
      }
      // EXT1-4b (решение 0345): вкладки подряд с названием, колонки одна за другой.
      case 'tabs': return block.content.map((tab) => {
        const [title, ...body] = tab.content;
        return paragraph(localRun(title.content?.[0]?.text ?? '', '<w:b/>')) + blocks(body, articleLocale, offset);
      }).join('');
      case 'columns': return block.content.map((column) => blocks(column.content, articleLocale, offset)).join('');
      case 'codeBlock': return paragraph(localRun(block.content?.[0]?.text ?? '', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>'));
      case 'articleLink': {
        const number = block.attrs.articleNumber;
        const href = model.articleLinks[String(number)];
        return href ? paragraph(hyperlink(localRun('#' + number, '<w:color w:val="0563C1"/><w:u w:val="single"/>'), href)) : '';
      }
      case 'video': return paragraph(hyperlink(localRun(block.attrs.title), videoPageUrl(block.attrs.provider, block.attrs.videoId)));
      case 'reusableBlock': return '';
      case 'image': {
        const { fileId, alt, caption } = block.attrs;
        const key = fileId.toLowerCase();
        const asset = Object.hasOwn(model.images, key) ? model.images[key] : undefined;
        const extension = asset && transferImageExtension(asset.mediaType);
        const captionText = caption ? paragraph(localRun(caption)) : '';
        if (!asset || !extension) return (alt ? paragraph(localRun(alt)) : '') + captionText;
        let relationship = media.get(key);
        if (!relationship) {
          const target = 'media/image' + (media.size + 1) + '.' + extension;
          files.set('word/' + target, asset.bytes);
          types.set(extension, asset.mediaType);
          relationship = addRel('image', target);
          media.set(key, relationship);
        }
        const description = xml(alt ?? '');
        const dimensions = dimensionsById?.get(key) ?? imageExtent(asset.bytes, asset.mediaType);
        const instance = ++drawings;
        return paragraph('<w:r><w:drawing><wp:inline><wp:extent' + dimensions + '/>' +
          '<wp:docPr id="' + instance + '" name="Image ' + instance + '" descr="' + description + '"/>' +
          '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
          '<a:graphic><a:graphicData uri="' + picture + '"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Image ' + instance +
          '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + relationship +
          '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext' + dimensions +
          '/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>') + captionText;
      }
      case 'table': return table(block, articleLocale, inline);
    }
  }).join('');

  const body = [heading(run(model.title, locale), 1)];
  if (model.scope === 'section') {
    body.push(heading(run(transferLabels[locale].contents, locale), 2));
    for (const article of model.articles) {
      body.push(paragraph('<w:hyperlink w:anchor="article_' + article.number + '">' + run(article.title, article.locale) + '</w:hyperlink>'));
    }
  }
  for (const [index, article] of model.articles.entries()) {
    const bookmark = '<w:bookmarkStart w:id="' + index + '" w:name="article_' + article.number + '"/>';
    if (model.scope === 'section' || article.title !== model.title) {
      body.push(heading(bookmark + run(article.title, article.locale) + '<w:bookmarkEnd w:id="' + index + '"/>', 2));
    }
    const labels = transferLabels[article.locale];
    if (article.sections.length) body.push(paragraph(run(article.sections.join(' / '), article.locale)));
    if (article.productVersion) body.push(paragraph(run(labels.version + ' ' + article.productVersion, article.locale)));
    body.push(paragraph(run(labels.date + ' ' + formatDate(new Date(article.publishedOn), article.locale), article.locale)));
    body.push(paragraph(hyperlink(run(article.url, article.locale), article.url)));
    if (article.summary) body.push(paragraph(run(article.summary, article.locale)));
    body.push(blocks(article.doc.blocks, article.locale, model.scope === 'section' ? 1 : 0));
  }

  putXml('word/document.xml', xmlHeader + '<w:document xmlns:w="' + word + '" xmlns:r="' + office +
    '" xmlns:a="' + drawing + '" xmlns:pic="' + picture +
    '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>' + body.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="990" w:right="990" w:bottom="990" w:left="990" w:header="420" w:footer="420" w:gutter="0"/></w:sectPr></w:body></w:document>');
  putXml('word/styles.xml', xmlHeader + '<w:styles xmlns:w="' + word + '"><w:docDefaults><w:rPrDefault><w:rPr><w:lang w:val="' +
    language + '"/></w:rPr></w:rPrDefault></w:docDefaults>' + [1, 2, 3, 4].map((level) =>
      '<w:style w:type="paragraph" w:styleId="Heading' + level + '"><w:name w:val="heading ' + level +
      '"/><w:pPr><w:keepNext/><w:outlineLvl w:val="' + (level - 1) + '"/></w:pPr><w:rPr><w:b/><w:sz w:val="' +
      (38 - level * 4) + '"/></w:rPr></w:style>').join('') + '</w:styles>');
  putXml('word/numbering.xml', xmlHeader + '<w:numbering xmlns:w="' + word + '">' + listDefinitions.join('') + listDefinitions.map((_, index) =>
    '<w:num w:numId="' + (index + 1) + '"><w:abstractNumId w:val="' + (index + 1) + '"/></w:num>').join('') + '</w:numbering>');
  putXml('word/_rels/document.xml.rels', relationships(rels));
  putXml('_rels/.rels', relationships(['<Relationship Id="rId1" Type="' + office + '/officeDocument" Target="word/document.xml"/>']));
  putXml('[Content_Types].xml', xmlHeader + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    [...types].map(([extension, type]) => '<Default Extension="' + extension + '" ContentType="' + type + '"/>').join('') +
    ['document', 'styles', 'numbering'].map((part) => '<Override PartName="/word/' + part +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' + (part === 'document' ? 'document.main' : part) + '+xml"/>').join('') + '</Types>');
  return files;
}

export function imageExtent(bytes: Uint8Array, mediaType: string): string {
  const size = imageSize(bytes.subarray(0, IMAGE_SIZE_HEAD_BYTES), mediaType);
  const { width, height } = size ?? { width: 600, height: 400 };
  const scale = Math.min(1, 640 / width, 850 / height) * 9525;
  return ' cx="' + Math.max(1, Math.round(width * scale)) + '" cy="' + Math.max(1, Math.round(height * scale)) + '"';
}

function table(
  block: Extract<Block, { type: 'table' }>,
  locale: TransferLocale,
  inline: (nodes: InlineNode[] | undefined, locale: TransferLocale) => string,
): string {
  const spans = new Map<number, { width: number; until: number }>();
  const cell = (width: number, merge: string, contents: string) => '<w:tc><w:tcPr>' +
    (width > 1 ? '<w:gridSpan w:val="' + width + '"/>' : '') + merge + '</w:tcPr>' + contents + '</w:tc>';
  let columns = 0;
  const rows = block.content.map((row, rowIndex) => {
    let column = 0;
    let cells = '';
    const continueSpans = () => {
      for (let span = spans.get(column); span && span.until > rowIndex; span = spans.get(column)) {
        cells += cell(span.width, '<w:vMerge/>', paragraph(''));
        column += span.width;
      }
    };
    for (const entry of row.content) {
      continueSpans();
      const { colspan, rowspan } = entry.attrs;
      if (rowspan > 1) spans.set(column, { width: colspan, until: rowIndex + rowspan });
      cells += cell(colspan, rowspan > 1 ? '<w:vMerge w:val="restart"/>' : '', entry.content.map((p) => paragraph(inline(p.content, locale))).join(''));
      column += colspan;
    }
    continueSpans();
    columns = Math.max(column, columns);
    return '<w:tr>' + (row.content.every((entry) => entry.type === 'tableHeader') ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + cells + '</w:tr>';
  }).join('');
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => '<w:' + side + ' w:val="single" w:sz="4"/>').join('');
  return '<w:tbl><w:tblPr><w:tblBorders>' + borders + '</w:tblBorders></w:tblPr><w:tblGrid>' +
    '<w:gridCol/>'.repeat(columns) + '</w:tblGrid>' + rows + '</w:tbl>';
}
