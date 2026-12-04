import 'server-only';
import { createHash } from 'node:crypto';
import { authorizedPrintMedia } from './export-print-capability';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export async function printMediaResponse(
  request: Request,
  id: string,
  open: (key: string) => Promise<ReadableStream<Uint8Array> | null>,
) {
  const notFound = () => new Response(null, { status: 404, headers });
  const key = process.env.ENCRYPTION_KEY;
  const authorization = request.headers.get('authorization');
  const media = key && authorizedPrintMedia(authorization, id, key);
  if (!media) return notFound();
  const source = await open(media.key);
  if (!source) return notFound();

  // Read and verify each bounded image before making it available to Chromium.
  const reader = source.getReader();
  const bytes = Buffer.allocUnsafe(media.size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > bytes.length) {
        await reader.cancel();
        return notFound();
      }
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes.length || (media.hash && createHash('sha256').update(bytes).digest('hex') !== media.hash)
      || !authorizedPrintMedia(authorization, id, key)) return notFound();
  return new Response(bytes, { headers: { ...headers, 'Content-Type': media.mime, 'Content-Length': String(media.size) } });
}
