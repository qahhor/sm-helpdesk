import { expect, test } from 'vitest';
import { cleanupAnswers } from '@/modules/hdk/api/answer';
import { pools } from './helpers/db';

// Ночная очистка ответов AI справки (ТЗ 18.8; разбор модуля hdk, план MR2, пункт Д): ответы старше 13 месяцев и
// истёкшие сохранённые ответы удаляются, свежие остаются. Только система.

const SYSTEM = { type: 'system', job: 'maintenance.cleanup' } as const;
const hash = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Ответ с заданным временем создания: время ставит триггер, поэтому оно правится без триггеров. */
async function answer(createdOn: string): Promise<string> {
  const id = (
    await pools.root.query(
      `insert into hdk_answers (poll_token_hash, question_clean, locale, actor_kind, status, offered, answered_on)
       values ($1, 'Как провести накладную', 'ru', 'public', 'no_answer', '[]', now()) returning answer_id`,
      [hash()],
    )
  ).rows[0].answer_id as string;
  const client = await pools.root.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update hdk_answers set created_on = $2::timestamptz where answer_id = $1`, [id, createdOn]);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
  return id;
}
const cached = (expiresOn: string) =>
  pools.root
    .query(
      `insert into hdk_answer_cache (question_hash, locale, lead_id, block_refs, article_ids, expires_on)
       values ($1, 'ru', 'steps', '[{"x":1}]', array[uuidv7()], $2::timestamptz) returning cache_id`,
      [hash(), expiresOn],
    )
    .then((r) => r.rows[0].cache_id as string);
const exists = (table: string, column: string, id: string) =>
  pools.root.query(`select 1 from ${table} where ${column} = $1`, [id]).then((r) => r.rows.length === 1);

test('ответы старше 13 месяцев и истёкшие сохранённые ответы удаляются, свежие остаются', async () => {
  const now = new Date('2026-12-11T10:00:00Z');
  const old = await answer('2025-11-10T10:00:00Z');
  const recent = await answer('2025-11-12T10:00:00Z');
  const expired = await cached(new Date(Date.now() - 60_000).toISOString());
  const alive = await cached(new Date(Date.now() + 86_400_000).toISOString());
  const result = await cleanupAnswers(SYSTEM, now);
  expect(result.answers).toBeGreaterThanOrEqual(1);
  expect(result.cache).toBeGreaterThanOrEqual(1);
  expect(await exists('hdk_answers', 'answer_id', old)).toBe(false);
  expect(await exists('hdk_answers', 'answer_id', recent)).toBe(true);
  expect(await exists('hdk_answer_cache', 'cache_id', expired)).toBe(false);
  expect(await exists('hdk_answer_cache', 'cache_id', alive)).toBe(true);
});

test('очистку запускает только система', async () => {
  await expect(cleanupAnswers({ type: 'public' } as never)).rejects.toMatchObject({ code: 'forbidden' });
});
