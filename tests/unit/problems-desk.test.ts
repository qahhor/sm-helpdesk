import { expect, test } from 'vitest';
import { problemHref, readQueue, returnQueue } from '@/app/[locale]/(agent)/agent/problems/queue';

test('возврат из карточки сохраняет очередь и не принимает адрес перехода', () => {
  const queue = readQueue({ q: '  проверка & тест  ', status: 'draft', sort: 'impact', after: '14', visibility: 'hidden', kind: 'outage', create: '1' });
  const href = problemHref(queue, 25, 'tickets');
  const params = new URL(href, 'https://example.test').searchParams;
  expect(params.get('tab')).toBe('tickets');
  expect(returnQueue(params.get('back')!)).toEqual(queue);
  expect(problemHref(returnQueue('//host?redirect=//evil&status=bad&module=broken&after=-1'))).toBe('/agent/problems');
  expect(problemHref(readQueue({ q: ['  SUP-10 ', 'x'], sort: 'invalid', visibility: 'other', kind: 'unknown' }))).toBe('/agent/problems?q=SUP-10');
});
