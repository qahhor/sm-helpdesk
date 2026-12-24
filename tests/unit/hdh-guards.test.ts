import { describe, expect, test } from 'vitest';
import { LINE_ROLES, parse, requireAdmin, requireCare, requireFreshAdmin, requireLine } from '@/modules/hdh/api/guards';
import * as z from 'zod';

// HDH1, часть И (разбор hdh-improve.md, К2; решение 0600): проверки прав и разбор ввода каналов в одном месте.

type Role = 'agent_l1' | 'agent_l2' | 'care' | 'product' | 'admin' | 'sales';
const ctx = (staffRole: Role, freshAuthAt: Date | null = new Date()) =>
  ({ actor: { type: 'staff', userId: '00000000-0000-4000-8000-000000000001', staffRole }, freshAuthAt }) as unknown as Parameters<typeof requireFreshAdmin>[0];
const code = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (error) {
    return (error as { code?: string }).code ?? 'error';
  }
};

describe('роли', () => {
  test('линия: все, кто отвечает клиентам; product нет', () => {
    expect(LINE_ROLES).toEqual(['agent_l1', 'agent_l2', 'care', 'admin', 'sales']);
    for (const role of LINE_ROLES) expect(code(() => requireLine(ctx(role)))).toBe('ok');
    expect(code(() => requireLine(ctx('product')))).toBe('forbidden');
    expect(code(() => requireLine(null))).toBe('forbidden');
    expect(code(() => requireLine({ actor: { type: 'client' } }))).toBe('forbidden');
  });
  test('care и admin; администратор', () => {
    expect(['care', 'admin', 'agent_l1'].map((r) => code(() => requireCare(ctx(r as Role))))).toEqual(['ok', 'ok', 'forbidden']);
    expect(['admin', 'care'].map((r) => code(() => requireAdmin(ctx(r as Role))))).toEqual(['ok', 'forbidden']);
  });
  test('свежий вход администратора: 15 минут', () => {
    expect(code(() => requireFreshAdmin(ctx('admin')))).toBe('ok');
    expect(code(() => requireFreshAdmin(ctx('admin', new Date(Date.now() - 16 * 60_000))))).toBe('stale_session');
    expect(code(() => requireFreshAdmin(ctx('admin', null)))).toBe('stale_session');
    expect(code(() => requireFreshAdmin(ctx('care')))).toBe('forbidden');
  });
});

test('разбор ввода: ошибка схемы становится invalid_input', () => {
  expect(parse(z.object({ n: z.number() }), { n: 1 })).toEqual({ n: 1 });
  expect(code(() => parse(z.object({ n: z.number() }), { n: 'x' }))).toBe('invalid_input');
});
