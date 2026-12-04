import 'server-only';
import { request } from 'node:http';
import { HdkError } from '../error';
import type { TransferExportDocument } from '../transfer/model';
import { exportPrintHtml } from './export-print-view';
import {
  makePrintAuthorization, makePrintMediaAuthorization, MAX_PRINT_RESULT_BYTES, MAX_PRINT_SOURCE_BYTES,
  type PrintMedia,
} from './export-print-capability';

/** Worker entry point. The document already contains only the requester-visible publication snapshots. */
export async function renderExportPdf(model: TransferExportDocument, media: readonly PrintMedia[]): Promise<Uint8Array> {
  const socketPath = process.env.KB_EXPORT_RENDER_SOCKET;
  const key = process.env.ENCRYPTION_KEY;
  if (!socketPath || !key) throw new Error('PDF renderer is unavailable');
  const html = Buffer.from(exportPrintHtml(model, new Set(media.map(({ id }) => id))));
  const now = Date.now();
  const authorization = makePrintAuthorization(html, key, now);
  const grants = Object.fromEntries(media.map((asset) => [asset.id, makePrintMediaAuthorization(asset, key, now)]));
  const manifest = JSON.stringify(grants) + '\n';
  const length = Buffer.byteLength(manifest) + html.length;
  if (length > MAX_PRINT_SOURCE_BYTES) throw new HdkError('file_too_large');

  return new Promise((resolve, reject) => {
    const req = request({
      socketPath,
      path: '/render',
      method: 'POST',
      signal: AbortSignal.timeout(32_000),
      headers: { authorization, 'Content-Type': 'application/octet-stream', 'Content-Length': length },
    }, (response) => {
      if (response.statusCode !== 200 || response.headers['content-type'] !== 'application/pdf') {
        response.resume();
        reject(new Error(`PDF render failed: ${response.statusCode}`));
        return;
      }
      const length = Number(response.headers['content-length']);
      if (!Number.isSafeInteger(length) || length < 5 || length > MAX_PRINT_RESULT_BYTES) {
        response.destroy();
        reject(new Error('PDF exceeds the render limit or is empty'));
        return;
      }
      const result = Buffer.allocUnsafe(length);
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        if (size + chunk.length > result.length) {
          response.destroy(new Error('PDF exceeds the render limit'));
          return;
        }
        result.set(chunk, size);
        size += chunk.length;
      });
      response.on('error', reject);
      response.on('end', () => {
        if (size !== result.length || result.subarray(0, 5).toString('ascii') !== '%PDF-') {
          reject(new Error('PDF renderer returned an invalid file'));
          return;
        }
        resolve(result);
      });
    });
    req.on('error', reject);
    req.write(manifest);
    req.end(html);
  });
}
