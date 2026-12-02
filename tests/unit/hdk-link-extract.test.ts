import { expect, test } from 'vitest';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import { extractLinks } from '@/modules/hdk/link-extract';

// Ссылки статьи для проверки (веха K5, задача 12; UX-W-19, решение 18 плана K5). Ссылки разметки и адреса в тексте
// абзацев и заголовков (в том числе внутри шагов, списков, предупреждений, ячеек и сворачиваемых блоков), блок
// "ссылка на статью", адреса статей портала /help/a/ и /kb/a/. mailto, адреса в коде и прочие пути портала не
// проверяются.

type Node = Record<string, unknown>;
const text = (value: string, marks?: object[]): Node => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const link = (href: string) => ({ type: 'link', attrs: { href } });
const p = (id: string, ...content: Node[]): Node => ({ type: 'paragraph', attrs: { id }, content });
const doc = (...blocks: Node[]) => ({ version: 1, blocks }) as unknown as SolutionDoc;

test('ссылки разметки и адреса в тексте, по порядку появления, без повторов в блоке', () => {
  const links = extractLinks(
    doc(
      p('para000001', text('Подробности на '), text('сайте', [link('https://docs.smartup.uz/stock')]), text(' и на www.smartup.uz/help.')),
      { type: 'heading', attrs: { id: 'head000001', level: 2 }, content: [text('См. https://academy.smartup.uz/course?id=5).')] },
      { type: 'step', attrs: { id: 'step000001' }, content: [p('step00001p', text('Откройте https://docs.smartup.uz/stock, затем '), text('ту же', [link('https://docs.smartup.uz/stock')]))] },
      { type: 'bulletList', attrs: { id: 'list000001' }, content: [{ type: 'listItem', content: [p('item00001p', text('пункт', [link('https://blog.smartup.uz/a')]))] }] },
      { type: 'callout', attrs: { id: 'call000001', tone: 'info' }, content: [p('call00001p', text('Совет: https://help.smartup.uz/x'))] },
      { type: 'table', attrs: { id: 'tabl000001' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('cell00001p', text('https://table.smartup.uz/'))] }] }] },
      { type: 'details', attrs: { id: 'deta000001' }, content: [{ type: 'detailsSummary', content: [text('Заголовок https://summary.smartup.uz')] }, p('deta00001p', text('https://details.smartup.uz/y'))] },
    ),
  );
  expect(links).toEqual([
    { blockId: 'para000001', href: 'https://docs.smartup.uz/stock', kind: 'external', articleNumber: null },
    { blockId: 'para000001', href: 'https://www.smartup.uz/help', kind: 'external', articleNumber: null },
    { blockId: 'head000001', href: 'https://academy.smartup.uz/course?id=5', kind: 'external', articleNumber: null },
    { blockId: 'step00001p', href: 'https://docs.smartup.uz/stock', kind: 'external', articleNumber: null },
    { blockId: 'item00001p', href: 'https://blog.smartup.uz/a', kind: 'external', articleNumber: null },
    { blockId: 'call00001p', href: 'https://help.smartup.uz/x', kind: 'external', articleNumber: null },
    { blockId: 'cell00001p', href: 'https://table.smartup.uz/', kind: 'external', articleNumber: null },
    { blockId: 'deta00001p', href: 'https://details.smartup.uz/y', kind: 'external', articleNumber: null },
  ]);
});

test('внутренние адреса: блок ссылки на статью, пути /help/a/ и /kb/a/ с языком и без, адрес самого портала', () => {
  const links = extractLinks(
    doc(
      { type: 'articleLink', attrs: { id: 'alnk000001', articleNumber: 42 } },
      p('para000001', text('раз', [link('/ru/help/a/12-ostatok')]), text('два', [link('/kb/a/13')]), text('три', [link('/uz/kb/a/14-x#shag')])),
      p('para000002', text('Своя ссылка https://hub.smartup.uz/en/help/a/15-stock и чужая https://other.example/help/a/16')),
    ),
    { portalHosts: ['hub.smartup.uz'] },
  );
  expect(links).toEqual([
    { blockId: 'alnk000001', href: 'article:42', kind: 'internal', articleNumber: 42 },
    { blockId: 'para000001', href: '/ru/help/a/12-ostatok', kind: 'internal', articleNumber: 12 },
    { blockId: 'para000001', href: '/kb/a/13', kind: 'internal', articleNumber: 13 },
    { blockId: 'para000001', href: '/uz/kb/a/14-x#shag', kind: 'internal', articleNumber: 14 },
    { blockId: 'para000002', href: 'https://hub.smartup.uz/en/help/a/15-stock', kind: 'internal', articleNumber: 15 },
    { blockId: 'para000002', href: 'https://other.example/help/a/16', kind: 'external', articleNumber: null },
  ]);
});

test('mailto, телефон, текст с отметкой code, блок кода, подписи, прочие пути портала и адрес без схемы не проверяются', () => {
  const links = extractLinks(
    doc(
      p('para000001', text('Пишите на mailto:help@smartup.uz или tel:+998901234567, путь /agent/kb и '), text('https://code.smartup.uz/x', [{ type: 'code' }])),
      p('para000002', text('раздел', [link('/ru/help/s/7-sklad')]), text('кабинет', [link('/ru/help')])),
      { type: 'codeBlock', attrs: { id: 'code000001' }, content: [text('curl https://api.smartup.uz/v1')] },
      { type: 'image', attrs: { id: 'imag000001', fileId: '0190a000-0000-7000-8000-00000000000a', alt: 'https://alt.smartup.uz', caption: 'https://caption.smartup.uz' } },
      { type: 'video', attrs: { id: 'vide000001', provider: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'https://video.smartup.uz' } },
      { type: 'reusableBlock', attrs: { id: 'reus000001', blockId: '0190a000-0000-7000-8000-00000000000b' } },
    ),
  );
  expect(links).toEqual([]);
});

test('адрес http в тексте остаётся внешней ссылкой: его отклонит сетевой слой, а не разбор', () => {
  expect(extractLinks(doc(p('para000001', text('Старый адрес http://old.smartup.uz/page.'))))).toEqual([{ blockId: 'para000001', href: 'http://old.smartup.uz/page', kind: 'external', articleNumber: null }]);
});
