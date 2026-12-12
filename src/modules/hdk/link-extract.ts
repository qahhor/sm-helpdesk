import type { SolutionDoc } from './doc-schema';
import { ARTICLE_NUMBER_MAX, type LinkKind } from './pref';

// Ссылки документа для проверки (веха K5, задача 12; UX-W-19, решение 18 плана K5). Чистая функция без базы и сети: её
// зовут задача kb.links, ночной обход и пункт готовности "ссылки". Ссылка ищется там, где её видит читатель: отметка
// ссылки и адрес в тексте абзаца или заголовка (в том числе внутри шагов, списков, предупреждений, ячеек и
// сворачиваемых блоков) и блок "ссылка на статью". Текст с отметкой code, блок кода, подписи, описания изображений и
// названия видео адресом для перехода не становятся и не проверяются. mailto и tel в документ ссылкой не попадают
// (isAllowedHref), а в тексте их правило адреса не находит.
//
// Внутренняя ссылка это статья портала: блок articleLink (адрес article:<номер>), путь /help/a/<номер> или
// /kb/a/<номер> с языком или без, тот же путь на узле самого портала. Её проверяет база, а не сеть. Прочие пути портала
// (кабинет, разделы) не проверяются. Остальное внешнее: на сеть пойдут только домены из kb.allowed_domains.

export type ExtractedLink = { blockId: string; href: string; kind: LinkKind; articleNumber: number | null };

/** Адрес в тексте: то же правило, что у проверки текста перед публикацией (checks.ts). */
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/gi;
const TRAILING = /[.,;:!?)\]]+$/;
/** Путь статьи портала: /help/a/12-slug или /ru/kb/a/12, дальше только якорь, запрос или косая черта. */
const ARTICLE_PATH = /^\/(?:(?:ru|uz|en)\/)?(?:help|kb)\/a\/([1-9][0-9]{0,11})(?:-[a-z0-9-]*)?(?:[/?#].*)?$/;

type InlineNode = { type: string; text?: string; marks?: { type: string; attrs?: { href?: string } }[] };
type AnyNode = { type: string; attrs?: { id?: unknown; articleNumber?: unknown }; content?: unknown[] };

/** Номер статьи из пути портала; не путь статьи: null. */
function articleOfPath(path: string): number | null {
  const match = ARTICLE_PATH.exec(path);
  if (!match) return null;
  const number = Number(match[1]);
  return number <= ARTICLE_NUMBER_MAX ? number : null;
}

/** Вид ссылки по адресу; null: не проверяется (прочий путь портала, неразборчивый адрес). */
function classify(href: string, portalHosts: ReadonlySet<string>): Omit<ExtractedLink, 'blockId'> | null {
  if (href.startsWith('/') && !href.startsWith('//')) {
    const number = articleOfPath(href);
    return number === null ? null : { href, kind: 'internal', articleNumber: number };
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (portalHosts.has(url.hostname.toLowerCase())) {
    const number = articleOfPath(`${url.pathname}${url.search}${url.hash}`);
    return number === null ? null : { href, kind: 'internal', articleNumber: number };
  }
  return { href, kind: 'external', articleNumber: null };
}

/**
 * Ссылки документа по порядку появления, без повторов внутри блока. portalHosts: узлы самого портала (адрес HUB_URL),
 * полный адрес статьи на них считается внутренней ссылкой.
 */
export function extractLinks(doc: SolutionDoc, opts: { portalHosts?: readonly string[] } = {}): ExtractedLink[] {
  const hosts = new Set((opts.portalHosts ?? []).map((host) => host.toLowerCase()));
  const out: ExtractedLink[] = [];
  const seen = new Set<string>();
  const add = (blockId: string, href: string) => {
    const found = href.startsWith('article:') ? { href, kind: 'internal' as const, articleNumber: Number(href.slice('article:'.length)) } : classify(href, hosts);
    if (!found) return;
    const key = `${blockId}\n${found.href}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ blockId, ...found });
  };
  const inline = (blockId: string, content: unknown[] | undefined) => {
    for (const child of content ?? []) {
      const node = child as InlineNode;
      if (node.type !== 'text') continue;
      const marks = node.marks ?? [];
      const href = marks.find((mark) => mark.type === 'link')?.attrs?.href;
      if (href) add(blockId, href);
      // Код читатель не открывает ссылкой; текст под отметкой ссылки уже представлен её адресом.
      if (href || marks.some((mark) => mark.type === 'code')) continue;
      for (const match of (node.text ?? '').matchAll(URL_IN_TEXT)) {
        const raw = match[0].replace(TRAILING, '');
        add(blockId, /^www\./i.test(raw) ? `https://${raw}` : raw);
      }
    }
  };
  const walk = (node: AnyNode) => {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : null;
    if (node.type === 'articleLink' && id && typeof node.attrs?.articleNumber === 'number') {
      add(id, `article:${node.attrs.articleNumber}`);
      return;
    }
    // Блок кода, изображение, видео и повторно используемый блок: адресов для перехода нет.
    if (node.type === 'codeBlock' || node.type === 'image' || node.type === 'video' || node.type === 'reusableBlock') return;
    if ((node.type === 'paragraph' || node.type === 'heading') && id) {
      inline(id, node.content);
      return;
    }
    // Заголовок сворачиваемого блока текстом без отметок: адрес в нём не ссылка.
    if (node.type === 'detailsSummary' || node.type === 'tabTitle') return;
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as AnyNode);
  };
  for (const block of doc.blocks) walk(block as unknown as AnyNode);
  return out;
}
