import { expect, test } from 'vitest';
import { describeAction, type DryRunRefs } from '@/modules/hdw/core/actions';
import type { TicketSnapshot } from '@/modules/hdw/evaluate';
import { QUEUES, queueChangeRefusal, type Queue, TICKET_STATUSES, type TicketStatus } from '@/modules/hdt/pref';

// HDW1, А (находка К2): смену очереди правилом и её описание в пробном прогоне решает одна функция модуля обращений.
// Раньше пробный прогон держал свою копию правил переходов и мог расходиться с применением.

const NOW = new Date('2026-12-15T10:00:00Z');
const refs: DryRunRefs = { roster: [], tags: new Map(), templates: new Map(), endpoints: new Map() };

const snapshot = (status: TicketStatus, queue: Queue): TicketSnapshot => ({
  ticketId: '019a0000-0000-7000-8000-000000000001',
  orgId: '019a0000-0000-7000-8000-0000000000bb',
  number: 1042,
  type: 'bug',
  moduleId: null,
  priority: 'p3',
  impact: 'minor',
  status,
  queue,
  source: 'portal',
  locale: 'ru',
  orgCategory: null,
  tagIds: [],
  title: '',
  description: '',
  createdOn: NOW,
  lastClientMessageOn: null,
  lastStaffMessageOn: null,
  rating: null,
  isWorkingTime: true,
  assigneeId: null,
  aiHandoffReason: null,
  hasSignature: false,
  knownProblemId: null,
});

test('решённое и закрытое обращение очередь не меняет', () => {
  for (const status of ['resolved', 'closed'] as const) expect(queueChangeRefusal(status, 'l2', 'l1')).toBe('transition_refused');
});

test('с первой линии уходит только из статусов передачи', () => {
  expect(queueChangeRefusal('new', 'l1', 'l2')).toBeNull();
  expect(queueChangeRefusal('waiting_customer', 'l1', 'care')).toBeNull();
  expect(queueChangeRefusal('in_development', 'l1', 'l2')).toBe('transition_refused');
});

test('из разработки на первую линию нельзя', () => {
  expect(queueChangeRefusal('in_development', 'l2', 'l1')).toBe('transition_refused');
  expect(queueChangeRefusal('in_development', 'l2', 'care')).toBeNull();
});

test('пробный прогон отвечает так же, как проверка применения, на всей таблице', () => {
  for (const status of TICKET_STATUSES)
    for (const from of QUEUES)
      for (const to of QUEUES) {
        if (from === to) continue;
        const described = describeAction({ action: 'set_queue', queue: to }, snapshot(status, from), refs, NOW);
        const refusal = queueChangeRefusal(status, from, to);
        expect(described.ok, `${status} ${from} -> ${to}`).toBe(refusal === null);
        if (refusal) expect(described.detail).toBe(refusal);
      }
});
