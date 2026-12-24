import { expect, test } from 'vitest';
import { queueHref, readTicketFilters, ticketParams, tooShort } from '@/app/[locale]/(agent)/agent/organizations/[orgId]/ticket-filter';

const options = { status: { new: 'Новое' }, source: { phone: 'Телефон' } };
const filters = { q: 'Сверка оплаты', status: 'new', source: 'phone' };

test('возврат к истории сохраняет запрос, отбор и параметры родительского списка', () => {
  const original = 'tab=tickets&list=q%3DAcme&mq=Иван&after=123';
  const params = ticketParams(new URLSearchParams(original), filters);
  expect(readTicketFilters(params, options)).toEqual(filters);
  expect(queueHref('org-id', filters)).toBe('/agent/queues?queue=all&org=org-id&' +
    new URLSearchParams({ q: filters.q, status: 'new', channel: 'phone' }));
  const clear = { q: '', status: '', source: '' };
  expect(ticketParams(params, clear).toString()).toBe(new URLSearchParams(original).toString());
  expect(queueHref('org-id', clear)).toBe('/agent/queues?queue=all&org=org-id');
});

test('ссылки исключают почту и телефон, полный номер обращения остаётся', () => {
  for (const q of ['person@example.com', '+998 90 333 24 24']) {
    const query = { ...filters, q };
    expect(readTicketFilters(ticketParams(new URLSearchParams(), query), options)).toEqual({ ...filters, q: '' });
    expect(queueHref('org-id', query)).toBeUndefined();
  }
  expect(queueHref('org-id', { ...filters, q: 'SUP-123456' })).toContain('q=SUP-123456');
});

test('короткий номер ищется сразу, тема от трёх знаков, неизвестный статус отбрасывается', () => {
  for (const q of ['', '  ', '0', '1', '22', '007', 'SUP-17', 'АБВ']) expect(tooShort(q)).toBe(false);
  for (const q of [' Я ', 'ЯБ', '🪴Я']) expect(tooShort(q)).toBe(true);
  const params = ticketParams(new URLSearchParams(), { ...filters, status: 'constructor' });
  expect(readTicketFilters(params, options)).toEqual({ ...filters, status: '' });
});
