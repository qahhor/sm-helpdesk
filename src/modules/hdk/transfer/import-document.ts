import 'server-only';
import { randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import { isAllowedDomain } from '../checks';
import { isAllowedHref } from '../doc-rules';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { stepsFromFirstOrderedList } from './steps';

type ImportNode = {
  type: string;
  attrs?: object;
  content?: ImportNode[];
  marks?: { type: string; attrs?: { href: string } }[];
};

export function importedDocument(input: {
  document: SolutionDoc;
  sourceKey: string;
  baseUrl?: URL;
  media: ReadonlyMap<string, string>;
  targets: ReadonlyMap<string, number>;
  domains: readonly string[];
  warnings?: Set<string>;
  /** Статья вида "инструкция": первый нумерованный список верхнего уровня становится шагами (steps.ts). */
  steps?: boolean;
}): SolutionDoc | null {
  const linked = new Set<number>();
  const keyOf = (href: string) => {
    if (href.startsWith('#')) return null;
    if (input.baseUrl) {
      const url = new URL(href, input.baseUrl);
      url.hash = '';
      return url.href;
    }
    const path = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? '');
    return path && !/^[a-z]+:/i.test(path) && !path.startsWith('/') ? posix.normalize(posix.join(posix.dirname(input.sourceKey), path)) : null;
  };
  const visit = (node: ImportNode): ImportNode | null => {
    if (node.type === 'image') {
      const original = node.attrs && 'fileId' in node.attrs ? node.attrs.fileId : null;
      const fileId = typeof original === 'string' ? input.media.get(original) : undefined;
      return fileId ? { ...node, attrs: { ...node.attrs, fileId } } : null;
    }
    const out = { ...node };
    if (node.content) out.content = node.content.map(visit).filter((child) => child !== null);
    if (node.marks) {
      out.marks = node.marks.flatMap((mark) => {
        if (mark.type !== 'link' || !mark.attrs) return [mark];
        const href = mark.attrs.href;
        try {
          const key = keyOf(href);
          const number = key ? input.targets.get(key) : undefined;
          if (number) {
            linked.add(number);
            return [];
          }
          const absolute = new URL(href);
          if (isAllowedHref(href) && isAllowedDomain(absolute.hostname, input.domains)) return [mark];
        } catch {
          // Относительная ссылка без цели внутри пакета сохраняется как текст.
        }
        input.warnings?.add(`link_unresolved:${href.split(/[?#]/, 1)[0]?.slice(0, 180) ?? ''}`);
        return [];
      });
    }
    return out;
  };
  const visited = input.document.blocks.map((block) => visit(block)).filter((block) => block !== null);
  const blocks = input.steps ? (stepsFromFirstOrderedList(visited as unknown as SolutionDoc['blocks']) as unknown as ImportNode[]) : visited;
  const links = [...linked].map((articleNumber) => ({ type: 'articleLink', attrs: { id: randomBytes(12).toString('base64url'), articleNumber } }));
  const parsed = safeParseSolutionDoc({ version: 1, blocks: [...blocks, ...links] });
  return parsed.success ? parsed.data : null;
}
