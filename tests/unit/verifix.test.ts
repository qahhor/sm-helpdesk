import { expect, test } from 'vitest';
import { previousMonth } from '@/modules/hdt/api/staff-kpi';
import { HrmUnavailableError } from '@/modules/hdu/hrm/types';
import { createVerifixHrm } from '@/modules/hdu/hrm/verifix';
import type { GuardedPost, GuardedPostOptions } from '@/security/outbound';

// HRM Verifix (план INT1, шаг INT1-6, решение 0436): вход client_credentials формой, Bearer и project_code, проверка
// подключения известным методом графиков, неизвестные методы честно отвечают not_supported. Сеть подменена.

type Sent = { url: string; opts: GuardedPostOptions };

function fake(answer: (sent: Sent) => { status: number; body?: string }): { post: GuardedPost; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    post: async (_cfg, input, opts) => {
      const item = { url: String(input), opts };
      sent.push(item);
      return answer(item);
    },
  };
}

const cfg = { url: 'https://app.verifix.com/', clientId: 'hub-client', clientSecret: 'secret-123', filialId: '42', allowLoopback: false };

test('проверка: токен формой один раз, затем schedule$list с Bearer, project_code и филиалом', async () => {
  const { post, sent } = fake(({ url }) => (url.endsWith('/security/oauth/token') ? { status: 200, body: JSON.stringify({ access_token: 'tok-1', expires_in: 3600 }) } : { status: 200, body: JSON.stringify({ data: [], meta: {} }) }));
  const hrm = createVerifixHrm({ ...cfg, post, now: () => 1_000_000 });
  await hrm.check();
  await hrm.check();
  expect(sent.map((s) => s.url)).toEqual(['https://app.verifix.com/security/oauth/token', 'https://app.verifix.com/b/vhr/api/v1/core/schedule$list', 'https://app.verifix.com/b/vhr/api/v1/core/schedule$list']);
  expect(sent[0]!.opts.form).toBe(true);
  expect(Object.fromEntries(new URLSearchParams(sent[0]!.opts.body))).toEqual({ grant_type: 'client_credentials', client_id: 'hub-client', client_secret: 'secret-123', scope: 'read' });
  expect(sent[1]!.opts.headers).toEqual({ authorization: 'Bearer tok-1', project_code: 'vhr', filial_id: '42' });
  expect(JSON.parse(sent[1]!.opts.body)).toEqual({ limit: 1 });
});

test('отказ 401: refused и новый токен в следующий раз; сбой сети: unavailable; неизвестные методы: not_supported без запросов', async () => {
  let tokens = 0;
  const { post, sent } = fake(({ url }) => {
    if (url.endsWith('/token')) return { status: 200, body: JSON.stringify({ access_token: `tok-${++tokens}` }) };
    return { status: 401, body: '' };
  });
  const hrm = createVerifixHrm({ ...cfg, post });
  await expect(hrm.check()).rejects.toMatchObject({ code: 'refused' });
  await expect(hrm.check()).rejects.toMatchObject({ code: 'refused' });
  expect(tokens).toBe(2);
  const before = sent.length;
  await expect(hrm.workdays([1], '2026-12-01', '2026-12-31')).rejects.toMatchObject({ code: 'not_supported' });
  await expect(hrm.sendKpi('2026-11', [])).rejects.toBeInstanceOf(HrmUnavailableError);
  expect(sent.length).toBe(before);
  const down = createVerifixHrm({ ...cfg, post: async () => { throw new Error('ECONNRESET'); } });
  await expect(down.check()).rejects.toMatchObject({ code: 'unavailable' });
});

test('прошлый месяц в поясе календаря, в том числе через Новый год', () => {
  expect(previousMonth(new Date('2026-12-01T01:00:00Z'), 'Asia/Tashkent')).toBe('2026-11');
  expect(previousMonth(new Date('2027-01-01T01:00:00Z'), 'Asia/Tashkent')).toBe('2026-12');
  // 31.12 22:00 UTC это уже 1 января по Ташкенту.
  expect(previousMonth(new Date('2026-12-31T22:00:00Z'), 'Asia/Tashkent')).toBe('2026-12');
});
