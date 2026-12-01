import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { NOTIFICATION_KINDS } from '@/modules/hdn/schema';

// W15, строка A2.3 (долг K2 B11): миграция 0166 пересобрала ограничение hdn_notifications_c1 без предела ожидания
// блокировки и с полным просмотром таблицы под ACCESS EXCLUSIVE. Применённую миграцию не правят; каждая следующая,
// которая меняет перечень видов, ставит SET LOCAL lock_timeout, добавляет ограничение NOT VALID (без просмотра), а
// проверяет прежние строки отдельным файлом (своя транзакция, запись в таблицу не ждёт).

const DIR = 'drizzle';
const files = readdirSync(DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const sql = (name: string) =>
  readFileSync(join(DIR, name), 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
const touching = files.filter((name) => name >= '0167' && /hdn_notifications_c1/.test(sql(name)));
const adds = touching.filter((name) => /ADD CONSTRAINT hdn_notifications_c1/.test(sql(name)));

test('перечень видов уведомлений в базе собран последней миграцией ограничения и равен NOTIFICATION_KINDS', () => {
  const last = [...files].reverse().find((name) => /ADD CONSTRAINT hdn_notifications_c1/.test(sql(name)))!;
  const list = /ADD CONSTRAINT hdn_notifications_c1 CHECK \(kind IN \(([^)]*)\)\)/.exec(sql(last));
  expect(list, last).not.toBeNull();
  const kinds = [...list![1]!.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
  expect(kinds).toEqual([...NOTIFICATION_KINDS]);
});

test('после 0166 ограничение видов меняется с lock_timeout и NOT VALID, проверка прежних строк отдельным файлом', () => {
  expect(adds.length).toBeGreaterThan(0);
  for (const name of adds) {
    const text = sql(name);
    expect(text.indexOf('SET LOCAL lock_timeout'), name).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('SET LOCAL lock_timeout'), name).toBeLessThan(text.indexOf('hdn_notifications'));
    expect(text, name).toMatch(/ADD CONSTRAINT hdn_notifications_c1 CHECK \([^;]*\) NOT VALID;/);
    // Проверка в том же файле шла бы той же транзакцией, под той же блокировкой ACCESS EXCLUSIVE.
    expect(text, name).not.toMatch(/VALIDATE CONSTRAINT/);
    const validate = touching.find((later) => later > name && /VALIDATE CONSTRAINT hdn_notifications_c1/.test(sql(later)));
    expect(validate, `${name}: нет файла с VALIDATE CONSTRAINT`).toBeDefined();
    expect(sql(validate!)).toMatch(/SET LOCAL lock_timeout[^;]*;\s*ALTER TABLE hdn_notifications VALIDATE CONSTRAINT hdn_notifications_c1;/);
  }
});
