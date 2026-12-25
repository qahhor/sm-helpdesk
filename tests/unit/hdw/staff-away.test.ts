import { expect, test } from 'vitest';
import { describeAction, type DryRunRefs, lineCandidates } from '@/modules/hdw/core/actions';
import type { TicketSnapshot } from '@/modules/hdw/evaluate';
import type { StaffMember } from '@/modules/hdu/api/automation';

// "Не назначать мне до" (HDW1, Ж; решение 0580): отсутствующий сотрудник не входит в распределение по кругу, а
// назначение его по имени в пробном прогоне описано тем же отказом user_absent, что при применении.

const NOW = new Date('2026-12-15T10:00:00Z');
const here: StaffMember = { userId: '019a0000-0000-7000-8000-0000000000a1', name: 'Азиз', role: 'agent_l1', awayUntil: null, isLead: false };
const away: StaffMember = { userId: '019a0000-0000-7000-8000-0000000000a2', name: 'Дилноза', role: 'agent_l1', awayUntil: '2026-12-20', isLead: false };
const refs: DryRunRefs = { roster: [here, away], tags: new Map(), templates: new Map(), endpoints: new Map() };
const snapshot = { status: 'new', queue: 'l1', assigneeId: null } as unknown as TicketSnapshot;

test('распределение по кругу не берёт отсутствующего', () => {
  expect(lineCandidates([here, away], 'l1').map((member) => member.userId)).toEqual([here.userId]);
  expect(lineCandidates([away], 'l1')).toEqual([]);
});

test('пробный прогон: назначить отсутствующего нельзя, присутствующего можно', () => {
  expect(describeAction({ action: 'assign', userId: away.userId }, snapshot, refs, NOW)).toEqual({ action: 'assign', ok: false, detail: 'user_absent' });
  expect(describeAction({ action: 'assign', userId: here.userId }, snapshot, refs, NOW)).toMatchObject({ action: 'assign', ok: true, to: 'Азиз' });
  expect(describeAction({ action: 'assign_round_robin' }, snapshot, { ...refs, roster: [away] }, NOW)).toEqual({ action: 'assign_round_robin', ok: false, detail: 'no_candidates' });
});

test('пробный прогон по кругу: отсутствующий исполнитель этой линии остаётся, чужой линии нет', () => {
  const kept = { ...snapshot, assigneeId: away.userId } as TicketSnapshot;
  expect(describeAction({ action: 'assign_round_robin' }, kept, refs, NOW)).toMatchObject({ ok: true, unchanged: true, to: 'Дилноза' });
  expect(describeAction({ action: 'assign_round_robin' }, kept, { ...refs, roster: [away] }, NOW)).toMatchObject({ ok: true, unchanged: true });
  const l2 = { ...away, role: 'agent_l2' as const };
  expect(describeAction({ action: 'assign_round_robin' }, kept, { ...refs, roster: [here, l2] }, NOW)).toMatchObject({ ok: true, to: null });
});
