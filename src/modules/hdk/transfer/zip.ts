import { crc32, inflateRawSync } from 'node:zlib';
import { TransferError } from './errors';

const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const END = 0x06054b50;
const UTF8 = 0x0800;
const MAX_ENTRIES = 4000;
const MAX_TOTAL = 128 * 1024 * 1024;
const MAX_ENTRY = 5 * 1024 * 1024;

function check(condition: unknown): asserts condition {
  if (!condition) throw new TransferError('zip_invalid');
}

type Entry = { name: string; offset: number; compressed: number; size: number; checksum: number; method: number; flags: number };

/** Read bounded, single-volume ZIP archives. An approved oversized entry is omitted before decompression. */
export function readTransferZip(
  bytes: Uint8Array,
  include: (name: string) => boolean = () => true,
  skipOversized?: (name: string) => boolean,
): Map<string, Uint8Array> {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  check(zip.length >= 22 && zip.length <= MAX_TOTAL);
  let end = zip.length - 22;
  const limit = Math.max(0, end - 65_535);
  while (end >= limit && (zip.readUInt32LE(end) !== END || end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end--;
  check(end >= limit && zip.readUInt32LE(end + 4) === 0);
  const entries = zip.readUInt16LE(end + 10);
  check(entries === zip.readUInt16LE(end + 8) && entries <= MAX_ENTRIES);
  let cursor = zip.readUInt32LE(end + 16);
  const centralOffset = cursor;
  check(cursor + zip.readUInt32LE(end + 12) === end);
  const result = new Map<string, Uint8Array>();
  const paths = new Set<string>();
  const selected: Entry[] = [];
  let total = 0;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let index = 0; index < entries; index++) {
    check(cursor + 46 <= end && zip.readUInt32LE(cursor) === CENTRAL);
    const pathLength = zip.readUInt16LE(cursor + 28);
    const nameEnd = cursor + 46 + pathLength;
    const next = nameEnd + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
    check(nameEnd <= end && next <= end && pathLength <= 2048 && zip.readUInt16LE(cursor + 34) === 0);
    const name = decoder.decode(zip.subarray(cursor + 46, nameEnd));
    check(name && !/[\\:\x00-\x1f]/.test(name) && !name.replace(/\/$/, '').split('/').some((part) => !part || part === '.' || part === '..'));
    check(!paths.has(name));
    paths.add(name);
    const entry = {
      name, offset: zip.readUInt32LE(cursor + 42), compressed: zip.readUInt32LE(cursor + 20),
      size: zip.readUInt32LE(cursor + 24), checksum: zip.readUInt32LE(cursor + 16),
      method: zip.readUInt16LE(cursor + 10), flags: zip.readUInt16LE(cursor + 8),
    };
    if (!name.endsWith('/') && include(name)) {
      if (entry.size > MAX_ENTRY) {
        check(skipOversized?.(name));
      } else {
        total += entry.size;
        check(total <= MAX_TOTAL);
        selected.push(entry);
      }
    }
    cursor = next;
  }
  check(cursor === end);
  for (const { name, offset, compressed, size, checksum, method, flags } of selected) {
    check((flags & ~0x080e) === 0 && (method === 0 || method === 8));
    check(offset + 30 <= centralOffset && zip.readUInt32LE(offset) === LOCAL);
    check(zip.readUInt16LE(offset + 8) === method && zip.readUInt16LE(offset + 6) === flags);
    const nameEnd = offset + 30 + zip.readUInt16LE(offset + 26);
    const start = nameEnd + zip.readUInt16LE(offset + 28);
    check(start + compressed <= centralOffset && decoder.decode(zip.subarray(offset + 30, nameEnd)) === name);
    const data = zip.subarray(start, start + compressed);
    const contents = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, size) });
    check(contents.length === size && crc32(contents) === checksum);
    result.set(name, contents);
  }
  return result;
}

/** Build a ZIP with stored entries. The caller controls every entry name. */
export function writeTransferZip(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return Buffer.concat(transferZipParts(files, (body) => ({ size: body.byteLength, checksum: crc32(body) })));
}

export function transferZipParts<T>(files: ReadonlyMap<string, T>, describe: (entry: T) => { size: number; checksum: number }): (Uint8Array | T)[] {
  check(files.size <= 65535);
  const locals: (Uint8Array | T)[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const [name, bytes] of files) {
    const filename = Buffer.from(name);
    const { size, checksum } = describe(bytes);
    const local = Buffer.alloc(30 + filename.length);
    local.writeUInt32LE(LOCAL);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8, 6);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(filename.length, 26);
    filename.copy(local, 30);
    locals.push(local, bytes);
    const entry = Buffer.alloc(46 + filename.length);
    entry.writeUInt32LE(CENTRAL);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(UTF8, 8);
    entry.writeUInt16LE(33, 14);
    entry.writeUInt32LE(checksum, 16);
    entry.writeUInt32LE(size, 20);
    entry.writeUInt32LE(size, 24);
    entry.writeUInt16LE(filename.length, 28);
    entry.writeUInt32LE(offset, 42);
    filename.copy(entry, 46);
    directory.push(entry);
    directorySize += entry.length;
    offset += local.length + size;
    check(offset <= 0xffffffff);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return [...locals, ...directory, end];
}
