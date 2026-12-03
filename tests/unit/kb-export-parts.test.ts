import { expect, test } from 'vitest';
import { prepareTransferFile } from '@/modules/hdk/transfer/export-file';
import { serializeTransferDocx } from '@/modules/hdk/transfer/docx';
import { serializeTransferMarkdown } from '@/modules/hdk/transfer/markdown';
import type { TransferExportDocument } from '@/modules/hdk/transfer/model';

const id = '64bab293-dac0-4c29-8197-0b2cd69ff112';
const model = (): TransferExportDocument => ({
  scope: 'article', locale: 'ru', title: 'Заказ', images: {}, articleLinks: {},
  articles: [{ number: 1, title: 'Заказ', locale: 'ru', productVersion: null, publishedOn: '2026-12-03T00:00:00Z',
    summary: '', url: 'https://example.test/ru/kb/a/1', sections: [], doc: { version: 1, blocks: [
      { type: 'image', attrs: { id: 'testimage001', fileId: id, alt: 'Карта', caption: null } },
    ] } }],
});

test.each(['markdown', 'docx'] as const)('%s передаёт изображения по одному и сохраняет точную длину файла', async (format) => {
  const source = model();
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1sAAAAASUVORK5CYII=', 'base64');
  const result = await prepareTransferFile(format, source, [{ id, mime: 'image/png', size: bytes.length }], async () => bytes);
  const chunks: Uint8Array[] = [];
  for await (const chunk of result.parts) chunks.push(chunk);
  source.images[id] = { filename: id + '.png', mediaType: 'image/png', bytes };
  const expected = format === 'docx' ? await serializeTransferDocx(source) : serializeTransferMarkdown(source);
  expect(Buffer.concat(chunks)).toEqual(Buffer.from(expected));
  expect(result.size).toBe(expected.length);
});
