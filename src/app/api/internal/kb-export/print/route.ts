import { authorizedPrintDigest, MAX_PRINT_SOURCE_BYTES, printDigest } from '@/modules/hdk/api/export-print-capability';

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Type': 'text/html; charset=utf-8',
};

function notFound() {
  return new Response(null, { status: 404, headers });
}

export async function POST(request: Request) {
  const key = process.env.ENCRYPTION_KEY;
  const authorization = request.headers.get('authorization');
  const digest = key && authorizedPrintDigest(authorization, key);
  if (!digest || !request.body || Number(request.headers.get('content-length')) > MAX_PRINT_SOURCE_BYTES) return notFound();

  const stream = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PRINT_SOURCE_BYTES) {
      await stream.cancel();
      return notFound();
    }
    chunks.push(value);
  }
  const document = Buffer.concat(chunks, size);
  if (printDigest(document) !== digest || !authorizedPrintDigest(authorization, key)) return notFound();
  return new Response(document, { headers });
}
