// Независимая история RDY1. Портал формирует только опись. Архив не умеет удалять
// и перезаписывать объекты. Ключ расшифровки нужен только при закрытом возврате.
import { createHash } from 'node:crypto';
import { z } from 'zod';

export type Reader = { read(name: string): Promise<Buffer | null> };
export type Archive = Reader & { create(name: string, bytes: Buffer): Promise<boolean> };
type Codec = (bytes: Buffer) => Promise<Buffer>;
export const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const encode = (object: unknown) => Buffer.from(JSON.stringify(object));
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const time = z.iso.datetime();
const id = z.uuid();
const item = z.strictObject({
  kind: z.enum(['ticket', 'idea', 'kb']), scope: id, id,
  key: z.string().max(250), mime: z.string().min(1).max(255), size: z.int().positive().max(64 * 1024 * 1024),
  sha256: hash.nullable(),
});
export type Item = z.infer<typeof item>;

function validateKey(file: Item) {
  const { kind, scope, id: object, key } = file;
  const expected = kind === 'ticket' ? `files/${scope}/${object}`
    : kind === 'idea' ? `files/ideas/${scope}/${object}` : `files/kb/media/${object}`;
  if (key === expected) return;
  // Прежняя медиатека сохраняет ключ статьи и тот же идентификатор файла.
  const parts = key.split('/');
  if (kind === 'kb' && id.safeParse(parts[2]).success && key === `files/kb/${parts[2]}/${object}`) return;
  throw new Error('Ключ не соответствует типу, владельцу или файлу');
}

const database = z.strictObject({ at: time, lsn: z.string().regex(/^[0-9A-F]{1,8}\/[0-9A-F]{1,8}$/) });
const inventory = database.extend({ entries: z.array(item) });
const receipt = z.strictObject({ number: z.int().positive(), sha256: hash });
type Receipt = z.infer<typeof receipt>;
export const receiptNumber = (input: unknown) => receipt.parse(input).number;
const version = item.extend({ sha256: hash, version: hash, encryptedSize: z.int().positive(), encryptedSha256: hash });
type Version = z.infer<typeof version>;
const pointSchema = database.extend({
  schema: z.literal(1), number: z.int().positive(), previous: receipt.nullable(), inventory: hash,
  entries: z.array(version), removed: z.array(version),
});
type Point = z.infer<typeof pointSchema>;

const pathOf = (number: number) => `points/${number}.json`;
const identity = (file: Item) => [file.kind, file.scope, file.id, file.key];
const denial = (file: Item) => 'denied/' + digest(encode(identity(file))) + '.json';
const versionOf = (file: Item, sha: string) => digest(encode([...identity(file), file.mime, file.size, sha]));
const blob = (value: string) => 'versions/' + value + '.age';

function checkItems(items: Item[]) {
  const keys = new Set<string>();
  for (const file of items) {
    validateKey(file);
    if (keys.has(file.key)) throw new Error('Повтор ключа в описи');
    keys.add(file.key);
  }
}

export async function readPoint(archive: Reader, reference: Receipt): Promise<Point> {
  const ref = receipt.parse(reference);
  const data = await archive.read(pathOf(ref.number));
  if (!data || digest(data) !== ref.sha256) throw new Error('Повреждена или отсутствует опись точки');
  const point = pointSchema.parse(JSON.parse(data.toString('utf8')));
  if (point.number !== ref.number || (point.previous?.number ?? 0) !== ref.number - 1) throw new Error('Нарушен порядок описи');
  checkItems(point.entries);
  checkItems(point.removed);
  for (const file of [...point.entries, ...point.removed]) {
    if (versionOf(file, file.sha256) !== file.version) throw new Error('Повреждена версия');
  }
  return point;
}

// В первые 64 байта записываем SHA-256 с привязкой к версии. При повторе после
// обрыва случайно зашифрованный age объект уже может существовать без описи.
function unpack(data: Buffer | null, value: string) {
  if (!data || data.length <= 64) throw new Error('Неполный объект');
  const encrypted = data.subarray(64);
  const sum = digest(Buffer.concat([Buffer.from(value), encrypted]));
  if (!data.subarray(0, 64).equals(Buffer.from(sum))) throw new Error('Нарушена целостность объекта');
  return encrypted;
}

async function readVersion(archive: Reader, file: Version) {
  const data = await archive.read(blob(file.version));
  if (!data || data.length !== file.encryptedSize || digest(data) !== file.encryptedSha256) {
    throw new Error('Архивная версия не совпала с описью');
  }
  return unpack(data, file.version);
}

async function saveVersion(archive: Archive, file: Item, source: (key: string) => Promise<Buffer>, seal: Codec, fingerprint: string): Promise<Version> {
  // До загрузки старого файла без суммы закрепляем её за конкретной описью.
  // После обрыва можно проверить уже записанную версию без первичного бакета.
  const intent = 'intents/' + digest(encode([fingerprint, identity(file)])) + '.json';
  const saved = file.sha256 === null ? await archive.read(intent) : null;
  let sha256 = file.sha256 ?? (saved && hash.parse(JSON.parse(saved.toString('utf8'))));
  let plain: Buffer | undefined;
  if (!sha256) {
    plain = await source(file.key);
    if (plain.length !== file.size) throw new Error('Исходный файл отличается от БД');
    sha256 = digest(plain);
    const binding = encode(sha256);
    await archive.create(intent, binding);
    if (!(await archive.read(intent))?.equals(binding)) throw new Error('Не подтверждена сумма исходного файла');
  }
  const value = versionOf(file, sha256);
  const name = blob(value);
  let stored = await archive.read(name);
  if (!stored) {
    plain ??= await source(file.key);
    if (plain.length !== file.size || digest(plain) !== sha256) throw new Error('Исходный файл отличается от БД');
    const encrypted = await seal(plain);
    if (!encrypted.length) throw new Error('Пустой результат шифрования');
    const sum = digest(Buffer.concat([Buffer.from(value), encrypted]));
    const data = Buffer.concat([Buffer.from(sum), encrypted]);
    const created = await archive.create(name, data);
    stored = await archive.read(name);
    if (created && !stored?.equals(data)) throw new Error('Не подтверждена запись версии');
  }
  if (!stored) throw new Error('Нет версии после записи');
  unpack(stored, value);
  return { ...file, sha256, version: value, encryptedSize: stored.length, encryptedSha256: digest(stored) };
}

export function validateInventory(input: unknown) {
  const batch = inventory.parse(input);
  checkItems(batch.entries);
  return batch;
}

export async function capture(archive: Archive, source: (key: string) => Promise<Buffer>, seal: Codec, input: unknown, parent: Receipt | null) {
  const batch = validateInventory(input);
  const previous = receipt.nullable().parse(parent);
  const prior = previous ? await readPoint(archive, previous) : null;
  const fingerprint = digest(encode(batch));
  if (previous && prior?.inventory === fingerprint) {
    if (await archive.read(pathOf(previous.number + 1))) throw new Error('Опись уже не последняя');
    return previous;
  }
  if (prior && Date.parse(prior.at) >= Date.parse(batch.at)) throw new Error('Устаревшая опись');
  const number = (previous?.number ?? 0) + 1;
  const existing = await archive.read(pathOf(number));
  if (existing) {
    const ref = { number, sha256: digest(existing) };
    const saved = await readPoint(archive, ref);
    if (saved.inventory !== fingerprint || saved.previous?.sha256 !== previous?.sha256) throw new Error('Номер занят другой операцией');
    for (const entry of saved.entries) await readVersion(archive, entry);
    return ref;
  }

  const current = new Map(prior?.entries.map(file => [file.key, file]));
  const entries: Version[] = [];
  for (const file of batch.entries) {
    if (await archive.read(denial(file))) continue;
    const old = current.get(file.key);
    // Чистые неизменённые вложения имеют контрольную сумму в БД. Старые записи
    // без неё каждый раз читаются заново. ETag не используется как сумма файла.
    const next = old && file.sha256 && versionOf(file, file.sha256) === old.version
      ? old : await saveVersion(archive, file, source, seal, fingerprint);
    entries.push(next);
    if (!old || JSON.stringify(identity(old)) === JSON.stringify(identity(file))) current.delete(file.key);
  }
  // Запрет записывается отдельно до фиксации описи. Иначе старая БД со
  // свежим временем запроса могла бы вернуть уже выбывшее вложение.
  for (const { kind, scope, id, key, sha256, size, mime } of current.values()) {
    await revoke(archive, { kind, scope, id, key, sha256, size, mime }, batch.at);
  }
  const manifest: Point = {
    schema: 1, number, previous, inventory: fingerprint, at: batch.at, lsn: batch.lsn,
    entries, removed: [...current.values()],
  };
  const bytes = encode(manifest);
  const ref = { number, sha256: digest(bytes) };
  await archive.create(pathOf(number), bytes);
  await readPoint(archive, ref);
  return ref;
}

// Отдельный неизменяемый запрет распространяется на все версии одного ключа,
// включая точки, созданные до отзыва. Снятие запретов этой командой невозможно.
export async function revoke(archive: Archive, input: unknown, at: string) {
  const file = item.parse(input);
  validateKey(file);
  const path = denial(file);
  const data = encode({ at: time.parse(at), file: identity(file) });
  if (await archive.read(path)) return;
  const created = await archive.create(path, data);
  const stored = await archive.read(path);
  if (!stored || (created && !stored.equals(data))) throw new Error('Отзыв не подтверждён');
}

// Восстановленный сервер живёт в другое время и может иметь другую историю WAL.
// Сверяем полную новую выборку с составом исходной транзакции, включая запреты.
export async function reconcileDatabase(archive: Reader, ref: Receipt, restored: unknown) {
  const point = await readPoint(archive, ref);
  const { entries } = validateInventory(restored);
  const { at, lsn } = point;
  const fingerprint = digest(encode({ at, lsn, entries }));
  if (fingerprint !== point.inventory) throw new Error('В восстановленной БД отличается состав вложений');
  return { at, lsn, inventory: fingerprint };
}

const confirmation = database.extend({ inventory: hash });

function matchDatabase(point: Point, input: unknown) {
  const proof = confirmation.parse(input);
  if (proof.at !== point.at || proof.lsn !== point.lsn || proof.inventory !== point.inventory) {
    throw new Error('Нет подтверждения общей точки восстановления');
  }
}

// Квитанцию БД подаёт независимая проверка DBA. LSN из рабочей БД сам по себе
// не подтверждает доставку WAL. Полное чтение проверяет также старые объекты.
export async function verifyPoint(archive: Reader, ref: Receipt, proof: unknown, now?: number) {
  const point = await readPoint(archive, ref);
  matchDatabase(point, proof);
  for (const file of point.entries) {
    if (await archive.read(denial(file))) throw new Error('Для отзыва требуется свежая опись');
    await readVersion(archive, file);
  }
  const lag = (now ?? Date.now()) - Date.parse(point.at);
  if (!Number.isFinite(lag) || lag < 0 || lag > 900_000) throw new Error('Нарушен предел общей точки 15 минут');
  if (await archive.read(pathOf(ref.number + 1))) throw new Error('Для проверки нужна последняя точка');
  return { count: point.entries.length, lagSeconds: Math.ceil(lag / 1000) };
}

const approval = z.strictObject({
  point: receipt, tip: receipt, scope: id, versions: z.array(hash).min(1), reviewedAt: time,
  database: confirmation,
});

export async function restore(
  archive: Reader, open: Codec, input: unknown, now: number,
  stage: (file: Version, bytes: Buffer) => Promise<void>,
) {
  const request = approval.parse(input);
  const age = now - Date.parse(request.reviewedAt);
  if (!Number.isFinite(age) || age < 0 || age > 900_000 || request.point.number > request.tip.number
    || await archive.read(pathOf(request.tip.number + 1))) throw new Error('Нужна свежая сверка прав и конца журнала');
  const point = await readPoint(archive, request.point);
  const latest = await readPoint(archive, request.tip);
  matchDatabase(point, request.database);
  const ids = new Set(request.versions);
  const selected = point.entries.filter(file => file.scope === request.scope && ids.has(file.version));
  if (selected.length !== request.versions.length) throw new Error('Не подтверждены права на все версии');
  const live = new Set(latest.entries.map(file => JSON.stringify(identity(file))));
  for (const file of selected) {
    if (!live.has(JSON.stringify(identity(file))) || await archive.read(denial(file))) throw new Error('Доступ отозван');
  }
  for (const file of selected) {
    const data = await open(await readVersion(archive, file));
    if (data.length !== file.size || digest(data) !== file.sha256) throw new Error('Повреждён восстановленный файл');
    if (await archive.read(denial(file))) throw new Error('Доступ отозван во время проверки');
    await stage(file, data);
  }
  for (const file of selected) {
    if (await archive.read(denial(file))) throw new Error('Доступ отозван до завершения возврата');
  }
  if (await archive.read(pathOf(request.tip.number + 1))) throw new Error('Журнал изменился при восстановлении');
  return selected.length;
}
