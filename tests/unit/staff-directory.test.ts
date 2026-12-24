import { expect, test } from 'vitest';
import { directory, directoryParams, staffHref } from '@/app/[locale]/(agent)/agent/settings/staff/directory';

const labels = { agent_l1: 'Первая линия', care: 'Customer Care', admin: 'Администратор' };
const person = { name: 'Азиз', email: 'first@example.test', userId: 'u1', state: 'active', isLead: true, role: 'agent_l1', hasSecondFactor: true, isSelf: false } as const;
const rows = [person, { ...person, name: 'Камила', userId: 'u2', email: 'care@example.test', role: 'care', state: 'passive', isLead: false, hasSecondFactor: false } as const];
const pending = [{ invitationId: 'i1', email: 'invite@example.test', role: 'care' as const, expiresOn: new Date() }];
const view = (q: Record<string, string>) => directory(rows, pending, new Map([['u1', '2026-12-26']]), directoryParams(q, Object.keys(labels)), labels, 'руководитель');

test('счётчики учитывают поиск и роль до выбора состояния, приглашения считаются отдельно', () => {
  expect(view({}).counts).toEqual({ all: 3, active: 1, passive: 1, pending: 1 });
  const blocked = view({ byRole: 'care', scope: 'passive', find: 'customer' });
  expect(blocked.counts).toEqual({ all: 2, active: 0, passive: 1, pending: 1 });
  expect(blocked.people).toEqual([rows[1]]);
  expect(blocked.invites).toEqual([]);
  expect(view({ scope: 'pending' }).people).toEqual([]);
  expect(view({ find: 'invite@' }).invites).toEqual(pending);
  expect(view({ find: 'первая first@' }).people).toEqual([person]);
});

test('при отсутствии, признаке руководителя и проверке второго фактора учитываются только учётные записи', () => {
  for (const flag of ['away', 'lead', 'on']) {
    expect(view({ flag }).people).toEqual([person]);
    expect(view({ flag }).invites).toEqual([]);
  }
  expect(view({ flag: 'off' }).people).toEqual([rows[1]]);
  expect(view({ scope: 'active', flag: 'off' }).people).toEqual([]);
});

test('адрес списка отделён от подтверждений и не принимает подмену роли и состояния', () => {
  const filters = directoryParams({ byRole: 'bot', scope: 'allx', flag: 'zzz', role: 'admin', confirm: 'block', find: '  А & Б  ' }, Object.keys(labels));
  expect(staffHref(filters)).toBe('/agent/settings/staff?find=%D0%90+%26+%D0%91');
  expect(staffHref({ ...filters, byRole: 'care' }, { user: 'u1' })).toContain('byRole=care&user=u1');
  expect(view({ flag: 'lead', scope: 'pending' }).invites).toEqual(pending);
});
