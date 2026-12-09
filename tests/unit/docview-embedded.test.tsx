import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { DocView } from '@/ui/doc/DocView';

// Статья внутри виджета (UX6, К10, решение 0319): ссылка на страницу портала из текста открывается в новой вкладке
// по полному адресу портала, а не уводит фрейм виджета. Вне виджета ссылка прежняя.

const doc = {
  version: 1,
  blocks: [{ type: 'paragraph', attrs: { id: 'p000000001' }, content: [{ type: 'text', text: 'Новое обращение', marks: [{ type: 'link', attrs: { href: '/tickets/new' } }] }] }],
} as unknown as SolutionDoc;
const labels = { warning: 'Внимание', info: 'Совет', step: (n: number) => `Шаг ${n}` };

test('в виджете ссылка "/..." ведёт на полный адрес портала в новой вкладке', () => {
  const html = renderToStaticMarkup(<DocView doc={doc} labels={labels} internalHref={(path) => `https://hub.example${path}`} />);
  expect(html).toContain('href="https://hub.example/tickets/new"');
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noopener noreferrer"');
});

test('в кабинете ссылка "/..." остаётся переходом внутри портала', () => {
  const html = renderToStaticMarkup(<DocView doc={doc} labels={labels} />);
  expect(html).toContain('href="/tickets/new"');
  expect(html).not.toContain('target=');
});
