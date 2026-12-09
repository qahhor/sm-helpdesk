import { Fragment, type ReactNode } from 'react';
import { type RichNode, SAFE_LINK } from '@/lib/rich-text';
import { cn } from '@/ui/cn';

// Текст переписки в виджете (UX6, К9, решение 0319): дерево от сервера своими элементами. Вид как у <Markdown>
// кабинета, ссылки только http, https и mailto в новой вкладке без передачи адреса страницы.

function render(nodes: RichNode[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.t) {
      case 'text':
        return <Fragment key={index}>{node.v}</Fragment>;
      case 'br':
        return <br key={index} />;
      case 'code':
        return <code key={index}>{node.v}</code>;
      case 'pre':
        return (
          <pre key={index}>
            <code>{node.v}</code>
          </pre>
        );
      case 'a':
        return SAFE_LINK.test(node.href) ? (
          <a key={index} href={node.href} target="_blank" rel="noopener noreferrer nofollow">
            {render(node.c)}
          </a>
        ) : (
          <span key={index}>{render(node.c)}</span>
        );
      case 'p':
        return <p key={index}>{render(node.c)}</p>;
      case 'ul':
        return <ul key={index}>{render(node.c)}</ul>;
      case 'ol':
        return <ol key={index}>{render(node.c)}</ol>;
      case 'li':
        return <li key={index}>{render(node.c)}</li>;
      case 'strong':
        return <strong key={index}>{render(node.c)}</strong>;
      case 'em':
        return <em key={index}>{render(node.c)}</em>;
      case 'quote':
        return <blockquote key={index}>{render(node.c)}</blockquote>;
      default:
        return null;
    }
  });
}

export function RichText({ nodes, className }: { nodes: RichNode[]; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 break-words [&_a]:text-link [&_a]:underline [&_code]:rounded-control [&_code]:bg-card-soft [&_code]:px-1',
        '[&_ol]:list-decimal [&_ol]:ps-5 [&_ul]:list-disc [&_ul]:ps-5 [&_pre]:overflow-x-auto [&_blockquote]:border-s-2 [&_blockquote]:border-border [&_blockquote]:ps-3',
        className,
      )}
    >
      {render(nodes)}
    </div>
  );
}
