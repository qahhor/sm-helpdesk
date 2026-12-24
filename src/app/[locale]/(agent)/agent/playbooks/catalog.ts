import { normalize } from '@/lib/search-words';
export { highlightParts } from '@/lib/search-words';

type Scope = { moduleId: string | null; type: string };
export type GuideSource = Scope & { bookId: string; items: string[]; owner: string };
type Article = Scope & { number: number; title: string; locale?: string; published: boolean; items?: string[]; flagged?: boolean };
type Names = { modules: Record<string, string>; types: Record<string, string>; general: string; missing: string };

export const guideAnchor = (moduleId: string | null, type: string) => `regulation-${moduleId ?? 'general'}-${type}`;
const key = (scope: Scope) => guideAnchor(scope.moduleId, scope.type);

// Одна инструкция на пару модуля и типа. Пока доступна лишь привязка черновика, работают пункты прежней памятки.
export function combineGuides(books: GuideSource[], articles: Article[], names: Names) {
  const sources = new Map(books.map((book) => [key(book), book]));
  const bindings = new Map(articles.map((article) => [key(article), article]));
  return [...new Map([...books, ...articles].map((row) => [key(row), row]))].map(([pair, { moduleId, type }]) => {
    const book = sources.get(pair);
    const article = bindings.get(pair);
    const published = article?.published === true && article.items !== undefined;
    const items = published ? article.items! : book?.items ?? [];
    const name = moduleId ? names.modules[moduleId] ?? names.missing : names.general;
    const typeName = names.types[type] ?? type;
    const owner = published ? '' : book?.owner ?? '';
    const title = article?.title || '';
    const id = book ? 'playbook-' + book.bookId : pair;
    const index = normalize([name, typeName, title, owner, article && '#' + article.number, ...items].join(' '));
    return { id, moduleId, name, type, typeName, items, owner, index, article, published };
  });
}

export type Guide = ReturnType<typeof combineGuides>[number];

import { compileSearch } from '@/lib/search';

export function findGuides(guides: Guide[], query: string, scope: string, type: string) {
  const match = compileSearch(query);
  return guides.filter((guide) =>
    (!scope || scope === (guide.moduleId ?? 'general')) &&
    (!type || type === guide.type) &&
    match(guide.index) !== null,
  );
}
