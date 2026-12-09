import ReactMarkdown from 'react-markdown';
import { type RichNode, SAFE_LINK } from '@/lib/rich-text';
import { type MdNode, showHidden } from './markdown';

// Текст переписки деревом для виджета (UX6, К9, решение 0319). Разбор тот же, что у <Markdown> кабинета: тот же
// разборщик и то же правило showHidden (решение 0148: всё, что разметка прячет, показывается текстом). Дерево
// снимается последним плагином remark, вывод React отбрасывается. Узлы вне малого набора становятся текстом.

const textOf = (node: MdNode): string => node.value ?? node.alt ?? (node.children ?? []).map(textOf).join('');

function convert(nodes: MdNode[] | undefined): RichNode[] {
  const out: RichNode[] = [];
  for (const node of nodes ?? []) {
    switch (node.type) {
      case 'text':
        out.push({ t: 'text', v: node.value ?? '' });
        break;
      // HTML из текста не исполняется: показывается текстом, как в кабинете.
      case 'html':
        out.push({ t: 'text', v: node.value ?? '' });
        break;
      case 'break':
        out.push({ t: 'br' });
        break;
      case 'inlineCode':
        out.push({ t: 'code', v: node.value ?? '' });
        break;
      case 'code':
        out.push({ t: 'pre', v: node.value ?? '' });
        break;
      case 'paragraph':
        out.push({ t: 'p', c: convert(node.children) });
        break;
      // Заголовок в переписке: абзац с выделением, без уровней.
      case 'heading':
        out.push({ t: 'p', c: [{ t: 'strong', c: convert(node.children) }] });
        break;
      case 'list':
        out.push({ t: (node as { ordered?: boolean }).ordered ? 'ol' : 'ul', c: convert(node.children) });
        break;
      case 'listItem':
        out.push({ t: 'li', c: convert(node.children) });
        break;
      case 'strong':
        out.push({ t: 'strong', c: convert(node.children) });
        break;
      case 'emphasis':
        out.push({ t: 'em', c: convert(node.children) });
        break;
      case 'blockquote':
        out.push({ t: 'quote', c: convert(node.children) });
        break;
      case 'link':
        if (SAFE_LINK.test((node.url ?? '').trim())) out.push({ t: 'a', href: node.url!.trim(), c: convert(node.children) });
        else out.push(...convert(node.children));
        break;
      // Определение сноски уже показано абзацем после себя (showHidden), разделитель не нужен.
      case 'definition':
      case 'thematicBreak':
        break;
      // Картинка по сноске: подпись (адрес показан в определении), ссылка по сноске: её текст.
      case 'imageReference':
        out.push({ t: 'text', v: node.alt ?? '' });
        break;
      default:
        out.push({ t: 'text', v: textOf(node) });
    }
  }
  return out;
}

export function markdownTree(text: string): RichNode[] {
  let root: MdNode | null = null;
  const capture = () => (tree: MdNode) => {
    root = tree;
  };
  ReactMarkdown({ children: text, remarkPlugins: [showHidden, capture] });
  const captured = root as MdNode | null;
  return captured ? convert(captured.children) : [{ t: 'text', v: text }];
}
