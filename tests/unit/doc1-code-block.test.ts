import { describe, expect, it } from 'vitest';
import { codeLanguageOf } from '@/modules/hdk/doc-rules';
import { parseTransferInput } from '@/modules/hdk/transfer/input';
import { serializeTransferMarkdown } from '@/modules/hdk/transfer/markdown';
import type { TransferExportDocument } from '@/modules/hdk/transfer/model';
import { parseSolutionDoc } from '@/modules/hdk/doc-schema';

// DOC1-1 (решение 0490): язык и подпись блока кода в выгрузке и импорте Markdown и HTML.

const encode = (text: string) => new TextEncoder().encode(text);
const exportOf = (blocks: unknown[]): string => {
  const model: TransferExportDocument = {
    title: 'API',
    locale: 'ru',
    scope: 'section',
    images: {},
    articleLinks: {},
    articles: [{ number: 1, title: 'Заказы', locale: 'ru', productVersion: null, publishedOn: '2026-12-13', summary: '', url: 'https://example.test/kb/1', sections: [],
      doc: parseSolutionDoc({ version: 1, blocks }) }],
  };
  return new TextDecoder().decode(serializeTransferMarkdown(model));
};

describe('блок кода DOC1-1', () => {
  it('синонимы языков сводятся к списку, чужие отбрасываются', () => {
    expect(codeLanguageOf('JS')).toBe('javascript');
    expect(codeLanguageOf('yml')).toBe('yaml');
    expect(codeLanguageOf('1C')).toBe('bsl');
    expect(codeLanguageOf('json')).toBe('json');
    expect(codeLanguageOf('cobol')).toBeNull();
    expect(codeLanguageOf('')).toBeNull();
    expect(codeLanguageOf(null)).toBeNull();
  });

  it('выгрузка Markdown пишет язык в ограду и подпись над кодом', () => {
    const markdown = exportOf([{ type: 'codeBlock', attrs: { id: 'code0000001', language: 'json', title: 'order.json' }, content: [{ type: 'text', text: '{"id": 1}' }] }]);
    expect(markdown).toContain('**order.json**\n\n```json\n{"id": 1}\n```');
  });

  it('выгрузка кода без языка остаётся прежней', () => {
    const markdown = exportOf([{ type: 'codeBlock', attrs: { id: 'code0000001' }, content: [{ type: 'text', text: 'select 1' }] }]);
    expect(markdown).toContain('```\nselect 1\n```');
  });

  it('импорт Markdown берёт язык из ограды', async () => {
    const [article] = await parseTransferInput({ filename: 'api.md', bytes: encode('# Заказы\n\n```js\nfetch("/api")\n```\n\n```cobol\nDISPLAY 1\n```\n') });
    const codes = article!.document.blocks.filter((block) => block.type === 'codeBlock');
    expect(codes.map((block) => block.attrs)).toEqual([expect.objectContaining({ language: 'javascript' }), expect.not.objectContaining({ language: expect.anything() })]);
    expect(parseSolutionDoc(article!.document)).toBeTruthy();
  });

  it('импорт HTML берёт язык из class у code', async () => {
    const [article] = await parseTransferInput({ filename: 'api.html', bytes: encode('<html><body><h1>Заказы</h1><pre><code class="hljs language-yml">a: 1</code></pre></body></html>') });
    const code = article!.document.blocks.find((block) => block.type === 'codeBlock');
    expect(code?.attrs).toMatchObject({ language: 'yaml' });
  });
});
