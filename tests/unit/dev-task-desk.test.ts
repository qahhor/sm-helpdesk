import { expect, test } from 'vitest';
import { deskHref, readDesk, sourceRef } from '@/app/[locale]/(agent)/agent/dev-tasks/desk';

test('возврат на тот же отбор без внешнего адреса, исходных данных задачи и мусора', () => {
  const id = '01960165-8320-759d-8b2d-8099e127d983';
  const queue = readDesk({ state: 'in_progress', q: ['  dev & ops ', 'no'], scope: 'problems', tracker: 'manual', cursor: id, next: '//example.org', url: 'secret', title: 'private' });
  expect(deskHref(queue)).toBe('/agent/dev-tasks?state=in_progress&q=dev+%26+ops&scope=problems&tracker=manual&cursor=' + id);
  expect(deskHref(readDesk({ state: 'another', scope: 'other', tracker: 'invalid', cursor: 'abc' }))).toBe('/agent/dev-tasks');
  expect(deskHref(queue, { task: id })).toContain('&task=' + id);
});
test('у источника должен быть однозначный номер обращения или проблемы', () => {
  expect(sourceRef('sup-1005')).toEqual({ kind: 'ticket', number: 1005 });
  expect(sourceRef('KP-17')).toEqual({ kind: 'problem', number: 17 });
  for (const raw of ['10', 'SUP-0', 'KP-0', 'SUP--12', 'KP-10?a=1']) expect(sourceRef(raw)).toBeNull();
});
