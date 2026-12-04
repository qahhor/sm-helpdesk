import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { StructuredData, articleGraph } from '@/ui/reader/StructuredData';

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
});
