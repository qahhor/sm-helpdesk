import { describe, expect, it } from 'vitest';
import { serializeTransferDocx } from '@/modules/hdk/transfer/docx';
import { parseTransferInput } from '@/modules/hdk/transfer/input';
import { serializeTransferMarkdown } from '@/modules/hdk/transfer/markdown';
import type { TransferExportDocument } from '@/modules/hdk/transfer/model';
import { readTransferZip, writeTransferZip } from '@/modules/hdk/transfer/zip';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
// Deflated with .NET ZipArchive independently of the transfer ZIP writer.
const deflatedNotion = Buffer.from('UEsDBBQAAAAIAI6jg10igQnVJwAAACUAAAARAAAATm90aW9uL0V4YW1wbGUubWRTVnCtSMwtyEnl4grOLy1KTlVIK8rPVSguScxLSSxKUYjyDNDjAgBQSwECFAAUAAAACACOo4NdIoEJ1ScAAAAlAAAAEQAAAAAAAAAAAAAAAAAAAAAATm90aW9uL0V4YW1wbGUubWRQSwUGAAAAAAEAAQA/AAAAVgAAAAAA', 'base64');
const fileId = '00000000-0000-0000-0000-000000000001';
const model: TransferExportDocument = {
  title: 'Qo‘llanma',
  locale: 'uz',
  scope: 'section',
  images: { [fileId]: { filename: 'pixel.png', mediaType: 'image/png', bytes: png } },
  articleLinks: { '7': 'https://example.test/kb/7' },
  articles: [{
    number: 1,
    title: 'Создание заказа',
    locale: 'ru',
    productVersion: null,
    publishedOn: '2026-12-03',
    summary: 'Коротко',
    url: 'https://example.test/kb/1',
    sections: ['Продажи'],
    doc: { version: 1, blocks: [
      { type: 'heading', attrs: { id: 'heading-1', level: 2 }, content: [{ type: 'text', text: 'Шаги' }] },
      { type: 'image', attrs: { id: 'preview-1', fileId, alt: 'Экран' } },
      { type: 'articleLink', attrs: { id: 'visible-7', articleNumber: 7 } },
      { type: 'articleLink', attrs: { id: 'private-8', articleNumber: 8 } },
    ] },
  }],
};

describe('knowledge transfer formats', () => {
  it('keeps Markdown images self-contained and excludes inaccessible article links', () => {
    const markdown = new TextDecoder().decode(serializeTransferMarkdown(model));
    expect(markdown).toContain('Qo‘llanma');
    expect(markdown).toContain('ru');
    expect(markdown).toContain('Обновлено 03.12.2026');
    expect(markdown).toContain('data:image/png;base64,');
    expect(markdown).toContain('https://example.test/kb/7');
    expect(markdown).not.toContain('](https://example.test/kb/8)');
  });

  it('writes Word language, media and authorized hyperlink relationships', async () => {
    const bytes = await serializeTransferDocx(model);
    const archive = readTransferZip(bytes);
    const document = Buffer.from(archive.get('word/document.xml')!).toString();
    const links = Buffer.from(archive.get('word/_rels/document.xml.rels')!).toString();
    expect(document).toContain('w:val="ru-RU"');
    expect(document).toContain('Обновлено 03.12.2026');
    expect(document).toContain('<w:drawing>');
    expect(document).toContain('<wp:extent cx="9525" cy="9525"/>');
    expect(links).toContain('https://example.test/kb/7');
    expect(links).not.toContain('https://example.test/kb/8');
    expect([...archive.keys()].some((entry) => entry.startsWith('word/media/'))).toBe(true);
    const [parsed] = await parseTransferInput({ filename: 'import.docx', bytes });
    expect(parsed.document.blocks.map((block) => block.type)).toContain('image');
  });

  it('resolves Notion attachments from their Markdown page and preserves internal link paths', async () => {
    const bytes = writeTransferZip(new Map([
      ['Notion/Page abc.md', Buffer.from('# Page\n\n[Next](Next%20def.md)\n\n![Screen](Page%20abc/pixel.png)')],
      ['Notion/Page abc/pixel.png', png],
    ]));
    const [parsed] = await parseTransferInput({ filename: 'notion.zip', bytes });
    expect(parsed.sourceKey).toBe('Notion/Page abc.md');
    expect(parsed.title).toBe('Page');
    expect(parsed.document.blocks).toContainEqual(expect.objectContaining({ type: 'image' }));
    expect(Object.values(parsed.images)).toEqual([
      expect.objectContaining({ filename: 'pixel.png', mediaType: 'image/png', bytes: png }),
    ]);
    expect(JSON.stringify(parsed.document)).toContain('Next%20def.md');
  });

  it('imports a standard deflated ZIP archive', async () => {
    const [article] = await parseTransferInput({ filename: 'notion.zip', bytes: deflatedNotion });
    expect(article.title).toBe('Example');
    expect(article.document.blocks[0]).toMatchObject({ type: 'paragraph', content: [{ text: 'Source from standard ZIP.' }] });
  });

  it('keeps both Notion pages and reports the oversized attachment only on the referencing page', async () => {
    const bytes = writeTransferZip(new Map([
      ['Notion/first.md', Buffer.from('# First\n\nUseful text.\n\n![Large image](big.png)')],
      ['Notion/second.md', Buffer.from('# Second\n\nIndependent content.')],
      ['Notion/big.png', Buffer.alloc(5 * 1024 * 1024 + 1)],
    ]));
    const [first, second] = await parseTransferInput({ filename: 'notion.zip', bytes });
    expect(first.document.blocks.map((block) => block.type)).toEqual(['paragraph']);
    expect(first.warnings).toEqual(['image_too_large:big.png']);
    expect(second.document.blocks.map((block) => block.type)).toEqual(['paragraph']);
    expect(second.warnings).toEqual([]);
  });

  it('keeps DOCX text when an embedded image exceeds the media size limit', async () => {
    const archive = readTransferZip(await serializeTransferDocx(model));
    const image = [...archive.keys()].find((entry) => entry.startsWith('word/media/'))!;
    archive.set(image, Buffer.alloc(5 * 1024 * 1024 + 1));
    const [article] = await parseTransferInput({ filename: 'oversized.docx', bytes: writeTransferZip(archive) });
    expect(article.document.blocks.some((block) => block.type !== 'image')).toBe(true);
    expect(article.document.blocks.some((block) => block.type === 'image')).toBe(false);
    expect(article.warnings).toContain(`image_too_large:${image.split('/').pop()}`);
  });

  it('converts web tables and nested Markdown lists, reporting dropped embeds', async () => {
    const [page] = await parseTransferInput({
      filename: 'page.html',
      bytes: Buffer.from('<title>Fallback</title><main><h1>Page</h1><table><tr><th>Col</th></tr><tr><td>Value</td></tr></table><iframe src="https://example.test/"></iframe></main>'),
    });
    expect(page.document.blocks.map((block) => block.type)).toEqual(['table']);
    expect(page.warnings).toContain('unsupported:iframe');
    const [markdown] = await parseTransferInput({
      filename: 'page.md',
      bytes: Buffer.from('# Page\n\n- One\n  - Nested\n\n| Col | Code |\n| --- | --- |\n| Value | ' + '\u0060x\u0060' + ' |'),
    });
    expect(markdown.document.blocks).toContainEqual(expect.objectContaining({
      type: 'bulletList',
      content: [expect.objectContaining({ content: [expect.anything(), expect.objectContaining({ type: 'bulletList' })] })],
    }));
    expect(markdown.document.blocks.map((block) => block.type)).toContain('table');
  });

  it('rejects ZIP entries that escape the virtual archive root', async () => {
    const bytes = writeTransferZip(new Map([['../page.md', Buffer.from('# Unsafe')]]));
    await expect(parseTransferInput({ filename: 'notion.zip', bytes })).rejects.toThrow(/zip/i);
  });

  it('imports valid archive pages even when another page is over the article limits', async () => {
    const bytes = writeTransferZip(new Map([
      ['oversized.md', Buffer.from('# Oversize\n\n' + 'x'.repeat(200_001))],
      ['valid.md', Buffer.from('# Valid\n\nText')],
    ]));
    const articles = await parseTransferInput({ filename: 'notion.zip', bytes });
    expect(articles.map((article) => article.sourceKey)).toEqual(['oversized.md', 'valid.md']);
    expect(articles[0].warnings).toEqual(['article_text_limit']);
    expect(articles[0].document.blocks).toEqual([]);
    expect(articles[1].document.blocks.map((block) => block.type)).toEqual(['paragraph']);
  });

  it('preserves merged cells in Markdown exports', async () => {
    const [article] = model.articles;
    const bytes = serializeTransferMarkdown({ ...model, articles: [{ ...article, doc: {
      version: 1,
      blocks: [{ type: 'table', attrs: { id: 'merged-table' }, content: [{ type: 'tableRow', content: [
        { type: 'tableHeader', attrs: { colspan: 2, rowspan: 1 }, content: [
          { type: 'paragraph', attrs: { id: 'merged-header' }, content: [{ type: 'text', text: 'Shared title' }] },
        ] },
      ] }] }],
    } }] });
    const [parsed] = await parseTransferInput({ filename: 'export.md', bytes });
    const table = parsed.document.blocks.find((block) => block.type === 'table');
    expect(table?.content[0].content[0].attrs.colspan).toBe(2);
  });
});
