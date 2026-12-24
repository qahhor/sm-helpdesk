import { expect, test } from 'vitest';
import { callFilter, memberHistory, memberNav } from '@/app/[locale]/(agent)/agent/organizations/[orgId]/members/[userId]/member-desk';

test('История берёт участника из проверенной карточки, фильтры и страницу из адреса', () => {
  expect(memberHistory('alice', { person: 'bob', memberQuery: 'tom', checking: '123', kind: ['ticket', 'call'], from: '2026-01-01', before: 'cursor' }))
    .toEqual({ person: 'alice', kind: 'ticket', from: '2026-01-01', before: 'cursor' });
  expect(memberHistory('alice', {})).toEqual({ person: 'alice' });
});

test('На вкладках сохраняется возврат к списку людей, посторонний путь не принимается', () => {
  const nav = memberNav('o', 'p', { list: 'q=acme', mq: 'Ali', after: 'page2', tab: 'history', person: 'bob' });
  expect(nav.people).toBe('/agent/organizations/o?tab=people&mq=Ali&after=page2&list=q%3Dacme');
  expect(nav.href('calls')).toBe('/agent/organizations/o/members/p?tab=calls&mq=Ali&after=page2&list=q%3Dacme');
  expect(memberNav('o', 'p', { list: 'https://example.org', before: 'x' }).href('tickets')).toBe('/agent/organizations/o/members/p');
});

test('Пропущенные, направление и связь с обращением проверяются независимо', () => {
  const call = { status: 'missed', direction: 'in', ticketNumber: null };
  expect(callFilter(call, 'missed')).toBe(true);
  expect(callFilter(call, 'out')).toBe(false);
  expect(callFilter(call, 'linked')).toBe(false);
  expect(callFilter({ ...call, ticketNumber: 100 }, 'linked')).toBe(true);
  expect(callFilter(call, 'all')).toBe(true);
});
