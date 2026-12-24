import { expect, test } from 'vitest';
import { capture, digest, readPoint, restore, revoke, type Archive, type Item } from '../../scripts/ops/attachment-history';

const id = '0195522d-8bbc-7011-8312-6611aceb3c71';
const scope = '0195522d-8bbc-7011-8312-6611aceb3c72';
const key = `files/${scope}/${id}`;
const file: Item = { kind: 'ticket', scope, id, key, mime: 'image/png', size: 3, sha256: null };
const at = '2026-12-23T12:00:00.000Z';
const now = Date.parse(at) + 180_000;
const snapshot = { at, lsn: '0/FA19', entries: [file] };
const source = async () => Buffer.from('abc');
const identity = async (data: Buffer) => data;

function fixture() {
  const files = new Map<string, Buffer>();
  const vault: Archive = {
    async read(name) { return files.get(name) ?? null; },
    async create(name, data) {
      if (files.has(name)) return false;
      files.set(name, data);
      return true;
    },
  };
  return { files, vault };
}

test('чужой ключ, незавершённая загрузка, повтор ключа, путь карантина, неверные размер и сумма не создают точку', async () => {
  for (const entries of [
    [{ ...file, key: `files/${id}/${id}` }], [{ ...file, key: 'quarantine/' + id }],
    [{ ...file, pending: true }], [file, file], [{ ...file, size: 4 }], [{ ...file, sha256: digest(Buffer.from('xyz')) }],
  ]) {
    const { files, vault } = fixture();
    await expect(capture(vault, source, identity, { ...snapshot, entries }, null)).rejects.toThrow();
    expect([...files.keys()].some(name => name.startsWith('points/'))).toBe(false);
  }
});

test('повтор после сбоя чтения, конкурирующая запись и повреждение истории', async () => {
  const { vault, files } = fixture();
  let broken = true;
  const original = vault.read;
  vault.read = async name => {
    const data = await original(name);
    return broken && data && name.startsWith('versions/') ? Buffer.from('partial') : data;
  };
  await expect(capture(vault, source, identity, snapshot, null)).rejects.toThrow();
  expect([...files.keys()].filter(name => name.startsWith('versions/'))).toHaveLength(1);
  broken = false;
  const tip = await capture(vault, source, identity, snapshot, null);
  expect(await capture(vault, source, identity, snapshot, null)).toEqual(tip);
  expect(files.size).toBe(3); // сумма, версия и опись
  await expect(capture(vault, source, identity, { ...snapshot, lsn: '0/FB01' }, null)).rejects.toThrow();
  const point = await readPoint(vault, tip);
  expect(point.entries[0]?.sha256).toBe(digest(Buffer.from('abc')));
  files.set('points/1.json', Buffer.from('{}'));
  await expect(readPoint(vault, tip)).rejects.toThrow();
});

test('нужны точная точка БД, актуальное согласование и разрешение версии, отзыв действует независимо', async () => {
  const { vault, files } = fixture();
  const tip = await capture(vault, source, identity, snapshot, null);
  const { entries: [entry] } = await readPoint(vault, tip);
  const grant = { point: tip, tip, scope, versions: [entry!.version], reviewedAt: new Date(now).toISOString(),
    database: { at, lsn: snapshot.lsn, inventory: digest(Buffer.from(JSON.stringify(snapshot))) } };
  const run = (changes = {}) => restore(vault, identity, { ...grant, ...changes }, now, async () => {});
  await run();
  await expect(run({ scope: id })).rejects.toThrow();
  await expect(run({ database: null })).rejects.toThrow();
  await expect(run({ database: { ...grant.database, lsn: '0/AB' } })).rejects.toThrow();
  await expect(run({ reviewedAt: new Date(now - 901_000).toISOString() })).rejects.toThrow();
  await expect(run({ versions: [] })).rejects.toThrow();
  const path = 'versions/' + entry!.version + '.age';
  const bytes = files.get(path)!;
  files.set(path, Buffer.from('wrong'));
  await expect(run()).rejects.toThrow();
  files.set(path, bytes);
  await revoke(vault, file, at);
  await expect(run()).rejects.toThrow();
});

test('повтор той же описи не меняет конец, отставание и утрата ранее сохранённой версии видны при проверке', async () => {
  const { verifyPoint } = await import('../../scripts/ops/attachment-history');
  const { vault, files } = fixture();
  const tip = await capture(vault, source, identity, snapshot, null);
  expect(await capture(vault, source, identity, snapshot, tip)).toEqual(tip);
  const point = await readPoint(vault, tip);
  const proof = { at, lsn: point.lsn, inventory: point.inventory };
  expect(await verifyPoint(vault, tip, proof, now)).toMatchObject({ count: 1, lagSeconds: 180 });
  await expect(verifyPoint(vault, tip, proof, now + 901_000)).rejects.toThrow();
  await expect(verifyPoint(vault, tip, { ...proof, inventory: '1'.repeat(64) }, now)).rejects.toThrow();
  files.delete('versions/' + point.entries[0]!.version + '.age');
  await expect(verifyPoint(vault, tip, proof, now)).rejects.toThrow();
});

test('снимок с известной суммой не читает повторно основной бакет, запрет закрывает даже старую точку', async () => {
  const { vault } = fixture();
  const input = { ...snapshot, entries: [{ ...file, sha256: digest(await source()) }] };
  const first = await capture(vault, source, identity, input, null);
  const offline = async (): Promise<Buffer> => { throw new Error('недоступен'); };
  const second = await capture(vault, offline, identity, { ...input, at: '2026-12-23T12:01:00.000Z' }, first);
  expect((await readPoint(vault, second)).entries).toEqual((await readPoint(vault, first)).entries);
  await revoke(vault, file, at);
  const third = await capture(vault, offline, identity, { ...input, at: '2026-12-23T12:02:00.000Z' }, second);
  const result = await readPoint(vault, third);
  expect(result.entries).toHaveLength(0);
  expect(result.removed).toHaveLength(1);
});


test('откат рабочей БД не возвращает удалённые файлы в новую опись даже при повторном появлении ключа', async () => {
  const { vault } = fixture();
  const first = await capture(vault, source, identity, snapshot, null);
  const empty = { ...snapshot, at: '2026-12-23T12:01:00.000Z', entries: [] };
  const second = await capture(vault, source, identity, empty, first);
  const restored = await capture(vault, source, identity, { ...snapshot, at: '2026-12-23T12:02:00.000Z' }, second);
  expect((await readPoint(vault, restored)).entries).toHaveLength(0);
});

test('поздний отзыв при обработке второго файла запрещает подтверждение всего возврата', async () => {
  const { vault } = fixture();
  const other = { ...file, kind: 'idea' as const, key: `files/ideas/${scope}/${id}` };
  const input = { ...snapshot, entries: [file, other] };
  const tip = await capture(vault, source, identity, input, null);
  const point = await readPoint(vault, tip);
  let count = 0;
  await expect(restore(vault, identity, {
    point: tip, tip, scope, versions: point.entries.map(row => row.version), reviewedAt: new Date(now).toISOString(),
    database: { at, lsn: point.lsn, inventory: point.inventory },
  }, now, async () => {
    if (++count === 2) await revoke(vault, file, at);
  })).rejects.toThrow('отозван');
});

test('из восстановленной БД принимается только совпадающий состав описи, время и LSN новой БД отличаются', async () => {
  const { reconcileDatabase } = await import('../../scripts/ops/attachment-history');
  const { vault } = fixture();
  const ref = await capture(vault, source, identity, snapshot, null);
  const restored = { ...snapshot, at: '2026-12-24T12:00:00.000Z', lsn: '1/A1' };
  const proof = await reconcileDatabase(vault, ref, restored);
  expect(proof).toEqual({ at, lsn: snapshot.lsn, inventory: digest(Buffer.from(JSON.stringify(snapshot))) });
  for (const entries of [[], [{ ...file, size: 4 }], [{ ...file, scope: id }], [{ ...file, sha256: 'a'.repeat(64) }]]) {
    await expect(reconcileDatabase(vault, ref, { ...restored, entries })).rejects.toThrow();
  }
});

test('после сбоя перед записью точки потеря первичного бакета не ломает повтор для строк со старым и новым форматом суммы', async () => {
  for (const sha256 of [digest(await source()), null]) {
    const { vault, files } = fixture();
    const batch = { ...snapshot, entries: [{ ...file, sha256 }] };
    const create = vault.create;
    vault.create = async (name, data) => {
      if (name.startsWith('points/')) throw new Error('обрыв');
      return create(name, data);
    };
    await expect(capture(vault, source, identity, batch, null)).rejects.toThrow('обрыв');
    vault.create = create;
    const offline = async (): Promise<Buffer> => { throw new Error('источник потерян'); };
    const receipt = await capture(vault, offline, identity, batch, null);
    expect((await readPoint(vault, receipt)).entries[0]?.sha256).toBe(digest(await source()));
    expect([...files.keys()].filter(k => k.startsWith('versions/'))).toHaveLength(1);
  }
});
