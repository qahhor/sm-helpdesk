import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Веха U2, шаг U2-5з (docs/plans/U2.md): список обращений клиента по холсту "2 · Кабинет и обращения", метки О1-О3.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  usePathname: () => '/tickets',
}));

const { TicketList } = await import('@/app/[locale]/(portal)/tickets/TicketList');

const item = {
  number: 1042,
  title: 'Не проводится накладная',
  status: 'waiting_customer',
  statusLabel: 'Ждём вашего ответа',
  when: 'сегодня 11:05',
  privateLabel: null,
  typeLabel: 'Ошибка',
  turn: { label: 'Ваш ход', mine: true },
};

test('О3: от 1024 px строки таблицей с заголовком "№, Тема, Статус, Чей ход, Обновлено"', () => {
  const out = renderToStaticMarkup(
    <TicketList items={[item]} columns={{ number: '№', title: 'Тема', status: 'Статус', turn: 'Чей ход', when: 'Обновлено' }} />,
  );
  const head = out.match(/<div aria-hidden="true" data-ticket-head=""[^>]*>.*?<\/div>/)?.[0] ?? '';
  expect(head).toMatch(/class="[^"]*\bhidden\b[^"]*\blaptop:grid\b/);
  for (const name of ['№', 'Тема', 'Статус', 'Чей ход', 'Обновлено']) expect(head).toContain(`>${name}<`);
  const row = out.match(/<a[^>]*href="[^"]*1042"[^>]*>/)?.[0] ?? '';
  expect(row).toContain('laptop:grid');
  expect(row).toContain('laptop:grid-cols-ticket-row');
  // Тип под темой, "Ваш ход" полужирным цветом ссылки (цвет бренда текстом не проверяется на контраст).
  expect(out).toContain('Ошибка');
  expect(out).toMatch(/<span data-turn="client" class="[^"]*\bfont-bold\b[^"]*\btext-link\b[^"]*">Ваш ход<\/span>/);
});

test('без колонок (главная): прежние строки без заголовка таблицы', () => {
  const out = renderToStaticMarkup(<TicketList items={[item]} />);
  expect(out).not.toContain('data-ticket-head');
  expect(out).not.toContain('laptop:grid-cols-ticket-row');
});

test('О1: "Мои" и "Организации" переключателем над фильтрами, без списка "Чьи обращения" в форме', () => {
  const page = readFileSync('src/app/[locale]/(portal)/tickets/(list)/page.tsx', 'utf8');
  expect(page).toContain('<Segmented');
  expect(page).not.toContain('id="filter-scope"');
  expect(page).toContain('<input type="hidden" name="scope"');
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toContain('--grid-template-columns-ticket-row:');
});
