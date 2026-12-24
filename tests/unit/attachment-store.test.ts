import { expect, test } from 'vitest';
import { createVault, createSource, independentAccounts } from '../../scripts/ops/attachment-store';

const env = {
  FILES_SOURCE_ACCOUNT: 'a'.repeat(32), FILES_VAULT_ACCOUNT: 'b'.repeat(32),
  FILES_SOURCE_BUCKET: 'live', FILES_VAULT_BUCKET: 'private-history',
  FILES_SOURCE_ACCESS_KEY_ID: 'primary', FILES_SOURCE_SECRET_ACCESS_KEY: 'primary-secret',
  FILES_VAULT_ACCESS_KEY_ID: 'vault', FILES_VAULT_SECRET_ACCESS_KEY: 'vault-secret',
};
const version = 'versions/' + 'a'.repeat(64) + '.age';

test('один аккаунт или общие ключи не считаются независимыми', () => {
  independentAccounts(env);
  expect(() => independentAccounts({ ...env, FILES_SOURCE_ACCOUNT: env.FILES_VAULT_ACCOUNT })).toThrow();
  expect(() => independentAccounts({ ...env, FILES_SOURCE_ACCESS_KEY_ID: 'vault' })).toThrow();
  expect(() => createVault({ ...env, FILES_VAULT_BUCKET: 'x/../secret' })).toThrow();
});

test('адаптер источника только читает, архив пишет с If-None-Match и не следует перенаправлениям', async () => {
  const seen: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    expect(url.protocol).toBe('https:');
    const headers = new Headers(init?.headers);
    const vault = url.hostname.startsWith(env.FILES_VAULT_ACCOUNT);
    expect(headers.get('authorization')).toContain('Credential=' + (vault ? 'vault' : 'primary') + '/');
    if (init?.method === 'PUT') {
      expect(headers.get('if-none-match')).toBe('*');
      expect(vault).toBe(true);
    }
    seen.push(init!.method!);
    return new Response('ok', { status: seen.length === 3 ? 412 : 200 });
  };
  const read = createSource(env, send);
  const vault = createVault(env, send);
  expect(String(await read('files/org/file'))).toBe('ok');
  expect(await vault.create(version, Buffer.from('ok'))).toBe(true);
  expect(await vault.create(version, Buffer.from('other'))).toBe(false);
  await expect(vault.read('../leak')).rejects.toThrow();
  expect(seen).toEqual(['GET', 'PUT', 'PUT']);
});

test('сбой сети, отказ и превышение предела не подменяются отсутствием объекта', async () => {
  const vault = createVault(env, async () => new Response('secret-body', { status: 403 }));
  await expect(vault.read('points/1.json')).rejects.toThrow(/^Ошибка чтения R2 \(403\)$/);
  const missing = createVault(env, async () => new Response('', { status: 404 }));
  expect(await missing.read('points/1.json')).toBeNull();
  const oversized = createSource(env, async () => new Response('', { headers: { 'content-length': '999999999' } }));
  await expect(oversized('files/org/file')).rejects.toThrow();
  await expect(createSource(env, async () => { throw new Error('offline'); })('files/org/file')).rejects.toThrow();
});
