// Текст переписки для виджета (UX6, К9, решение 0319): дерево малого набора узлов вместо HTML. Сервер строит его
// из Markdown тем же разборщиком, что кабинет (src/ui/components/markdown-tree.ts), виджет рисует своими элементами
// (src/ui/widget/RichText.tsx), не загружая react-markdown.

export type RichNode =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'code'; v: string }
  | { t: 'pre'; v: string }
  | { t: 'a'; href: string; c: RichNode[] }
  | { t: 'p' | 'ul' | 'ol' | 'li' | 'strong' | 'em' | 'quote'; c: RichNode[] };

/** Ссылки только http, https и mailto, как в кабинете (раздел 14.3, решение 0148). */
export const SAFE_LINK = /^(?:https?:|mailto:)/i;
