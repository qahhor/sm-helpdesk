import { describe, expect, test } from 'vitest';
import * as z from 'zod';
import { parse, requireAdmin, requireFreshAdmin, requireStaff, requireSystem } from '@/modules/hda/api/guards';
import { HdaError } from '@/modules/hda/error';
import { REVIEW_ROLES } from '@/modules/hda/roles';
import type { StaffContext } from '@/modules/hdc/api';

// HDA2, К10 (решение 0568): общие проверки слоя api. Пустой, клиентский и системный актор получают одну ошибку
// forbidden, а не TypeError или разный текст.

const staff = (staffRole: string, freshAuthAt: Date | null = new Date()) =>
  ({ actor: { type: 'staff', userId: 'u', staffRole }, user: { id: 'u', name: 'n', email: 'e' }, isLead: false, freshAuthAt }) as unknown as StaffContext;
const client = { actor: { type: 'client', userId: 'u', orgId: 'o', orgRole: 'member' } } as unknown as StaffContext;
const system = { type: 'system', job: 'test' } as const;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof HdaError ? [error.code, error.field] : ['other'];
  }
  return ['ok'];
};

describe('requireStaff, requireAdmin, requireFreshAdmin', () => {
  test('пустой и клиент: forbidden', () => {
    for (const ctx of [null, undefined, {} as StaffContext, client]) {
      expect(code(() => requireStaff(ctx))).toEqual(['forbidden', null]);
      expect(code(() => requireAdmin(ctx))).toEqual(['forbidden', null]);
      expect(code(() => requireFreshAdmin(ctx))).toEqual(['forbidden', null]);
    }
  });
  test('сотрудник не администратор: сотрудник да, администратор нет', () => {
    expect(code(() => requireStaff(staff('agent_l1')))).toEqual(['ok']);
    expect(code(() => requireAdmin(staff('agent_l1')))).toEqual(['forbidden', null]);
  });
  test('администратор: свежий вход нужен для свежего', () => {
    expect(code(() => requireAdmin(staff('admin', null)))).toEqual(['ok']);
    expect(code(() => requireFreshAdmin(staff('admin', null)))).toEqual(['stale_session', null]);
    expect(code(() => requireFreshAdmin(staff('admin', new Date(Date.now() - 16 * 60_000))))).toEqual(['stale_session', null]);
    expect(code(() => requireFreshAdmin(staff('admin')))).toEqual(['ok']);
  });
});

test('requireSystem: только система, остальным forbidden одного вида', () => {
  expect(code(() => requireSystem(system))).toEqual(['ok']);
  for (const actor of [null, undefined, { type: 'staff', userId: 'u', staffRole: 'admin' }, { type: 'client' }]) {
    expect(code(() => requireSystem(actor as never))).toEqual(['forbidden', null]);
  }
});

test('parse: данные схемы или invalid_input с именем поля', () => {
  const schema = z.strictObject({ topic: z.strictObject({ ru: z.array(z.string().min(2)) }), n: z.number() });
  expect(parse(schema, { topic: { ru: ['ab'] }, n: 1 })).toEqual({ topic: { ru: ['ab'] }, n: 1 });
  expect(code(() => parse(schema, { topic: { ru: ['a'] }, n: 1 }))).toEqual(['invalid_input', 'topic.ru']);
  expect(code(() => parse(schema, null))).toEqual(['invalid_input', null]);
});

test('роли разбора в roles.ts', () => {
  expect(REVIEW_ROLES).toEqual(['agent_l2', 'care', 'admin']);
});
