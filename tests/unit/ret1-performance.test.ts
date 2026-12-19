import { expect, test } from 'vitest';
import { measureCare, type CareActivity } from '@/modules/hdt/care-performance';

const at = (h: number) => new Date(Date.UTC(2026, 10, 1, h));
const make = (orgId: string, actorId: string): CareActivity => ({
  id: orgId,
  detectedOn: at(0),
  closedOn: null,
  orgId,
  contactDueOn: at(24),
  outcomeCode: null,
  reasonCode: 'service',
  events: [
    { kind: 'contact', actorId, on: at(24) },
    { kind: 'done', actorId, on: at(30) },
  ],
});
const billing = {
  payerRef: 'same',
  paidOpen: '1',
  paidClose: '0',
  dueOn: '2026-11-12',
  renewal: 'not_renewed',
  reasonCode: 'price',
};

test('Два филиала и два специалиста. Один уход, различия причин, действия остаются у авторов', () => {
  const a = make('a', 'first'),
    b = make('b', 'second');
  a.events.push({ kind: 'confirm', actorId: 'second', on: at(198) });
  b.events.push({ kind: 'attempt', actorId: 'first', on: at(222) });
  b.events.push({ kind: 'confirm', actorId: 'second', on: at(223) });
  const data = measureCare(
    [a, b],
    new Map([
      ['a', billing],
      ['b', billing],
    ]),
    at(720),
    at(721),
  );
  expect(data.team).toMatchObject({
    eligible: 2,
    onTime: 2,
    due: 2,
    checked: 2,
    reviewDay: 1,
    confirmed: 2,
    attempts: 1,
  });
  expect(data.people.get('second')).toMatchObject({ contacts: 1, confirmed: 2 });
  expect(data.people.get('first')).toMatchObject({ contacts: 1, attempts: 1, confirmed: 0 });
  expect(data.portfolio).toMatchObject({ base: 1, lost: 1, conflicts: 1, due: 1, renewed: 0 });
  expect(data.byReason.get('price')).toEqual({ linked: 1, reached: 1, lateContacts: 0, lateReviews: 1 });
  expect(data.people.get('first')).toMatchObject({ lateReviews: 1 });
  expect(data.people.get('second')).toMatchObject({ lateReviews: 0 });
  expect(data.delays).toMatchObject([{ stage: 'review', actorId: 'first', days: 1 }]);
});
test('Нет ответа, нет полных суток, повторный сбой до срока и поздний контакт', () => {
  const a = make('a', 'first'),
    b = make('b', 'second');
  a.events = [{ kind: 'attempt', actorId: 'first', on: at(3) }];
  b.events[0]!.on = at(25);
  b.events.push({ kind: 'signal', actorId: null, on: at(48) });
  expect(measureCare([a, b], new Map(), at(720), at(10)).team).toMatchObject({
    eligible: 0,
    early: 2,
    attempts: 1,
    contacts: 0,
  });
  expect(measureCare([a, b], new Map(), at(720), at(720)).team).toMatchObject({
    eligible: 2,
    onTime: 0,
    contacts: 1,
    due: 0,
    confirmed: 0,
  });
});
test('Продление до разговора не попадает в группу последующих продлений', () => {
  const a = make('a', 'first');
  expect(measureCare([a], new Map([['a', { ...billing, dueOn: '2026-11-01' }]]), at(720), at(204)).portfolio.due).toBe(
    0,
  );
});

test('Оплата после контакта. Филиалы, новые клиенты, звонки после месяца и недозвоны не завышают результат', () => {
  const cases = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => make(id, id));
  cases[2]!.events = [{ kind: 'contact', actorId: 'c', on: at(720) }];
  cases[3]!.events = [{ kind: 'attempt', actorId: 'd', on: at(26) }];
  cases[4]!.outcomeCode = 'false_alarm';
  cases[6]!.events[0]!.on = at(26);
  cases[6]!.events.push({ kind: 'confirm', actorId: 'a', on: at(222) });
  const paid = { ...billing, paidClose: '1', reasonCode: null };
  const results = new Map<string, typeof paid | typeof billing>([
    ['a', paid],
    ['b', paid],
    ['c', { ...paid, payerRef: 'later' }],
    ['d', { ...paid, payerRef: 'unanswered' }],
    ['e', { ...paid, payerRef: 'false' }],
    ['f', { ...paid, payerRef: 'new', paidOpen: '0' }],
    ['g', { ...billing, payerRef: 'gone' }],
  ]);
  const data = measureCare(cases, results, at(720), at(721));
  expect(data.portfolio).toMatchObject({ base: 2, retained: 1, lost: 1, missing: 1 });
  expect(data.byReason.get('price')).toEqual({ linked: 1, reached: 1, lateContacts: 1, lateReviews: 1 });
  expect(data.people.get('g')).toMatchObject({ lateContacts: 1, lateReviews: 0 });
  expect(data.people.get('a')).toMatchObject({ lateContacts: 0, lateReviews: 1 });
  expect(data.people.get('d')).toMatchObject({ lateContacts: 0, attempts: 1 });
  expect(data.delays).toContainEqual(expect.objectContaining({ stage: 'contact', caseId: 'g', minutes: 120 }));
});

test('Просрочка без исполнителя, отменённая проверка и проверка сегодня не попадают в личные опоздания', () => {
  const a = make('a', 'first'),
    b = make('b', 'second'),
    c = make('c', 'third');
  a.events = [];
  b.events.push({ kind: 'signal', actorId: null, on: at(40) });
  const snapshot = (h: number) => measureCare([a, b, c], new Map(), at(720), at(h));
  expect(snapshot(24).delays).toHaveLength(0);
  const today = snapshot(198);
  expect(today.team).toMatchObject({ lateContacts: 0, missedContacts: 1, lateReviews: 0, missedReviews: 0 });
  expect(today.delays).toMatchObject([{ stage: 'contact', actual: null, actorId: null }]);
  const overdue = snapshot(224);
  expect(overdue.team.missedReviews).toBe(1);
  expect(overdue.people.get('third')?.lateReviews).toBe(0);
  expect(overdue.delays).toHaveLength(2);
});
