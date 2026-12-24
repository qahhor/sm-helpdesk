import { expect, test } from 'vitest';
import type { StaffActor } from '@/db/with-actor';
import { CODE_CHECK_ROLES, CODE_READER_ROLES } from '@/modules/hda/pref';
import { AI_WRITER_ROLES, REVIEW_ROLES } from '@/modules/hda/roles';
import { can, permissionGuard, PERMISSIONS, type Permission } from '@/modules/hdc/permissions';
import type { StaffContext } from '@/modules/hdc/staff-session';
import { LINE_ROLES } from '@/modules/hdh/api/guards';
import { IDEA_MODERATOR_ROLES } from '@/modules/hdi/pref';
import { KB_PUBLISHER_ROLES } from '@/modules/hdk/pref';
import { ANNOUNCEMENT_WRITER_ROLES, PROBLEM_WRITER_ROLES } from '@/modules/hdp/pref';
import { PLAYBOOK_KEEPERS } from '@/modules/hdr/util';
import { DEVELOPMENT_ROLES, LIVE_CHAT_ROLES, METRICS_BREAKDOWN_ROLES, REPORT_REVIEW_ROLES, SALES_LINE_ROLES, STAFF_WRITE_ROLES } from '@/modules/hdt/pref';
import { HUMAN_STAFF_ROLES, ORG_MANAGER_ROLES } from '@/modules/hdu/pref';
import { WRITER_ROLES } from '@/modules/hdw/core/references';

// Перечень разрешений (план HDC2, 1.3; решение 0659): права ролей до переноса и после одинаковы.

const line = ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'];
const second = ['agent_l2', 'care', 'admin'];
/** Снимок прав до переноса. Меняется только вместе с решением о правах. */
const BEFORE: Record<Permission, { roles: string[]; lead?: true }> = {
  'tickets.write': { roles: line },
  'tickets.develop': { roles: second },
  'tickets.sales_line': { roles: ['sales', 'care', 'admin'] },
  'chat.live': { roles: line },
  'guests.invite': { roles: ['agent_l1', 'agent_l2', 'care', 'admin'] },
  'ai.assist': { roles: ['agent_l1', 'agent_l2', 'care', 'admin'] },
  'ai.review': { roles: second },
  'code.read': { roles: second },
  'code.check': { roles: ['agent_l1', 'agent_l2', 'care', 'admin'] },
  'knowledge.publish': { roles: second },
  'playbooks.keep': { roles: second, lead: true },
  'problems.write': { roles: second },
  'announcements.write': { roles: ['care', 'admin'] },
  'ideas.moderate': { roles: ['product', 'admin'] },
  'organizations.manage': { roles: ['care', 'admin'] },
  'reports.review': { roles: ['care', 'admin'] },
  'metrics.breakdown': { roles: ['care', 'product', 'admin'], lead: true },
  'settings.channels': { roles: ['care', 'admin'] },
  'settings.manage': { roles: ['admin'] },
  'staff.manage': { roles: ['admin'] },
  'audit.read': { roles: ['admin'] },
};
const ctx = (staffRole: StaffActor['staffRole'], isLead = false, freshAuthAt: Date | null = new Date()): StaffContext => ({
  actor: { type: 'staff', userId: 'u1', staffRole }, user: { id: 'u1', name: 'Камила', email: 'k@smartup.example' }, isLead, freshAuthAt,
});

test('права каждой роли и руководителя прежние', () => {
  expect(Object.keys(PERMISSIONS).sort()).toEqual(Object.keys(BEFORE).sort());
  for (const [permission, before] of Object.entries(BEFORE) as [Permission, { roles: string[]; lead?: true }][])
    for (const role of HUMAN_STAFF_ROLES) {
      expect(can(ctx(role), permission), `${role} ${permission}`).toBe(before.roles.includes(role));
      expect(can(ctx(role, true), permission), `руководитель ${role} ${permission}`).toBe(before.roles.includes(role) || before.lead === true);
    }
});

test('списки ролей модулей берутся из перечня или совпадают с ним', () => {
  const same = (roles: readonly string[], permission: Permission) => expect([...roles].sort(), permission).toEqual([...PERMISSIONS[permission].roles].sort());
  same(STAFF_WRITE_ROLES, 'tickets.write');
  same(WRITER_ROLES, 'tickets.write');
  same(LINE_ROLES, 'tickets.write');
  same(DEVELOPMENT_ROLES, 'tickets.develop');
  same(SALES_LINE_ROLES, 'tickets.sales_line');
  same(LIVE_CHAT_ROLES, 'chat.live');
  same(AI_WRITER_ROLES, 'ai.assist');
  same(REVIEW_ROLES, 'ai.review');
  same(CODE_READER_ROLES, 'code.read');
  same(CODE_CHECK_ROLES, 'code.check');
  same(KB_PUBLISHER_ROLES, 'knowledge.publish');
  same(PLAYBOOK_KEEPERS, 'playbooks.keep');
  same(PROBLEM_WRITER_ROLES, 'problems.write');
  same(ANNOUNCEMENT_WRITER_ROLES, 'announcements.write');
  same(IDEA_MODERATOR_ROLES, 'ideas.moderate');
  same(ORG_MANAGER_ROLES, 'organizations.manage');
  same(REPORT_REVIEW_ROLES, 'reports.review');
  same(METRICS_BREAKDOWN_ROLES, 'metrics.breakdown');
});

test('не сотрудник и пустой контекст прав не имеют', () => {
  for (const wrong of [null, undefined, {}, { actor: { type: 'client', staffRole: 'admin' }, isLead: true }, { actor: { type: 'system', staffRole: 'admin' } }])
    expect(can(wrong as never, 'metrics.breakdown')).toBe(false);
});

test('проверка с отказом: ошибка модуля, свежий вход по требованию', () => {
  class DemoError extends Error {
    constructor(readonly code: 'forbidden' | 'stale_session') {
      super(code);
    }
  }
  const require_ = permissionGuard(DemoError);
  const code = (run: () => unknown) => {
    try {
      run();
      return 'ok';
    } catch (error) {
      return (error as DemoError).code;
    }
  };
  expect(require_(ctx('care'), 'organizations.manage')).toMatchObject({ staffRole: 'care' });
  expect(code(() => require_(ctx('product'), 'organizations.manage'))).toBe('forbidden');
  expect(code(() => require_(ctx('care', false, null), 'organizations.manage'))).toBe('ok');
  expect(code(() => require_(ctx('care', false, null), 'organizations.manage', { fresh: true }))).toBe('stale_session');
  expect(code(() => require_(ctx('product', false, null), 'organizations.manage', { fresh: true }))).toBe('forbidden');
});
