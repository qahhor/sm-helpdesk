import { posix } from 'node:path';
import { TransferError } from './errors';

type XmlNode = { name: string; attrs: Record<string, string>; children: (XmlNode | string)[] };
type ListSpec = { id: string; depth: number; list: 'ol' | 'ul'; start: number };
type WordParagraph = { html: string; list?: ListSpec };
type WordCell = { html: string; colspan: number; rowspan: number; merge: string; header: boolean };

const reader = new TextDecoder('utf-8', { fatal: true });
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#(?:x[0-9a-fA-F]+|\d+)|amp|lt|gt|quot|apos);/g, (_, code: string) => {
    if (code[0] !== '#') return ENTITIES[code];
    const number = code[1] === 'x' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    return number > 0 && number <= 0x10ffff && (number < 0xd800 || number > 0xdfff) ? String.fromCodePoint(number) : '';
  });
}

function encode(text: string): string {
  return text.replace(/[<>&"']/g, (value) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[value]!);
}

function local(qualified: string): string {
  return qualified.split(':').at(-1)!;
}

/** Parse the small, non-executable XML subset used in Word package parts. */
function readPart(bytes: Uint8Array | undefined): XmlNode {
  const data = bytes
    ? (bytes[0] === 0xff && bytes[1] === 0xfe ? new TextDecoder('utf-16le', { fatal: true }).decode(bytes)
      : bytes[0] === 0xfe && bytes[1] === 0xff ? new TextDecoder('utf-16be', { fatal: true }).decode(bytes)
        : reader.decode(bytes))
    : '';
  const root: XmlNode = { name: '', attrs: Object.create(null), children: [] };
  const stack = [root];
  const tagPattern = /<\?[^]*?\?>|<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\/?[A-Za-z_][\w.:\-]*(?:\s+[A-Za-z_][\w.:\-]*\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>|[^<]+/gy;
  const attrPattern = /([A-Za-z_][\w.:\-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let offset = 0;
  let count = 0;
  while (offset < data.length) {
    const match = tagPattern.exec(data);
    if (!match || stack.length > 90 || ++count > 500_000) throw new TransferError('docx_invalid');
    offset = tagPattern.lastIndex;
    const token = match[0];
    const parent = stack.at(-1)!;
    if (token[0] !== '<') parent.children.push(decode(token));
    else if (token.startsWith('<![CDATA[')) parent.children.push(token.slice(9, -3));
    else if (token.startsWith('<?') || token.startsWith('<!--')) continue;
    else if (token.startsWith('</')) {
      if (parent.name !== local(token.slice(2, -1).trim()) || stack.length === 1) throw new TransferError('docx_invalid');
      stack.pop();
    } else {
      const tag = /^<([^\s/>]+)/.exec(token)!;
      const node: XmlNode = { name: local(tag[1]), attrs: Object.create(null), children: [] };
      for (const attr of token.slice(tag[0].length).matchAll(attrPattern)) node.attrs[local(attr[1])] = decode(attr[2] ?? attr[3]);
      parent.children.push(node);
      if (!token.endsWith('/>')) stack.push(node);
    }
  }
  if (stack.length !== 1) throw new TransferError('docx_invalid');
  return root;
}

function nodes(node: XmlNode | undefined, name?: string): XmlNode[] {
  return node?.children.filter((child): child is XmlNode => typeof child !== 'string' && (!name || child.name === name)) ?? [];
}

function child(node: XmlNode | undefined, name: string): XmlNode | undefined {
  return nodes(node, name)[0];
}

function find(node: XmlNode, names: Set<string>): XmlNode | undefined {
  for (const nested of nodes(node)) {
    if (names.has(nested.name)) return nested;
    const found = find(nested, names);
    if (found) return found;
  }
}

function value(node: XmlNode | undefined, name: string): string {
  return child(node, name)?.attrs.val ?? '';
}

function safeNumber(raw: string | undefined, fallback: number, max: number): number {
  const result = Number(raw);
  return raw && Number.isInteger(result) ? Math.min(max, Math.max(0, result)) : fallback;
}

function imagePath(target: string): string | undefined {
  try {
    const decoded = decodeURIComponent(target);
    if (/[\\:\u0000-\u001f]/.test(decoded)) return;
    const path = decoded.startsWith('/') ? posix.normalize(decoded.slice(1)) : posix.normalize(posix.join('word', decoded));
    if (path.startsWith('word/media/')) return path;
  } catch {
    return;
  }
}

export function extractDocxHtml(files: ReadonlyMap<string, Uint8Array>, oversized: ReadonlySet<string>): { html: string; warnings: string[] } {
  if (!files.has('word/document.xml')) throw new TransferError('docx_invalid');
  const body = child(child(readPart(files.get('word/document.xml')), 'document'), 'body');
  if (!body) throw new TransferError('docx_invalid');
  const relationships = new Map(nodes(child(readPart(files.get('word/_rels/document.xml.rels')), 'Relationships'), 'Relationship')
    .map((relation) => [relation.attrs.Id, relation]));
  const styles = new Map(nodes(child(readPart(files.get('word/styles.xml')), 'styles'), 'style')
    .map((style) => [style.attrs.styleId, style]));
  const numbering = child(readPart(files.get('word/numbering.xml')), 'numbering');
  const listIds = new Map(nodes(numbering, 'num').map((num) => [num.attrs.numId, num]));
  const abstractIds = new Map(nodes(numbering, 'abstractNum').map((num) => [num.attrs.abstractNumId, nodes(num, 'lvl')]));
  const warnings = new Set<string>();

  function image(node: XmlNode): string {
    const reference = find(node, new Set(['blip', 'imagedata']));
    const relation = reference && relationships.get(reference.attrs.embed || reference.attrs.link || reference.attrs.id);
    const target = relation?.attrs.Target;
    const source = target && relation.attrs.TargetMode !== 'External' ? imagePath(target) : undefined;
    const alt = find(node, new Set(['docPr']))?.attrs.descr || '';
    if (source && oversized.has(source)) {
      warnings.add('image_too_large:' + posix.basename(source));
      return encode(alt);
    }
    if (!source || !files.has(source)) {
      warnings.add('missing_image');
      return encode(alt);
    }
    return '<img src="' + encode(source) + '" alt="' + encode(alt) + '">';
  }

  function inlines(parent: XmlNode): string {
    return nodes(parent).map((node): string => {
      switch (node.name) {
        case 't': return encode(node.children.filter((part): part is string => typeof part === 'string').join(''));
        case 'tab': return ' ';
        case 'br':
        case 'cr': return '<br>';
        case 'drawing':
        case 'pict': return image(node);
        case 'hyperlink': {
          const relation = relationships.get(node.attrs.id);
          const target = relation?.attrs.Type?.endsWith('/hyperlink') ? relation.attrs.Target : node.attrs.anchor ? '#' + node.attrs.anchor : '';
          const inner = inlines(node);
          return target ? '<a href="' + encode(target) + '">' + inner + '</a>' : inner;
        }
        case 'r': {
          const props = child(node, 'rPr');
          const hasMark = (name: string) => {
            const mark = child(props, name);
            return mark && !/^(?:false|off|0)$/.test(mark.attrs.val);
          };
          let html = inlines(node);
          if (hasMark('b')) html = '<strong>' + html + '</strong>';
          if (hasMark('i')) html = '<em>' + html + '</em>';
          if (hasMark('u') || hasMark('strike')) warnings.add('unsupported:word_mark');
          return html;
        }
        case 'rPr':
        case 'pPr':
        case 'bookmarkStart':
        case 'bookmarkEnd':
        case 'proofErr': return '';
        case 'ins':
        case 'smartTag':
        case 'fldSimple': return inlines(node);
        case 'AlternateContent': {
          const branch = child(node, 'Choice') ?? child(node, 'Fallback');
          return branch ? inlines(branch) : '';
        }
        case 'del': return '';
        default:
          warnings.add('unsupported:word_inline');
          return '';
      }
    }).join('');
  }

  function paragraph(node: XmlNode): WordParagraph {
    const props = child(node, 'pPr');
    const styleId = value(props, 'pStyle');
    const style = styles.get(styleId);
    const styleName = child(style, 'name')?.attrs.val || styleId;
    const outline = value(props, 'outlineLvl') || value(child(style, 'pPr'), 'outlineLvl');
    const heading = /^(?:heading|заголовок)\s*([1-6])$/i.exec(styleName)?.[1];
    const tag = /^title$/i.test(styleName) ? 'h1' : heading ? 'h' + heading : /^[0-5]$/.test(outline) ? 'h' + (Number(outline) + 1) : 'p';
    const number = child(props, 'numPr') ?? child(child(style, 'pPr'), 'numPr');
    const id = value(number, 'numId');
    const html = '<' + tag + '>' + inlines(node) + '</' + tag + '>';
    if (!id || id === '0') return { html };
    const instance = listIds.get(id);
    const level = value(number, 'ilvl') || '0';
    const override = nodes(instance, 'lvlOverride').find((entry) => entry.attrs.ilvl === level);
    const definition = child(override, 'lvl') ?? abstractIds.get(value(instance, 'abstractNumId'))?.find((entry) => entry.attrs.ilvl === level);
    const kind = value(definition, 'numFmt');
    const indent = safeNumber(child(child(definition, 'pPr'), 'ind')?.attrs.left, 0, 100_000);
    const sourceDepth = safeNumber(level, 0, 8);
    const depth = sourceDepth || Math.max(0, Math.round(indent / 360) - 1);
    const start = safeNumber(value(override, 'startOverride') || value(definition, 'start'), 1, 10_000);
    return { html, list: { id, depth, list: kind === 'bullet' ? 'ul' : 'ol', start } };
  }

  function sequence(content: XmlNode[], depth = 0): string {
    if (depth > 12) {
      warnings.add('word_container_limit');
      return '';
    }
    let html = '';
    const stack: ListSpec[] = [];
    const closeTo = (level: number) => {
      while (stack.length > level) html += '</li></' + stack.pop()!.list + '>';
    };
    for (const node of content) {
      if (node.name === 'p') {
        const item = paragraph(node);
        if (!item.list) {
          closeTo(0);
          html += item.html;
        } else {
          const list = item.list;
          const level = Math.min(list.depth, stack.length);
          closeTo(level + 1);
          if (stack[level]?.id === list.id) html += '</li><li>';
          else {
            closeTo(level);
            html += '<' + list.list + (list.list === 'ol' ? ' start="' + list.start + '"' : '') + '><li>';
            stack.push(list);
          }
          html += item.html;
        }
      } else {
        closeTo(0);
        if (node.name === 'tbl') html += table(node, depth + 1);
        else if (node.name === 'sdt') html += sequence(nodes(child(node, 'sdtContent')), depth + 1);
        else if (node.name !== 'sectPr') warnings.add('unsupported:word_block');
      }
    }
    closeTo(0);
    return html;
  }

  function table(node: XmlNode, depth: number): string {
    const active = new Map<number, WordCell>();
    return '<table>' + nodes(node, 'tr').slice(0, 201).map((row) => {
      const rowProps = child(row, 'trPr');
      const header = !!child(rowProps, 'tblHeader');
      let column = 0;
      const output: WordCell[] = [];
      for (const cell of nodes(row, 'tc').slice(0, 21)) {
        const props = child(cell, 'tcPr');
        const previous = active.get(column);
        const colspan = Math.max(1, safeNumber(value(props, 'gridSpan'), previous?.colspan ?? 1, 20));
        const vMerge = child(props, 'vMerge');
        const merge = vMerge?.attrs.val ?? (vMerge ? 'continue' : '');
        if (merge === 'continue' && previous) previous.rowspan++;
        else {
          const rendered: WordCell = {
            html: sequence(nodes(cell).filter((child) => child.name !== 'tcPr'), depth),
            rowspan: 1, colspan, merge, header,
          };
          output.push(rendered);
          if (merge === 'restart') active.set(column, rendered);
          else active.delete(column);
        }
        column += colspan;
      }
      for (const key of active.keys()) if (key >= column) active.delete(key);
      return output;
    }).map((row) => '<tr>' + row.map((cell) => {
      const tag = cell.header ? 'th' : 'td';
      return '<' + tag + ' colspan="' + cell.colspan + '" rowspan="' + cell.rowspan + '">' + cell.html + '</' + tag + '>';
    }).join('') + '</tr>').join('') + '</table>';
  }

  const html = sequence(nodes(body));
  return { html, warnings: [...warnings] };
}
