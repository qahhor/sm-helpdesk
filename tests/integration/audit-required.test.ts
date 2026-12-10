import { expect, test } from 'vitest';
import { createTestChannel, setChannelStatus } from '@/modules/hdh/api/accounts';
import { createProblem, setProblemStatus } from '@/modules/hdp/api/problems';
import { setStatus } from '@/modules/hdt/api';
import { changeStaffRole, setStaffState } from '@/modules/hdu/api/staff-manage';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Перечень смен статуса и прав, которые проверка pnpm check (scripts/checks/audit-required.mjs) не видит: значение
// для set() собрано в переменной (`set(next)`), разворотом (`set({ ...set })`) или условием. Каждая такая функция
// вызывается через свой api и должна оставить запись журнала аудита с нужным действием и объектом (аудит удобства
// 06.12.2026, А10; план UX7, решение 1). Новая смена статуса через переменную добавляется сюда строкой, как таблица
// в тест изоляции.

channelsPerTest();

type Case = {
  /** Функция api и строка, где значение set() собрано в переменной. */
  name: string;
  action: string;
  /** Делает смену и возвращает идентификатор объекта, который должен стоять в записи журнала. */
  run: (f: Fixture) => Promise<string>;
};

const CASES: Case[] = [
  {
    name: 'changeStaffRole: hdu/core/staff.ts changeStaffRow, set(next) - роль',
    action: 'staff.role_changed',
    run: async (f) => {
      await changeStaffRole(staffCtx(f.adminStaff), { userId: f.l1.userId, role: 'agent_l2' });
      return f.l1.userId;
    },
  },
  {
    name: 'setStaffState: hdu/core/staff.ts changeStaffRow, set(next) - блокировка',
    action: 'staff.state_changed',
    run: async (f) => {
      await setStaffState(staffCtx(f.adminStaff), { userId: f.care.userId, state: 'passive' });
      return f.care.userId;
    },
  },
  {
    name: 'setStatus: hdt/core/agent-actions.ts flushTicketTx и hdt/core/sla.ts refreshSla, set({ ...set }) - статус обращения',
    action: 'ticket.status_changed',
    run: async (f) => {
      await setStatus(staffCtx(f.l1), { number: f.tickets.aOrg.number, to: 'in_progress' });
      return f.tickets.aOrg.ticketId;
    },
  },
  {
    name: 'setStatus с решением: те же flushTicketTx и refreshSla, статус resolved вместе с полями решения',
    action: 'ticket.status_changed',
    run: async (f) => {
      await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
      await setStatus(staffCtx(f.l1), { number: f.tickets.aOrg.number, to: 'resolved', resolution: 'solved' });
      return f.tickets.aOrg.ticketId;
    },
  },
  {
    name: 'setProblemStatus: hdp/core/problems.ts updateProblemTx, set(set) - статус проблемы',
    action: 'problem.status_changed',
    run: async () => {
      const l2 = staffCtx(await staffWithRole('agent_l2'));
      const { number } = await createProblem(l2, { internalTitle: 'Отчёт не строится' });
      await setProblemStatus(l2, { number, status: 'fixed' });
      return (await pools.root.query(`select problem_id from hdp_problems where number = $1`, [number])).rows[0].problem_id as string;
    },
  },
  {
    name: 'setChannelStatus: hdh/core/accounts.ts setAccountStatusTx, set(условие) - выключение канала',
    action: 'channel.account_changed',
    run: async (f) => {
      const admin = staffCtx(f.adminStaff);
      const { accountId } = await createTestChannel(admin, { name: 'Канал перечня' });
      expect(await setChannelStatus(admin, { accountId, status: 'disabled' })).toBe(true);
      return accountId;
    },
  },
];

test.each(CASES.map((c) => [c.name, c] as const))('%s пишет журнал аудита', async (_name, c) => {
  const f = await seedTwoOrgs();
  const rows = (objectId: string) =>
    pools.root.query(`select action from hdc_audit_log where action = $1 and object_id = $2`, [c.action, objectId]).then((r) => r.rows);
  const objectId = await c.run(f);
  expect(await rows(objectId)).toEqual([{ action: c.action }]);
});
