import 'server-only';
import { createGuardedFetch, hostOf } from '@/security/outbound';
import { isAllowedDomain } from '../checks';

export async function readImportBytes(body: ReadableStream<Uint8Array> | null, max: number): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return Buffer.concat(chunks, size);
      size += next.value.byteLength;
      if (size > max) throw new Error('size_limit');
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function importSiteUrl(raw: string, base?: string): URL {
  const url = new URL(raw, base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048) throw new Error('source_not_allowed');
  url.hash = '';
  return url;
}

export async function fetchImportResource(input: URL, domains: readonly string[], options: { maxBytes: number; mimeTypes: readonly string[]; signal: AbortSignal }) {
  const fetchGuarded = createGuardedFetch({ allowLoopback: false });
  let url = input;
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(8000)]);
  for (let redirects = 0; redirects <= 4; redirects++) {
    signal.throwIfAborted();
    if (!isAllowedDomain(hostOf(url), domains)) throw new Error('source_not_allowed');
    const response = await fetchGuarded(url, { redirect: 'manual', signal, headers: { accept: options.mimeTypes.join(', ') } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) break;
      url = importSiteUrl(location, url.href);
      continue;
    }
    const mime = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!response.ok || !options.mimeTypes.includes(mime)) {
      await response.body?.cancel();
      throw new Error('source_unavailable');
    }
    return { url, mime, bytes: await readImportBytes(response.body, options.maxBytes) };
  }
  throw new Error('source_unavailable');
}

export function oldImportPath(url: URL): string | null {
  const path = url.pathname.replace(/^\/(ru|uz|en)(?=\/kb\/)/, '').replace(/\/$/, '');
  const reserved = /^\/kb\/(?:a|s|feed\.xml)(?:\/|$)/.test(path);
  return !url.search && !reserved && path.length <= 297 && /^\/kb(?:\/[a-z0-9][a-z0-9._-]*)+$/.test(path) ? path : null;
}
