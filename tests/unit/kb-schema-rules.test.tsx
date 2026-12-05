import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { articleGraph, breadcrumbGraph, releaseGraph, sectionGraph, StructuredData } from '@/ui/reader/StructuredData';

// Разметка schema.org статьи, раздела и релиза без внешнего валидатора (веха KA, решение 6 плана; решение 0260,
// ответ 2; ТЗ 18.15 "проходит проверку валидатором на статье, разделе и релизе"). Таблица ниже повторяет обязательные
// и рекомендуемые свойства типов schema.org и требований Google к расширенным результатам, которые портал использует.
// Проверка валидатором Google остаётся ручной после запуска на домене.

type Node = Record<string, unknown>;
const RULES: Record<string, { required: string[]; check?: (node: Node) => string[] }> = {
  TechArticle: { required: ['headline', 'url', 'inLanguage'], check: (n) => (n.dateModified || n.datePublished ? [] : ['dateModified или datePublished']) },
  HowTo: { required: ['name', 'step'], check: (n) => (Array.isArray(n.step) && n.step.length > 0 && n.step.every((s: Node) => s['@type'] === 'HowToStep' && typeof s.text === 'string' && s.text) ? [] : ['step: HowToStep с text']) },
  FAQPage: {
    required: ['mainEntity'],
    check: (n) =>
      Array.isArray(n.mainEntity) && n.mainEntity.length > 0 && n.mainEntity.every((q: Node) => q['@type'] === 'Question' && q.name && (q.acceptedAnswer as Node)?.['@type'] === 'Answer' && (q.acceptedAnswer as Node)?.text)
        ? []
        : ['mainEntity: Question с name и acceptedAnswer'],
  },
  BreadcrumbList: {
    required: ['itemListElement'],
    check: (n) =>
      Array.isArray(n.itemListElement) && n.itemListElement.length > 0 && n.itemListElement.every((item: Node, i: number) => item['@type'] === 'ListItem' && item.position === i + 1 && item.name && item.item)
        ? []
        : ['itemListElement: ListItem с position по порядку, name и item'],
  },
  CollectionPage: { required: ['name', 'url'] },
};

function problems(nodes: Node[]): string[] {
  const html = renderToStaticMarkup(<StructuredData nodes={nodes} />);
  const graph = JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'))) as { '@context': string; '@graph': Node[] };
  const out = graph['@context'] === 'https://schema.org' ? [] : ['@context'];
  for (const node of graph['@graph']) {
    const type = String(node['@type']);
    const rule = RULES[type];
    if (!rule) {
      out.push(`${type}: тип без правила`);
      continue;
    }
    for (const key of rule.required) if (node[key] === undefined || node[key] === '' || node[key] === null) out.push(`${type}: нет ${key}`);
    out.push(...(rule.check?.(node) ?? []).map((text) => `${type}: ${text}`));
    for (const key of ['url', 'item'] as const) if (typeof node[key] === 'string' && !/^https:\/\//.test(node[key] as string)) out.push(`${type}: ${key} не абсолютный`);
  }
  return out;
}

const URL_BASE = 'https://help.example.test';
const crumbs = breadcrumbGraph([
  { name: 'Справка', url: `${URL_BASE}/ru/kb` },
  { name: 'Склад', url: `${URL_BASE}/ru/kb/s/7-sklad` },
]);
const paragraph = (text: string) => ({ type: 'paragraph' as const, attrs: { id: 'p' }, content: [{ type: 'text' as const, text }] });

test('article: TechArticle, HowTo, FAQPage and breadcrumbs carry the required properties', () => {
  const article: Parameters<typeof articleGraph>[0] = {
    type: 'faq',
    title: 'Как закрыть смену',
    summary: 'Коротко о закрытии',
    locale: 'ru',
    publishedOn: new Date('2026-12-01T00:00:00Z'),
    productVersion: '4.2',
    doc: {
      version: 1,
      blocks: [
        { type: 'step', attrs: { id: 's1' }, content: [paragraph('Откройте кассу')] },
        { type: 'details', attrs: { id: 'd1' }, content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'Где касса?' }] }, paragraph('В меню продаж')] },
      ],
    },
  };
  const nodes = [...articleGraph(article, `${URL_BASE}/ru/kb/a/12-zakryt-smenu`), crumbs];
  expect(nodes.map((n) => n['@type'])).toEqual(['TechArticle', 'HowTo', 'FAQPage', 'BreadcrumbList']);
  expect(problems(nodes)).toEqual([]);
});

test('section: CollectionPage and breadcrumbs carry the required properties', () => {
  expect(problems([sectionGraph({ name: 'Склад', url: `${URL_BASE}/ru/kb/s/7-sklad` }), crumbs])).toEqual([]);
});

test('release: TechArticle with version and release date, an empty intro is left out', () => {
  const nodes = [releaseGraph({ title: 'Smartup 4.2', locale: 'ru', url: `${URL_BASE}/ru/releases/4.2`, version: '4.2', intro: '', releasedAt: '2026-12-01' }), crumbs];
  expect(problems(nodes)).toEqual([]);
  expect(nodes[0]).not.toHaveProperty('description');
  expect(nodes[0]).toMatchObject({ version: '4.2', datePublished: '2026-12-01T00:00:00.000Z' });
});

test('the rules catch a missing property, a relative address and an unknown type', () => {
  expect(problems([{ '@type': 'TechArticle', url: '/ru/kb/a/1', inLanguage: 'ru' }, { '@type': 'Thing' }])).toEqual([
    'TechArticle: нет headline',
    'TechArticle: dateModified или datePublished',
    'TechArticle: url не абсолютный',
    'Thing: тип без правила',
  ]);
});
