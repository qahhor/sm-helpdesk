import { DrizzleQueryError } from 'drizzle-orm';
import { expect, test } from 'vitest';
import type { AppDb } from '@/db/client';
import { createWithActor } from '@/db/with-actor';

// withActor отдаёт сервисам ошибку базы, а не обёртку Drizzle с текстом запроса и значениями параметров (в них данные
// клиентов). В сборке Next.js класс DrizzleQueryError бывает из другой копии модуля, и instanceof не срабатывает:
// браузерный тест kb-spaces поймал это на удалении раздела (решение 0193). Обёртка узнаётся и по полям.

const STAFF = { type: 'staff', userId: '00000000-0000-4000-8000-000000000001', staffRole: 'admin', ip: null } as const;

function failingDb(error: unknown): AppDb {
  const tx = { execute: async () => undefined };
  return { transaction: async (fn: (t: typeof tx) => Promise<unknown>) => (await fn(tx), Promise.reject(error)) } as unknown as AppDb;
}

const pgError = Object.assign(new Error('violates foreign key constraint "hdk_sections_f2"'), { code: '23503' });

test('the database error comes out of DrizzleQueryError', async () => {
  const run = createWithActor(failingDb(new DrizzleQueryError('delete from hdk_sections', ['secret'], pgError)));
  await expect(run(STAFF as never, async () => 1)).rejects.toBe(pgError);
});

test('a wrapper of another copy of drizzle-orm is unwrapped too, its parameters do not leave withActor', async () => {
  class ForeignQueryError extends Error {
    constructor(
      readonly query: string,
      readonly params: unknown[],
      override readonly cause: unknown,
    ) {
      super(`Failed query: ${query}\nparams: ${params.join(',')}`);
    }
  }
  const run = createWithActor(failingDb(new ForeignQueryError('delete from hdk_sections', ['secret'], pgError)));
  await expect(run(STAFF as never, async () => 1)).rejects.toBe(pgError);
});

test('other errors pass through unchanged', async () => {
  const other = new Error('boom');
  const run = createWithActor(failingDb(other));
  await expect(run(STAFF as never, async () => 1)).rejects.toBe(other);
});

// Независимая проверка K0, находка B7 (решение 0199): у ошибки PostgreSQL поле detail содержит значения строки ("Key
// (lower(name ->> 'ru'))=(секретный проект) already exists", адрес почты). withActor его вырезает, код, имя ограничения
// и текст без значений остаются.
test('detail of a PostgreSQL error with values does not leave withActor, code and constraint stay', async () => {
  const unique = Object.assign(new Error('duplicate key value violates unique constraint "hdk_tags_u1"'), {
    code: '23505',
    constraint: 'hdk_tags_u1',
    detail: "Key (lower(name ->> 'ru'::text))=(секретный проект) already exists.",
  });
  const run = createWithActor(failingDb(new DrizzleQueryError('insert into hdk_tags', ['секретный проект'], unique)));
  const error = (await run(STAFF as never, async () => 1).catch((e: unknown) => e)) as Record<string, unknown>;
  expect(error).toBe(unique);
  expect(error.code).toBe('23505');
  expect(error.constraint).toBe('hdk_tags_u1');
  expect(error.detail).toBeUndefined();
  expect(JSON.stringify(error) + String(error)).not.toContain('секретный');
  // Ошибка базы без обёртки Drizzle (запрос драйвером внутри транзакции) тоже без значений.
  const bare = Object.assign(new Error('null value in column "email" violates not-null constraint'), { code: '23502', detail: 'Failing row contains (a@b.uz).' });
  const caught = (await createWithActor(failingDb(bare))(STAFF as never, async () => 1).catch((e: unknown) => e)) as Record<string, unknown>;
  expect(caught.detail).toBeUndefined();
});
