import { expect, test } from 'vitest';
import { openingMessageMatches } from '@/app/[locale]/(portal)/tickets/[number]/history';

const at = new Date('2026-12-20T10:00:00Z');
const first = { authorType: 'client', isMine: true, createdOn: at, body: 'Вопрос', isAuto: false, isProblemUpdate: false };
const ticket = { isMine: true, description: 'Вопрос', createdOn: at, hasEarlier: false, attachments: [], messages: [first] };

test('вместо копии описания остаётся реальное первое сообщение, только при точном совпадении', () => {
  expect(openingMessageMatches(ticket)).toBe(true);
  expect(openingMessageMatches({ ...ticket, messages: [] })).toBe(false);
  expect(openingMessageMatches({ ...ticket, attachments: [{}] })).toBe(false);
  expect(openingMessageMatches({ ...ticket, hasEarlier: true })).toBe(false);
  expect(openingMessageMatches({ ...ticket, isMine: false })).toBe(false);
  for (const change of [{ createdOn: new Date(at.getTime() + 1) }, { body: 'Вопрос 2' }, { authorType: 'agent' }, { isMine: false }, { isAuto: true }, { isProblemUpdate: true }]) {
    expect(openingMessageMatches({ ...ticket, messages: [{ ...first, ...change }, first] })).toBe(false);
  }
});
