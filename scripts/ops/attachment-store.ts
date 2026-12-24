// Отдельные ключи R2 с ограничением на свой бакет. Произвольные URL из описи
// не принимаются. Клиент архива не предоставляет DELETE и безусловную запись.
import { AwsV4Signer } from 'aws4fetch';
import { spawnSync } from 'node:child_process';
import { z } from 'zod';

type Environment = Record<string, string | undefined>;
const options = z.object({
  account: z.string().regex(/^[a-f0-9]{32}$/),
  bucket: z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
});

function configuration(env: Environment, role: 'SOURCE' | 'VAULT') {
  const prefix = 'FILES_' + role + '_';
  return options.parse({
    account: env[prefix + 'ACCOUNT'], bucket: env[prefix + 'BUCKET'],
    accessKeyId: env[prefix + 'ACCESS_KEY_ID'], secretAccessKey: env[prefix + 'SECRET_ACCESS_KEY'],
  });
}

export function independentAccounts(env: Environment) {
  const source = configuration(env, 'SOURCE');
  const copy = configuration(env, 'VAULT');
  if (source.account === copy.account || source.accessKeyId === copy.accessKeyId || source.secretAccessKey === copy.secretAccessKey) {
    throw new Error('Требуются независимые учётные записи');
  }
}

const limit = 68 * 1024 * 1024;
const vaultPath = /^(?:points\/[1-9]\d*\.json|versions\/[a-f0-9]{64}\.age|(?:intents|denied)\/[a-f0-9]{64}\.json)$/;
const livePath = /^files\/(?:[A-Za-z0-9_-]{1,64}\/){1,2}[A-Za-z0-9_-]{1,64}$/;

function client(env: Environment, role: 'SOURCE' | 'VAULT', send: typeof fetch) {
  const { account, bucket, accessKeyId, secretAccessKey } = configuration(env, role);
  return async (key: string, data?: Buffer) => {
    if (!(role === 'SOURCE' ? livePath : vaultPath).test(key) || (role === 'SOURCE' && data)) throw new Error('Недопустимый путь');
    const method = data ? 'PUT' : 'GET';
    const url = new URL(`https://${account}.r2.cloudflarestorage.com/${bucket}/${key}`);
    const headers = new Headers();
    if (data) {
      headers.set('If-None-Match', '*');
      headers.set('Content-Type', 'application/octet-stream');
    }
    const body = data ? new Uint8Array(data) : undefined;
    const signed = await new AwsV4Signer({ accessKeyId, secretAccessKey, method, url: url.href, headers,
      service: 's3', region: 'auto', body }).sign();
    return send(signed.url, { method, headers: signed.headers, body, redirect: 'error', signal: AbortSignal.timeout(90_000) });
  };
}

async function read(response: Response) {
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`Ошибка чтения R2 (${response.status})`);
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error('Превышен размер объекта');
    }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}

export function createSource(env: Environment, send: typeof fetch = fetch) {
  const request = client(env, 'SOURCE', send);
  return async (name: string) => {
    const content = await read(await request(name));
    if (!content) throw new Error('Нет объекта источника');
    return content;
  };
}

export function createVault(env: Environment, send: typeof fetch = fetch) {
  const request = client(env, 'VAULT', send);
  return {
    async read(name: string) { return read(await request(name)); },
    async create(name: string, data: Buffer) {
      if (!data.length || data.length > limit) throw new Error('Недопустимый размер версии или описи');
      const response = await request(name, data);
      await response.body?.cancel();
      if (response.status === 412) return false;
      if (response.status !== 200) throw new Error(`Ошибка записи R2 (${response.status})`);
      return true;
    },
  };
}

// age получает байты через stdin. Дочернему процессу не нужны секреты бакетов.
function codec(args: string[]) {
  return async (input: Buffer) => {
    const result = spawnSync('age', args, { input, env: { PATH: process.env.PATH, NODE_ENV: 'production' }, maxBuffer: limit,
      timeout: 90_000, windowsHide: true });
    if (result.status !== 0 || result.error || !result.stdout.length) throw new Error('Ошибка age');
    return result.stdout;
  };
}

export function encryptor(env: Environment) {
  if (env.FILES_IDENTITY) throw new Error('Закрытый ключ недопустим на узле копирования');
  return codec(['-r', z.string().regex(/^age1[a-z0-9]{58}$/).parse(env.FILES_RECIPIENT)]);
}

export function decryptor(env: Environment) {
  if (Object.keys(env).some(key => key.startsWith('FILES_SOURCE_'))) throw new Error('Доступ к исходному бакету на узле возврата не требуется');
  return codec(['-d', '-i', z.string().regex(/^\/[^\r\n]+$/).parse(env.FILES_IDENTITY)]);
}
