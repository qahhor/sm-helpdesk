import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseTicketNotice, sameTicketPage, withTicketNotice } from '@/app/[locale]/(agent)/agent/tickets/[number]/notice-cookie';

// Итог действия на той же странице обращения приходит в cookie этой страницы, а не переходом по адресу (план UX8,
// решение П4): переход пересоздавал границу загрузки и терял фокус, превью и сообщения (решения 0319, 0320).

const dir = 'src/app/[locale]/(agent)/agent/tickets/[number]';
const read = (name: string) => readFileSync(join(process.cwd(), dir, name), 'utf8');

test('та же страница обращения: язык и номер, номер с SUP- и без, другая страница - нет', () => {
  expect(sameTicketPage('/ru/agent/tickets/SUP-12', '/ru/agent/tickets/SUP-12')).toBe(true);
  expect(sameTicketPage('/ru/agent/tickets/SUP-12', '/ru/agent/tickets/12')).toBe(true);
  expect(sameTicketPage('/ru/agent/tickets/sup-012', '/ru/agent/tickets/SUP-12')).toBe(true);
  expect(sameTicketPage('/ru/agent/tickets/SUP-13', '/ru/agent/tickets/SUP-12')).toBe(false);
  expect(sameTicketPage('/en/agent/tickets/SUP-12', '/ru/agent/tickets/SUP-12')).toBe(false);
  expect(sameTicketPage('/ru/agent/solutions/12', '/ru/agent/tickets/SUP-12')).toBe(false);
  expect(sameTicketPage('/ru/agent/tickets/SUP-12', '/ru/agent/queues')).toBe(false);
});

test('разбор cookie: известные поля, отметка показа обязательна, чужие значения отбрасываются', () => {
  expect(parseTicketNotice('done=status&id=abc123')).toEqual({ done: 'status', id: 'abc123' });
  expect(parseTicketNotice('error=changed&ch=2.1.0&id=x1')).toEqual({ error: 'changed', ch: '2.1.0', id: 'x1' });
  expect(parseTicketNotice('done=status')).toBeNull();
  expect(parseTicketNotice(undefined)).toBeNull();
  expect(parseTicketNotice('done=<script>&id=a1')).toEqual({ id: 'a1' });
  expect(parseTicketNotice('done=ok&id=BAD ID')).toBeNull();
});

test('итог из cookie заменяет итог адреса, остальные параметры адреса остаются', () => {
  const search = { done: 'created', queue: 'mine', sort: 'sla' };
  expect(withTicketNotice(search, { error: 'changed', ch: '1.0.0', id: 'a' })).toEqual({ queue: 'mine', sort: 'sla', error: 'changed', ch: '1.0.0' });
  expect(withTicketNotice(search, null)).toBe(search);
});

test('страница читает итог из cookie, сообщения пересоздаются по отметке показа, показанный итог снимается', () => {
  const page = read('page.tsx');
  expect(page).toMatch(/parseTicketNotice\(\(await cookies\(\)\)\.get\(TICKET_NOTICE_COOKIE\)/);
  expect(page).toMatch(/withTicketNotice\(await searchParams, notice\)/);
  // Итоги над перепиской вынесены в TicketNotices.tsx (план HDT1, К10); страница передаёт им notice.
  expect(page).toMatch(/<TicketNotices [^>]*notice=\{notice\}/);
  expect(read('TicketNotices.tsx')).toMatch(/<FocusNotice key=\{notice\?\.id\}>/);
  expect(page).toMatch(/<NoticeCookieClear id=\{notice\.id\} \/>/);
});

test('действие на той же странице не перенаправляет: cookie страницы и refresh; другая страница - redirect', () => {
  const helper = read('action-location.ts');
  expect(helper).toMatch(/if \(!sameTicketPage\(path, sourcePath\)\) redirect\(href\)/);
  expect(helper).toMatch(/cookies\(\)\)\.set\(TICKET_NOTICE_COOKIE/);
  expect(helper).toMatch(/path: sourcePath/);
  expect(helper).toMatch(/refresh\(\)/);
});
