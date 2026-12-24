import { expect, test } from 'vitest';
import { addressList, mailTab, splitEmails } from '@/app/[locale]/(agent)/agent/settings/mail/editor';

const one = 'help@example.test';
const two = 'care@example.test';
const three = 'team@example.test';

test('первый адрес и единственная замена видны клиентам', () => {
  expect(addressList([], [], ' Help@example.test ', '')).toEqual([{ address: one, shown: true }]);
  expect(addressList([one, two], [one], '', one)).toEqual([{ address: two, shown: true }]);
  expect(addressList([one], [one], two, one)).toEqual([{ address: two, shown: true }]);
});

test('при удалении показываемого адреса нужен выбор, если осталось несколько', () => {
  expect(addressList([one, two], [one], three, one)).toBe('choose');
  expect(addressList([one, two], [one], three, two)).toEqual([{ address: two, shown: true }, { address: three, shown: false }]);
  expect(addressList([one], [one], '', one)).toBe('empty');
  expect(addressList([one], [], one.toUpperCase(), one)).toBe('duplicate');
  expect(addressList(Array.from({ length: 20 }, (_, i) => i + one), [], three, '0' + one)).toBe('limit');
});

test('список дежурных и выбор раздела', () => {
  expect(splitEmails(' ' + one + ',\n' + two + '; ' + three.toUpperCase())).toEqual([one, two, three]);
  expect(mailTab('oncall')).toBe('oncall');
  expect(mailTab('limits')).toBe('limits');
  expect(mailTab('//invalid')).toBe('support');
});
