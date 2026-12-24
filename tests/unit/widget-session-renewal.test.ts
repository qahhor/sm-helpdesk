import { expect, test, vi } from 'vitest';
import { requestWithRenewal } from '@/ui/widget/session';

// Токен виджета истёк, пока компьютер спал: таймер продления не сработал, первый запрос получает 401. Запрос ждёт
// следующий токен и повторяется один раз (замечание M5 проверки M6, решение 0061).

const status = (code: number) => new Response(null, { status: code });
const token = (sub: string, org: string, srv: string, jti = '1') =>
  'a.' + Buffer.from(JSON.stringify({ sub, org, srv, jti })).toString('base64url') + '.b';
const stale = token('u', 'a', 's');
const fresh = token('u', 'a', 's', '2');

test.each([false, true])('отказ сессии не запускает продление, при смене области отбрасывается (смена %s)', async (switched) => {
  const denied = new Response(null, { status: 403, headers: { 'X-Hub-Embed-Session': 'denied' } });
  let active = true;
  const send = vi.fn(async () => {
    active = !switched;
    return denied;
  });
  const renew = vi.fn(async () => fresh);
  const response = await requestWithRenewal(send, stale, renew, () => active);
  expect(response.status).toBe(switched ? 401 : 403);
  expect(response.headers.get('X-Hub-Embed-Session')).toBe(switched ? null : 'denied');
  expect(send).toHaveBeenCalledOnce();
  expect(renew).not.toHaveBeenCalled();
});

test('отказ сессии при повторе после 401 сохраняет заголовок и не вызывает второй обмен', async () => {
  const denied = new Response(null, { status: 403, headers: { 'X-Hub-Embed-Session': 'denied' } });
  const send = vi.fn(async (value: string | null) => value === fresh ? denied : status(401));
  const renew = vi.fn(async () => fresh);
  expect(await requestWithRenewal(send, stale, renew)).toBe(denied);
  expect(send.mock.calls).toEqual([[stale], [fresh]]);
  expect(renew).toHaveBeenCalledOnce();
});

test('поздний 401 после успешного продления повторяется с уже полученным токеном без ещё одного обмена', async () => {
  const renew = vi.fn(async () => null);
  const send = vi.fn(async (value: string | null) => status(value === fresh ? 200 : 401));
  const response = await requestWithRenewal(send, stale, renew, () => true, () => fresh);
  expect(response.status).toBe(200);
  expect(send.mock.calls).toEqual([[stale], [fresh]]);
  expect(renew).not.toHaveBeenCalled();
});

test('401: новый токен у хозяина, один повтор с ним', async () => {
  const send = vi.fn(async (token: string | null) => status(token === fresh ? 201 : 401));
  const renew = vi.fn(async () => fresh);
  const response = await requestWithRenewal(send, stale, renew);
  expect(response.status).toBe(201);
  expect(send.mock.calls.map(([token]) => token)).toEqual([stale, fresh]);
  expect(renew).toHaveBeenCalledTimes(1);
});

test('повтор только один: второй 401 возвращается странице как есть', async () => {
  const send = vi.fn(async () => status(401));
  const renew = vi.fn(async () => fresh);
  expect((await requestWithRenewal(send, stale, renew)).status).toBe(401);
  expect(send).toHaveBeenCalledTimes(2);
  expect(renew).toHaveBeenCalledTimes(1);
});

test('после 401 запрос не повторяется от имени другого пользователя, организации или сервера', async () => {
  for (const next of [token('v', 'a', 's'), token('u', 'b', 's'), token('u', 'a', 'z'), 'broken']) {
    const send = vi.fn(async () => status(401));
    const response = await requestWithRenewal(send, stale, async () => next);
    expect(response.status).toBe(401);
    expect(send).toHaveBeenCalledOnce();
  }
});

test.each(['до запроса', 'на первой странице', 'при продлении', 'при повторе'])('смена области %s исключает и запрос, и запоздалые данные', async (step) => {
  let active = step !== 'до запроса';
  const send = vi.fn(async (value: string | null) => {
    if (value === stale && step !== 'на первой странице') return status(401);
    active = false;
    return Response.json({ items: ['Чужая строка'], nextCursor: 'after' });
  });
  const response = await requestWithRenewal(send, stale, async () => {
    if (step === 'при продлении') active = false;
    return fresh;
  }, () => active);
  expect(response.status).toBe(401);
  expect(await response.text()).toBe('');
  expect(send).toHaveBeenCalledTimes(step === 'до запроса' ? 0 : step === 'при повторе' ? 2 : 1);
});

test('нового токена нет: ответ 401 без повтора; другие ответы без продления', async () => {
  const send = vi.fn(async () => status(401));
  expect((await requestWithRenewal(send, 'stale', async () => null)).status).toBe(401);
  expect(send).toHaveBeenCalledTimes(1);
  const ok = vi.fn(async () => status(200));
  const renew = vi.fn(async () => 'fresh');
  expect((await requestWithRenewal(ok, 'live', renew)).status).toBe(200);
  expect(renew).not.toHaveBeenCalled();
});
