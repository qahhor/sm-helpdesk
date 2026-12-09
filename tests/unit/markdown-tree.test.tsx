import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { markdownTree } from '@/ui/components/markdown-tree';
import { RichText } from '@/ui/widget/RichText';

// Текст переписки в виджете (UX6, К9, решение 0319): сервер разбирает Markdown тем же разборщиком и с теми же
// правилами, что кабинет (решение 0148), и отдаёт виджету дерево из малого набора узлов. HTML в ответ не попадает,
// виджет рисует дерево своими элементами без react-markdown в пакете.

test('абзац, список, выделение, код и ссылка становятся узлами дерева', () => {
  const tree = markdownTree('Сделайте так:\n\n1. Откройте **Склад**\n2. Нажмите `Провести`\n\nСм. [справку](https://help.smartup.uz/a/1).');
  expect(tree).toEqual([
    { t: 'p', c: [{ t: 'text', v: 'Сделайте так:' }] },
    {
      t: 'ol',
      c: [
        { t: 'li', c: [{ t: 'p', c: [{ t: 'text', v: 'Откройте ' }, { t: 'strong', c: [{ t: 'text', v: 'Склад' }] }] }] },
        { t: 'li', c: [{ t: 'p', c: [{ t: 'text', v: 'Нажмите ' }, { t: 'code', v: 'Провести' }] }] },
      ],
    },
    { t: 'p', c: [{ t: 'text', v: 'См. ' }, { t: 'a', href: 'https://help.smartup.uz/a/1', c: [{ t: 'text', v: 'справку' }] }, { t: 'text', v: ' (https://help.smartup.uz/a/1)' }, { t: 'text', v: '.' }] },
  ]);
});

test('HTML из текста остаётся текстом, опасная ссылка не становится ссылкой, картинка показана подписью и адресом', () => {
  const tree = markdownTree('<img src=x onerror=alert(1)>\n\n[нажми](javascript:alert(1)) ![схема](https://x.test/a.png)');
  const html = renderToStaticMarkup(<RichText nodes={tree} />);
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).not.toContain('href="javascript');
  expect(html).toContain('нажми');
  expect(html).toContain('схема (https://x.test/a.png)');
});

test('виджет рисует ссылку в новой вкладке без передачи адреса страницы', () => {
  const html = renderToStaticMarkup(<RichText nodes={[{ t: 'p', c: [{ t: 'a', href: 'https://help.smartup.uz', c: [{ t: 'text', v: 'справка' }] }] }]} />);
  expect(html).toContain('href="https://help.smartup.uz"');
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noopener noreferrer nofollow"');
});

test('ссылка с небезопасным адресом в готовом дереве всё равно не становится ссылкой', () => {
  const html = renderToStaticMarkup(<RichText nodes={[{ t: 'a', href: 'javascript:alert(1)', c: [{ t: 'text', v: 'x' }] }]} />);
  expect(html).not.toContain('href=');
});
