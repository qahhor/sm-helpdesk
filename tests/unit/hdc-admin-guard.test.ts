import { expect, test } from 'vitest';
import type { StaffActor } from '@/db/with-actor';
import { adminGuards, FRESH_SIGN_IN_SEC, type StaffContext } from '@/modules/hdc/staff-session';

// Одна проверка администратора и свежего входа для всех модулей (план HDC2, 0.3): отказ каждый модуль получает своей ошибкой.

class DemoError extends Error {
  constructor(readonly code: 'forbidden' | 'stale_session') {
    super(code);
  }
}
const guard = adminGuards(DemoError);
const now = new Date('2026-12-25T10:00:00Z');
const ctx = (staffRole: StaffActor['staffRole'], freshAuthAt: Date | null = now): StaffContext => ({
  actor: { type: 'staff', userId: 'u1', staffRole }, user: { id: 'u1', name: 'Камила', email: 'k@smartup.example' }, isLead: true, freshAuthAt,
});
const codeOf = (run: () => unknown) => {
  try {
    run();
    return 'ok';
  } catch (error) {
    return error instanceof DemoError ? error.code : 'чужая ошибка';
  }
};

test('администратор проходит и возвращается актором, остальные роли и признак руководителя не дают доступа', () => {
  expect(guard.requireAdmin(ctx('admin'))).toEqual({ type: 'staff', userId: 'u1', staffRole: 'admin' });
  for (const role of ['agent_l1', 'agent_l2', 'care', 'product', 'sales'] as const) expect(codeOf(() => guard.requireAdmin(ctx(role))), role).toBe('forbidden');
});

test('пустой контекст и чужой вид актора дают отказ, а не TypeError', () => {
  expect(codeOf(() => guard.requireAdmin(null))).toBe('forbidden');
  expect(codeOf(() => guard.requireAdmin(undefined))).toBe('forbidden');
  expect(codeOf(() => guard.requireAdmin({ actor: { type: 'client', staffRole: 'admin' } } as never))).toBe('forbidden');
  expect(codeOf(() => guard.requireAdminActor({ type: 'system', job: 'x', staffRole: 'admin' } as never))).toBe('forbidden');
});

test('свежий вход: ровно на границе 15 минут проходит, позже и без отметки просит войти, роль проверяется первой', () => {
  const at = (seconds: number) => new Date(now.getTime() - seconds * 1000);
  expect(codeOf(() => guard.requireFreshAdmin(ctx('admin', at(FRESH_SIGN_IN_SEC)), now))).toBe('ok');
  expect(codeOf(() => guard.requireFreshAdmin(ctx('admin', at(FRESH_SIGN_IN_SEC + 1)), now))).toBe('stale_session');
  expect(codeOf(() => guard.requireFreshAdmin(ctx('admin', null), now))).toBe('stale_session');
  expect(codeOf(() => guard.requireFreshAdmin(ctx('care', null), now))).toBe('forbidden');
});
