#!/usr/bin/env node
// Запускается отдельно от портала. Входные документы оператора должны быть закрыты
// от других пользователей. См. docs/runbooks/attachment-backup.md.
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { capture, readPoint, receiptNumber, reconcileDatabase, restore, revoke, validateInventory, verifyPoint } from './attachment-history.ts';
import { createSource, createVault, decryptor, encryptor, independentAccounts } from './attachment-store.ts';

function document(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const meta = fstatSync(fd);
    if (!meta.isFile() || meta.mode & 0o077 || meta.size > 68 * 1024 * 1024) throw new Error('Нужен закрытый файл');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

export async function runHistory(args, env, send = fetch) {
  const [action, first, second] = args;
  if (args.length !== (['show', 'validate', 'receipt-number'].includes(action) ? 2 : 3)) throw new Error('Проверьте аргументы');
  if (action === 'receipt-number') return receiptNumber(document(first));
  if (action === 'validate') return { count: validateInventory(document(first)).entries.length };
  const archive = createVault(env, send);
  if (action === 'capture') {
    independentAccounts(env);
    return capture(archive, createSource(env, send), encryptor(env), document(first), second === 'first' ? null : document(second));
  }
  if (action === 'show') return readPoint(archive, document(first));
  if (action === 'reconcile') return reconcileDatabase(archive, document(first), document(second));
  if (action === 'check') return verifyPoint(archive, document(first), document(second));
  if (action === 'deny') {
    const point = await readPoint(archive, document(first));
    const file = point.entries.find(row => row.version === second);
    if (!file) throw new Error('Нет такой версии');
    const { kind, id, scope, key, mime, size, sha256 } = file;
    await revoke(archive, { kind, id, scope, key, mime, size, sha256 }, new Date().toISOString());
    return { denied: true };
  }
  if (action === 'restore') {
    if (!isAbsolute(second)) throw new Error('Нужен абсолютный путь вне портала');
    const request = document(first);
    const open = decryptor(env);
    const started = Date.now();
    mkdirSync(second, { mode: 0o700 });
    const write = (name, bytes) => writeFileSync(join(second, name), bytes, { flag: 'wx', mode: 0o600 });
    // Не использовать исходные ключи в путях. Каталог без complete.json не прошёл проверку.
    const count = await restore(archive, open, request, started, async (file, data) => write(file.version, data));
    if (Date.now() - Date.parse(request.reviewedAt) > 900_000) throw new Error('Повторите сверку допуска');
    const summary = { count, elapsedMs: Date.now() - started, point: request.point };
    write('complete.json', JSON.stringify(summary) + '\n');
    return summary;
  }
  throw new Error('Неизвестная команда истории');
}

if (import.meta.main) {
  try {
    process.umask(0o077);
    const result = await runHistory(process.argv.slice(2), process.env);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch {
    // В ошибке валидатора и провайдера могут оказаться фрагменты секретов или данных.
    console.error('RDY1. Операция с вложениями не подтверждена. Проверьте доступ, опись, журнал и общую точку.');
    process.exitCode = 2;
  }
}
