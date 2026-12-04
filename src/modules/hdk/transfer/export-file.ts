import { crc32 } from 'node:zlib';
import { docxEntries, imageExtent } from './docx';
import { markdownParts } from './markdown';
import type { TransferExportDocument } from './model';
import { transferZipParts } from './zip';

type Media = { id: string; mime: string; size: number };
type Deferred = { size: number; checksum: number; read: () => Promise<Uint8Array> };
type Part = Uint8Array | Deferred;

const length = (part: Part) => part instanceof Uint8Array ? part.byteLength : part.size;
async function* output(parts: Part[]) {
  for (const part of parts) yield part instanceof Uint8Array ? part : await part.read();
}

/** Собираем только разметку и размеры. При записи читается и проверяется по одному изображению. */
export async function prepareTransferFile<T extends Media>(format: 'markdown' | 'docx', source: TransferExportDocument,
  media: readonly T[], read: (image: T) => Promise<Uint8Array>) {
  const model = { ...source, images: { ...source.images } };
  const byId = new Map(media.map((image) => [image.id, image]));
  const parts: Part[] = [];
  const dimensions = new Map<string, string>();
  const entries = new Map<Uint8Array, Deferred>();
  for (const image of media) {
    const marker = new Uint8Array();
    model.images[image.id] = { filename: image.id, mediaType: image.mime, bytes: marker };
    if (format === 'docx') {
      const bytes = await read(image);
      dimensions.set(image.id, imageExtent(bytes, image.mime));
      const checksum = crc32(bytes);
      entries.set(marker, { size: image.size, checksum, read: async () => {
        const content = await read(image);
        if (crc32(content) !== checksum) throw new Error('Export image changed during generation');
        return content;
      } });
    }
  }

  if (format === 'markdown') {
    const document = markdownParts(model);
    parts.push(Buffer.from(document.text));
    for (const id of document.images) {
      const image = byId.get(id)!;
      parts.push(Buffer.from('\n\n[image-' + id + ']: <data:' + image.mime + ';base64,'));
      parts.push({ size: 4 * Math.ceil(image.size / 3), checksum: 0, read: async () => {
        const bytes = await read(image);
        return Buffer.from(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'), 'ascii');
      } });
      parts.push(Buffer.from('>'));
    }
    parts.push(Buffer.from('\n'));
  } else {
    const files = new Map<string, Part>();
    for (const [name, data] of docxEntries(model, dimensions)) files.set(name, entries.get(data) ?? data);
    const archive = transferZipParts(files, (part) => part instanceof Uint8Array ? { size: part.byteLength, checksum: crc32(part) } : part);
    for (const part of archive) parts.push(part);
  }
  return { parts: output(parts), size: parts.reduce((sum, part) => sum + length(part), 0) };
}
