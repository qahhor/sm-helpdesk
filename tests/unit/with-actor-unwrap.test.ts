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
