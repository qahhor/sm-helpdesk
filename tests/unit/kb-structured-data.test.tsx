import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { StructuredData, articleGraph } from '@/ui/reader/StructuredData';
import { markdownParts } from '@/modules/hdk/transfer/markdown';

test('structured scripts round trip authored punctuation and cannot close the script', () => {
  const title = 'A & B </script><p> "новое"';
  const html = renderToStaticMarkup(<StructuredData nodes={[{ '@type': 'TechArticle', headline: title }]} />);
  const payload = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
  expect(payload).not.toContain('<');
  expect(JSON.parse(payload)['@graph'][0].headline).toBe(title);
});

test('step and question markup need the matching visible content', () => {
  const paragraph = (text: string) => ({ type: 'paragraph' as const, attrs: { id: 'paragraph' }, content: [{ type: 'text' as const, text }] });
  const article: Parameters<typeof articleGraph>[0] = { type: 'faq', title: 'Guide', summary: 'Summary', locale: 'ru', publishedOn: new Date(0), productVersion: null,
    doc: { version: 1, blocks: [{ type: 'step', attrs: { id: 'step' }, content: [paragraph('Open help')] },
      { type: 'details', attrs: { id: 'details' }, content: [{ type: 'detailsSummary', content: [{ type: 'text', text: 'Where?' }] }, paragraph('In help')] }] } };
  expect(articleGraph(article, 'https://example.test/g')).toEqual(expect.arrayContaining([
    expect.objectContaining({ '@type': 'HowTo', step: [{ '@type': 'HowToStep', text: 'Open help' }] }),
    expect.objectContaining({ '@type': 'FAQPage', mainEntity: [expect.objectContaining({ name: 'Where?', acceptedAnswer: { '@type': 'Answer', text: 'In help' } })] }),
  ]));
  expect(articleGraph({ ...article, doc: { version: 1, blocks: [] } }, 'https://example.test/g')).toHaveLength(1);
  const step = article.doc.blocks[0]!;
  const details = article.doc.blocks[1]!;
  if (step.type !== 'step' || details.type !== 'details') throw Error('invalid test document');
  const nested = { version: 1 as const, blocks: [{ ...details, content: [details.content[0], step, step] as typeof details.content }] };
  expect(articleGraph({ ...article, doc: nested }, 'https://example.test/g')).toEqual(expect.arrayContaining([
    expect.objectContaining({ '@type': 'HowTo', step: expect.arrayContaining([{ '@type': 'HowToStep', text: 'Open help' }]) }),
  ]));
  const md = markdownParts({ title: 'Guide', locale: 'ru', scope: 'article', images: {}, articleLinks: {},
    articles: [{ ...article, doc: nested, number: 1, url: 'https://example.test/g', publishedOn: new Date(0).toISOString(), sections: [] }] });
  expect(md.text).toMatch(/1\. Open help\s+2\. Open help/);
  const question = { type: 'heading' as const, attrs: { id: 'where', level: 2 as const }, content: [{ type: 'text' as const, text: 'Where?' }] };
  expect(articleGraph({ ...article, doc: { version: 1, blocks: [question, paragraph('In help')] } }, 'https://example.test/g'))
    .toEqual(expect.arrayContaining([expect.objectContaining({ '@type': 'FAQPage' })]));
  const list = { type: 'orderedList' as const, attrs: { id: 'order', start: 1 }, content: [{ type: 'listItem' as const, content: [paragraph('Open help')] as [ReturnType<typeof paragraph>] }] };
  expect(articleGraph({ ...article, type: 'instruction', doc: { version: 1, blocks: [list] } }, 'https://example.test/g'))
    .toEqual(expect.arrayContaining([expect.objectContaining({ '@type': 'HowTo' })]));
});
