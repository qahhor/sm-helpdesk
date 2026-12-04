import { Readable } from 'node:stream';
import { AwsV4Signer } from 'aws4fetch';
import { assertKey, contentDisposition, DOWNLOAD_CACHE_CONTROL, type Storage, StorageObjectMissingError, UPLOAD_LINK_TTL_SEC } from './types';

// Cloudflare R2 по протоколу S3 (решение 0027): подпись SigV4 библиотекой aws4fetch, адреса вида
// {endpoint}/{bucket}/{key}. Ключ доступа в ссылки, ошибки и журнал не попадает: в ссылке только его идентификатор.

export interface R2Options {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Для тестов: запросы к бакету и часы подписи. */
  fetch?: typeof fetch;
  now?: () => Date;
}

export function createR2Storage(opts: R2Options): Storage {
  const send = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());
  const urlOf = (key: string) => new URL(`${opts.endpoint}/${opts.bucket}/${assertKey(key)}`);

  const sign = (method: string, url: URL, headers: Record<string, string>, signQuery: boolean) =>
    new AwsV4Signer({
      method,
      url: url.toString(),
      headers,
      accessKeyId: opts.accessKeyId,
      secretAccessKey: opts.secretAccessKey,
      service: 's3',
      region: 'auto',
      datetime: now().toISOString().replace(/[:-]|\.\d{3}/g, ''),
      signQuery,
      // В подписанной ссылке подписываются и тип с размером: aws4fetch по умолчанию их пропускает.
      allHeaders: signQuery,
    }).sign();

  async function call(method: string, key: string, headers: Record<string, string> = {}, body?: Uint8Array): Promise<Response> {
    const signed = await sign(method, urlOf(key), headers, false);
    // Копия в собственном ArrayBuffer: тело fetch не принимает представление общей памяти.
    return send(signed.url, { method, headers: signed.headers, ...(body ? { body: new Uint8Array(body) } : {}) });
  }

  async function fail(op: string, response: Response): Promise<never> {
    await response.body?.cancel().catch(() => {});
    throw new Error(`хранилище R2: ${op} ответило ${response.status}`);
  }

  return {
    async presignUpload(key, mime, size) {
      const url = urlOf(key);
      url.searchParams.set('X-Amz-Expires', String(UPLOAD_LINK_TTL_SEC));
      const signed = await sign('PUT', url, { 'Content-Type': mime, 'Content-Length': String(size) }, true);
      return { url: signed.url.toString(), headers: { 'Content-Type': mime } };
    },

    async presignDownload(key, { filename, contentType, ttlSeconds, inline = false }) {
      const url = urlOf(key);
      url.searchParams.set('X-Amz-Expires', String(ttlSeconds));
      // Параметры ответа входят в подпись: тип, способ показа и кеширование задаёт портал, а не объект.
      url.searchParams.set('response-content-disposition', contentDisposition(inline ? 'inline' : 'attachment', filename));
      url.searchParams.set('response-content-type', contentType);
      url.searchParams.set('response-cache-control', DOWNLOAD_CACHE_CONTROL);
      return (await sign('GET', url, {}, true)).url.toString();
    },

    async head(key) {
      const response = await call('HEAD', key);
      if (response.status === 404) return null;
      if (!response.ok) return fail('HEAD', response);
      return { size: Number(response.headers.get('content-length')) };
    },

    async move(fromKey, toKey, { contentType, ifMatch }) {
      const copied = await call('PUT', toKey, {
        'x-amz-copy-source': `/${opts.bucket}/${assertKey(fromKey)}`,
        // Метаданные загрузки (Content-Encoding, Content-Disposition, x-amz-meta-*) в копию не переходят.
        'x-amz-metadata-directive': 'REPLACE',
        'Content-Type': contentType,
        // Подменённый после чтения объект не копируется: R2 отвечает 412.
        // Пустая метка не отключает условие: перенос либо сверяет версию, либо не происходит.
        ...(ifMatch !== undefined ? { 'x-amz-copy-source-if-match': ifMatch } : {}),
      });
      if (!copied.ok) return fail('COPY', copied);
      await copied.body?.cancel().catch(() => {});
      await this.remove(fromKey);
    },

    async stream(key) {
      const response = await call('GET', key);
      if (response.status === 404) {
        await response.body?.cancel().catch(() => {});
        throw new StorageObjectMissingError();
      }
      if (!response.ok || !response.body) return fail('GET', response);
      // Без метки версии перенос из карантина нельзя привязать к прочитанному: читать такой объект не будем.
      const etag = response.headers.get('etag');
      if (!etag) {
        await response.body.cancel().catch(() => {});
        throw new Error('хранилище R2: ответ без ETag');
      }
      return { body: response.body, etag };
    },

    async putParts(key, parts, size, contentType) {
      const signed = await sign('PUT', urlOf(key), { 'Content-Type': contentType, 'Content-Length': String(size) }, false);
      const stream = Readable.from(parts, { objectMode: false, highWaterMark: 64 * 1024 });
      const init: RequestInit & { duplex: 'half' } = {
        method: 'PUT', headers: signed.headers, body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, duplex: 'half',
      };
      try {
        const response = await send(signed.url, init);
        if (!response.ok) return await fail('PUT', response);
        await response.body?.cancel().catch(() => {});
      } finally {
        stream.destroy();
      }
    },

    async put(key, body, contentType) {
      const response = await call('PUT', key, { 'Content-Type': contentType, 'Content-Length': String(body.byteLength) }, body);
      if (!response.ok) return fail('PUT', response);
      await response.body?.cancel().catch(() => {});
    },

    async remove(key) {
      const response = await call('DELETE', key);
      if (!response.ok && response.status !== 404) return fail('DELETE', response);
      await response.body?.cancel().catch(() => {});
    },
  };
}
