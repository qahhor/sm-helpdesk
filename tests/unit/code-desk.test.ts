import { expect, test } from 'vitest';
import { deskHref, parseDesk, restoreDesk } from '@/app/[locale]/(agent)/agent/code-knowledge/desk';

test('отбор и обращение сохраняются при возврате, служебные параметры отбрасываются', () => {
  const desk = parseDesk({ q: ['  ОСТАТОК #1 ', 'other'], status: 'approved', module: 'stock', kind: 'data', change: 'new', page: '2', ticket: 'sup-1002', done: 'edited' });
  expect(desk.q).toBe('ОСТАТОК #1');
  expect(desk.ticket).toBe(1002);
  const url = deskHref(desk);
  expect(url).not.toContain('done');
  expect(restoreDesk(url.split('?')[1]!)).toBe(url);
  expect(deskHref(desk, { page: 0 })).not.toContain('page=');
});

test('произвольный адрес возврата и неизвестные фильтры не принимаются', () => {
  expect(restoreDesk('//host/path?status=approved&module=../&page=-1&ticket=1002')).toBe('/agent/code-knowledge');
  expect(deskHref(parseDesk({ status: 'gone', kind: 'all', change: '???', ticket: 'SUP-0', module: '/x' }))).toBe('/agent/code-knowledge');
  expect(parseDesk({q: 'x'.repeat(400),page: '9000'}).q).toHaveLength(200);
});
