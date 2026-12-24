import { expect, test } from 'vitest';
import { candidateHref, readQueue } from '@/app/[locale]/(agent)/agent/candidates/queue';

test('returns to a fixed local queue, keeps the selection and strips unrelated fields', () => {
  const q = readQueue({ status: 'all', q: '   SUP-1008  ', focus: 'many', lang: 'uz', sort: 'recent', done: 'merged', next: '//host' });
  expect(candidateHref(q)).toBe('/agent/candidates?status=all&q=SUP-1008&lang=uz&focus=many&sort=recent');
  expect(candidateHref(readQueue({ status: 'draft', lang: 'es', focus: 'other', module: 'x', after: 'x', sort: 'old' }))).toBe('/agent/candidates');
});

test('a cursor belongs to its sort order and must contain a real date and a UUID', () => {
  const cursor = '3,2,2026-12-21T05:00:00.000Z,17af556c-d685-440f-b365-b812e768746f';
  expect(readQueue({ after: cursor }).after).toBe(cursor);
  expect(readQueue({ after: cursor.replace('12-21', '02-31') }).after).toBeUndefined();
  expect(readQueue({ after: cursor, sort: 'recent' }).after).toBeUndefined();
  expect(readQueue({ after: cursor.replace('17af556c', '--------') }).after).toBeUndefined();
});
