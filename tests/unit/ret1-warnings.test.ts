import { expect, test } from 'vitest';
import { measureWarnings, type WarnedCase } from '@/modules/hdt/care-warnings';

const at = (hours: number) => new Date(Date.UTC(2026, 10, 1, hours - 5));
const end = at(720);
const entry = (kind: string, hours: number, actorId = 'Камила') => ({ kind, on: at(hours), actorId });
const item = (orgId: string, events: WarnedCase['events'] = [], hour = 3): WarnedCase => ({
  orgId, alertedOn: at(hour), contactDueOn: at(24), events,
});
const payment = (payerRef: string, paidClose = '1', renewal: string | null = 'renewed') => ({
  payerRef, paidOpen: '1', paidClose, renewal, dueOn: renewal ? '2026-11-03' : null,
});

test('RET1. Два филиала, разные сотрудники и проверка. Оплату и продление учитываем один раз', () => {
  const payments = new Map([['a', payment('A')], ['b', payment('A')], ['c', payment('C', '0', 'not_renewed')]]);
  const result = measureWarnings([
    item('b', [entry('contact', 26, 'Санжар')]),
    item('a', [entry('contact', 24), entry('done', 29), entry('confirm', 197, 'Санжар')]),
    item('c', [entry('attempt', 8), entry('contact', 42)]),
  ], payments, end);
  expect(result.total).toEqual({ base: 2, retained: 1, lost: 1 });
  expect(result.onTime).toEqual({ base: 1, retained: 1, lost: 0 });
  expect(result.late).toEqual({ base: 1, retained: 0, lost: 1 });
  expect(result.withContact).toEqual(result.total);
  expect(result.renewals).toMatchObject({ due: 2, renewed: 1, notRenewed: 1, pending: 0 });
  expect(result.beforeDue).toEqual(result.renewals);
  expect(result.people.get('Камила')).toMatchObject({ contacts: 2, lateContacts: 1, attempts: 1 });
  expect(result.people.get('Санжар')).toMatchObject({ contacts: 1, checked: 1, confirmed: 1, lateContacts: 1 });
});

test('До предупреждения, в другом деле и на границе месяца разговор не засчитывается. Непривязанные и новые отдельно', () => {
  const rows = [
    item('a', [entry('contact', 2)]), item('b', [entry('attempt', 5), entry('contact', 720)]),
    item('c', [entry('contact', 4)]), item('d'), item('d'), item('e', [entry('contact', 9)], 10),
  ];
  const result = measureWarnings(rows, new Map([
    ['a', payment('A')], ['b', payment('B', '0', 'pending')],
    ['c', { ...payment('C'), paidOpen: '0' }], ['e', payment('A')],
  ]), end);
  expect(result.total).toEqual({ base: 2, lost: 1, retained: 1 });
  expect(result.withoutContact).toEqual(result.total);
  expect(result.withContact.base).toBe(0);
  expect(result.missing).toBe(1);
  expect(result.notInBase).toBe(1);
  expect(result.people.get('Камила')).toMatchObject({ contacts: 0, attempts: 1 });
  expect(result.renewals.pending).toBe(1);
  expect(result.beforeDue.due).toBe(0);
});

test('Продление в день разговора, оплата при отказе и ожидание решения различаются', () => {
  const result = measureWarnings([
    item('a', [entry('contact', 48)]), item('b', [entry('contact', 47)]),
    item('c', [entry('contact', 49)], 48), item('d', [entry('contact', 5)]),
  ], new Map([
    ['a', payment('A', '1', 'not_renewed')], ['b', payment('B', '0', 'pending')],
    ['c', payment('C')], ['d', payment('D', '1', null)],
  ]), end);
  expect(result.total).toEqual({ base: 4, retained: 3, lost: 1 });
  expect(result.renewals).toEqual({ due: 3, renewed: 1, notRenewed: 1, pending: 1 });
  expect(result.beforeDue).toEqual({ due: 1, renewed: 0, notRenewed: 0, pending: 1 });
});

test('Учитываем проверки после предупреждения, включая передачу дела. За пределами месяца действий нет', () => {
  const result = measureWarnings([
    item('a', [entry('contact', 1), entry('done', 2), entry('attempt', 200, 'Санжар'), entry('confirm', 720)], 4),
  ], new Map([['a', payment('A')]]), end);
  expect(result.people.has('Камила')).toBe(false);
  expect(result.people.get('Санжар')).toMatchObject({ checked: 1, lateReviews: 1, confirmed: 0 });
  expect(result.withoutContact.base).toBe(1);
});

test('RET1. По сроку продления объединяем филиалы. В день продления разговор уже не считается ранним', () => {
  const result = measureWarnings([
    item('a', [entry('contact', 10)]), item('b'), item('c', [entry('contact', 48)]), item('d'),
  ],new Map([['a', payment('A')],['b', payment('A')],['c', payment('C','0','not_renewed')],['d', payment('D','1','pending')]]), end);
  expect(result.byDue).toEqual([{ from: 1, to: 7, early: { due: 1, renewed: 1, notRenewed: 0, pending: 0 },
    other: { due: 2, renewed: 0, notRenewed: 1, pending: 1 } }]);
});
