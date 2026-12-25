import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { CODE_LANGUAGES } from '@/modules/hdk/api/doc-rules';
import { DocView } from '@/ui/doc/DocView';
import { highlightCode, type TokenKind } from '@/ui/doc/highlight';

// План HDK3, А5: подсветка кода на сервере. Разбор только раскрашивает: текст блока не меняется ни на знак.

const kinds = (code: string, language: (typeof CODE_LANGUAGES)[number]) => highlightCode(code, language).filter((token) => token.kind).map((token) => [token.kind, token.text] as [TokenKind, string]);

const SAMPLES: Record<(typeof CODE_LANGUAGES)[number], [string, [TokenKind, string][]]> = {
  text: ['if (a) "b" // c 1', []],
  bash: ['if [ -f a ]; then # есть\n  echo "$HOME" 5', [['keyword', 'if'], ['keyword', 'then'], ['comment', '# есть'], ['keyword', 'echo'], ['string', '"$HOME"'], ['number', '5']]],
  http: ['POST /api/orders HTTP/1.1\nAuthorization: Bearer x', [['keyword', 'POST'], ['name', 'Authorization']]],
  json: ['{"id": 15, "ok": true, "s": "a\\"b"}', [['name', '"id"'], ['number', '15'], ['name', '"ok"'], ['keyword', 'true'], ['name', '"s"'], ['string', '"a\\"b"']]],
  xml: ['<!-- c --><a href="x">1</a>', [['comment', '<!-- c -->'], ['name', '<a'], ['string', '"x"'], ['name', '>'], ['name', '</a'], ['name', '>']]],
  yaml: ['name: "Склад" # c\nport: 80', [['name', 'name'], ['string', '"Склад"'], ['comment', '# c'], ['name', 'port'], ['number', '80']]],
  sql: ["select id from orders where s = 'x' -- c", [['keyword', 'select'], ['keyword', 'from'], ['keyword', 'where'], ['string', "'x'"], ['comment', '-- c']]],
  javascript: ['const a = `x`; // c', [['keyword', 'const'], ['string', '`x`'], ['comment', '// c']]],
  typescript: ['type A = 1; /* c */', [['keyword', 'type'], ['number', '1'], ['comment', '/* c */']]],
  python: ["def f(): # c\n  return 'x'", [['keyword', 'def'], ['comment', '# c'], ['keyword', 'return'], ['string', "'x'"]]],
  php: ['function f() { return "x"; } # c', [['keyword', 'function'], ['keyword', 'return'], ['string', '"x"'], ['comment', '# c']]],
  csharp: ['public class A { int x = 0x1F; }', [['keyword', 'public'], ['keyword', 'class'], ['keyword', 'int'], ['number', '0x1F']]],
  java: ['private String s = "x"; // c', [['keyword', 'private'], ['string', '"x"'], ['comment', '// c']]],
  bsl: ['Если А = 1 Тогда // c\n  Сообщить("x");\nКонецЕсли;', [['keyword', 'Если'], ['number', '1'], ['keyword', 'Тогда'], ['comment', '// c'], ['string', '"x"'], ['keyword', 'КонецЕсли']]],
};

test('у каждого языка из списка раскрашены комментарии, строки, числа и ключевые слова', () => {
  expect(Object.keys(SAMPLES).sort()).toEqual([...CODE_LANGUAGES].sort());
  for (const [language, [code, expected]] of Object.entries(SAMPLES) as [keyof typeof SAMPLES, (typeof SAMPLES)[keyof typeof SAMPLES]][]) expect(kinds(code, language), language).toEqual(expected);
});

test('текст кода не меняется, даже если он оборван или не на своём языке', () => {
  const texts = [...Object.values(SAMPLES).map(([code]) => code), '"не закрыта', '/* не закрыт', "it's", '`', '', '\n\n', '<a <b', 'иф-а_1 2.5e3 #', '\u{1F600} "x"'];
  for (const language of CODE_LANGUAGES) for (const text of texts) expect(highlightCode(text, language).map((token) => token.text).join(''), `${language}: ${text}`).toBe(text);
});

test('часть слова ключевым словом не считается, число внутри имени тоже', () => {
  expect(kinds('iffy selected order1 _if', 'javascript')).toEqual([]);
  expect(kinds('SELECT Selected', 'sql')).toEqual([['keyword', 'SELECT']]);
});

test('длинный код разбирается быстро', () => {
  const long = `${'a '.repeat(5000)}${'"'.repeat(5000)}${'/*'.repeat(2500)}`;
  for (const language of CODE_LANGUAGES) {
    const started = performance.now();
    highlightCode(long, language);
    expect(performance.now() - started, language).toBeLessThan(500);
  }
});

test('страница рисует раскрашенный код элементами, разметка из кода остаётся текстом', () => {
  const doc = { version: 1 as const, blocks: [{ type: 'codeBlock' as const, attrs: { id: 'c000000001', language: 'json' as const }, content: [{ type: 'text' as const, text: '{"a": "<b>"}' }] }] };
  const labels = { warning: '', info: '', step: String, code: { copy: 'Скопировать', copied: 'Готово', languages: { json: 'JSON' } as never } };
  const render = (code: object) => renderToStaticMarkup(createElement(DocView, { doc, labels: { ...labels, code: { ...labels.code, ...code } } }));
  expect(render({ highlight: highlightCode })).toContain('<span data-token="string" class="text-label-green-fg">&quot;&lt;b&gt;&quot;</span>');
  // Без разбора (клиентские компоненты, печать) код рисуется простым текстом, как прежде.
  expect(render({})).toContain('<code>{&quot;a&quot;: &quot;&lt;b&gt;&quot;}</code>');
});
