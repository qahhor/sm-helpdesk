import { expect, test } from 'vitest';
import { consumeClientRateLimits, rateKey } from '@/modules/hdc/rate-limit';
import { captureQueries } from './helpers/bulk';
import { clientA, pools } from './helpers/db';

const scope = 'suggest-test';
const user = rateKey(scope + ':user', clientA.userId);
const org = rateKey(scope + ':org', clientA.orgId);
const perUser = { limit: 3, windowSec: 60 };
const perOrg = { limit: 1, windowSec: 3600 };
const counter = async (key: string) => (await pools.root.query(
  'select hits, window_on, expires_on from hdc_rate_limits where code = $1', [key],
)).rows[0];

test.each([false, true])('обе квоты списываются одной командой, диагностика включена = %s', async details => {
  const events: string[] = [];
  const observe = (stage: string, ms: number) => {
    expect(Number.isFinite(ms) && ms >= 0).toBe(true);
    events.push(stage);
  };
  const consume = () => consumeClientRateLimits(scope, clientA, perUser, perOrg, details ? observe : undefined);
  const { queries, result } = await captureQueries(consume);
  expect(result).toEqual({ allowed: true, retryAfterSec: 0 });
  expect(queries).toHaveLength(1);
  expect(queries[0]!.values).toEqual(expect.arrayContaining([user, org]));
  expect(queries[0]!.text).not.toContain(scope);
  expect(events).toEqual(details ? ['perUser', 'perOrg'] : []);

  // Первый отказ начинает полное окно организации, повтор не продлевает его.
  expect(await consume()).toEqual({ allowed: false, retryAfterSec: 3600 });
  await pools.root.query(`update hdc_rate_limits set window_on = window_on - interval '20 minutes',
    expires_on = expires_on - interval '20 minutes' where code = $1`, [org]);
  const blocked = await counter(org);
  const retry = await consume();
  expect(retry.allowed).toBe(false);
  expect(retry.retryAfterSec).toBeGreaterThan(2390);
  expect(retry.retryAfterSec).toBeLessThanOrEqual(2400);
  const latest = await counter(org);
  expect(latest).toEqual({ ...blocked, hits: 3 });

  // Оба отказа организации учтены у пользователя. Теперь до организации не доходим.
  events.length = 0;
  expect(await consume()).toEqual({ allowed: false, retryAfterSec: 60 });
  expect(events).toEqual(details ? ['perUser'] : []);
  expect(await counter(org)).toEqual(latest);
  expect((await counter(user)).hits).toBe(4);
});

test('после истечения блокировки обе квоты начинают свои окна с первой попытки', async () => {
  await pools.root.query(`insert into hdc_rate_limits (code, hits, window_on, expires_on)
    select code, 9, now() - interval '2 days', now() - interval '1 day' from unnest($1::text[]) as codes(code)`, [[user, org]]);
  expect(await consumeClientRateLimits(scope, clientA, perUser, perOrg)).toEqual({ allowed: true, retryAfterSec: 0 });
  for (const [key, rule] of [[user, perUser], [org, perOrg]] as const) {
    const row = await counter(key);
    expect(row.hits).toBe(1);
    expect(row.expires_on.getTime() - row.window_on.getTime()).toBe(rule.windowSec * 1000);
  }
});

test('окно организации истекло во время ожидания строки пользователя', async () => {
  await consumeClientRateLimits(scope, clientA, perUser, perOrg);
  const locker = await pools.root.connect();
  let call: ReturnType<typeof consumeClientRateLimits> | undefined;
  let settled: Promise<unknown> | undefined;
  try {
    await locker.query('begin');
    await locker.query('select 1 from hdc_rate_limits where code = $1 for update', [user]);
    call = consumeClientRateLimits(scope, clientA, perUser, perOrg);
    settled = Promise.allSettled([call]);
    await expect.poll(async () => (await locker.query(`select 1 from pg_locks
      where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`)).rowCount,
    { timeout: 5000 }).toBeGreaterThan(0);
    // Граница заведомо позже начала команды. ON CONFLICT увидит новую версию строки.
    await locker.query(`update hdc_rate_limits set window_on = date_trunc('milliseconds', clock_timestamp()) - interval '1 hour',
      expires_on = clock_timestamp() where code = $1`, [org]);
  } finally {
    try {
      await locker.query('commit');
    } finally {
      locker.release();
      await settled;
    }
  }
  expect(await call).toEqual({ allowed: true, retryAfterSec: 0 });
  expect((await counter(org)).hits).toBe(1);
  expect((await counter(user)).hits).toBe(2);
});

test('два пользователя одной организации параллельно тратят ровно свои и общие попытки', async () => {
  const other = { ...clientA, userId: 'another' };
  const calls = await Promise.all(Array.from({ length: 16 }, (_, i) =>
    consumeClientRateLimits(scope, i % 2 ? clientA : other, perUser, { ...perOrg, limit: 4 })));
  expect(calls.filter(r => r.allowed)).toHaveLength(4);
  expect((await counter(user)).hits).toBe(8);
  expect((await counter(rateKey(scope + ':user', other.userId))).hits).toBe(8);
  expect((await counter(org)).hits).toBe(6);
});

test('ошибка записи организации откатывает и попытку пользователя', async () => {
  await pools.root.query('insert into hdc_rate_limits (code, window_on, hits) values ($1, now(), 2147483647)', [org]);
  await expect(consumeClientRateLimits(scope, clientA, perUser, perOrg)).rejects.toMatchObject({ code: '22003' });
  expect(await counter(user)).toBeUndefined();
  expect((await counter(org)).hits).toBe(2147483647);
});
