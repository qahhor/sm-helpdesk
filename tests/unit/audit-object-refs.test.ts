import { expect, test } from 'vitest';
import { auditObjectRefs, type NumberKind, refKey } from '@/app/[locale]/(agent)/agent/settings/audit/refs';

// UX7-а, А4 (решение 3 плана docs/archive/plans/UX7.md): строка журнала показывает "Обращение SUP-1234" вместо идентификатора.
// Номера подбираются одним запросом на вид объекта для всей страницы; вид без номера остаётся с идентификатором.

const T1 = '019a0000-0000-7000-8000-000000000001';
const T2 = '019a0000-0000-7000-8000-000000000002';
const A1 = '019a0000-0000-7000-8000-0000000000a1';
const I1 = '019a0000-0000-7000-8000-0000000000b1';
const P1 = '019a0000-0000-7000-8000-0000000000c1';
const S1 = '019a0000-0000-7000-8000-0000000000d1';

function fakeLookups(numbers: Record<string, number>) {
  const calls: { kind: NumberKind; ids: string[] }[] = [];
  const lookup = (kind: NumberKind) => async (ids: string[]) => {
    calls.push({ kind, ids: [...ids].sort() });
    return new Map(ids.filter((id) => id in numbers).map((id) => [id, numbers[id] as number]));
  };
  return { calls, lookups: { ticket: lookup('ticket'), article: lookup('article'), idea: lookup('idea'), problem: lookup('problem') } };
}

test('номера подбираются одним запросом на вид и форматируются по виду объекта', async () => {
  const { calls, lookups } = fakeLookups({ [T1]: 1234, [T2]: 7, [A1]: 55, [I1]: 12, [P1]: 3 });
  const rows = [
    { objectType: 'ticket', objectId: T1 },
    { objectType: 'ticket', objectId: T1 },
    { objectType: 'ticket', objectId: T2 },
    { objectType: 'solution', objectId: A1 },
    { objectType: 'article', objectId: A1 },
    { objectType: 'idea', objectId: I1 },
    { objectType: 'problem', objectId: P1 },
    { objectType: 'server', objectId: S1 },
    { objectType: 'ticket', objectId: null },
  ];
  const refs = await auditObjectRefs(rows, lookups);
  expect(refs.get(refKey('ticket', T1))).toBe('SUP-1234');
  expect(refs.get(refKey('ticket', T2))).toBe('SUP-7');
  expect(refs.get(refKey('solution', A1))).toBe('55');
  expect(refs.get(refKey('article', A1))).toBe('55');
  expect(refs.get(refKey('idea', I1))).toBe('I-12');
  expect(refs.get(refKey('problem', P1))).toBe('KP-3');
  // Вид без номера не запрашивается и не получает номера.
  expect(refs.has(refKey('server', S1))).toBe(false);
  expect(calls.sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
    { kind: 'article', ids: [A1] },
    { kind: 'idea', ids: [I1] },
    { kind: 'problem', ids: [P1] },
    { kind: 'ticket', ids: [T1, T2] },
  ]);
});

test('не идентификатор и объект, которого не видно, остаются без номера; пустая страница без запросов', async () => {
  const { calls, lookups } = fakeLookups({});
  const refs = await auditObjectRefs(
    [
      { objectType: 'ticket', objectId: 'missing:SUP-1' },
      { objectType: 'ticket', objectId: T1 },
    ],
    lookups,
  );
  expect(refs.size).toBe(0);
  expect(calls).toEqual([{ kind: 'ticket', ids: [T1] }]);
  const empty = fakeLookups({});
  expect((await auditObjectRefs([], empty.lookups)).size).toBe(0);
  expect(empty.calls).toEqual([]);
});
