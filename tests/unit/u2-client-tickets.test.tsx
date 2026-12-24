import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Веха U2, шаг U2-5з (docs/archive/plans/U2.md): список обращений клиента по холсту "2 · Кабинет и обращения", метки О1-О3.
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

test('без колонок (главная): видны действие клиента и время, вся строка ведёт в обращение', () => {
  const out = renderToStaticMarkup(<TicketList items={[{ ...item, turn: { ...item.turn, action: 'Ответить' } }]} />);
  expect(out).toContain('Ответить');
  expect(out).toContain('сегодня 11:05');
  expect(out.match(/<a /g)).toHaveLength(1);
  expect(out).not.toContain('data-ticket-head');
  expect(out).not.toContain('laptop:grid-cols-ticket-row');
});

test('в списке личное обращение отмечено отдельно, ход клиента пояснён действием', () => {
  const row = { ...item, privateLabel: 'Личное', turn: { ...item.turn, action: 'Ответить' } };
  const out = renderToStaticMarkup(
    <TicketList items={[row]} columns={{ number: '№', title: 'Тема', status: 'Статус', turn: 'Чей ход', when: 'Обновлено' }} />,
  );
  expect(out).toContain('Ответить');
  expect(out).toContain('Личное');
  expect(out).toContain('data-status="waiting_customer"');
  expect(out.match(/<a /g)).toHaveLength(1);
});

test('О1: "Мои" и "Организации" переключателем над фильтрами, без списка "Чьи обращения" в форме', () => {
  const page = readFileSync('src/app/[locale]/(portal)/tickets/(list)/page.tsx', 'utf8');
  expect(page).toContain('<Segmented');
  expect(page).not.toContain('id="filter-scope"');
  expect(page).toContain('<input type="hidden" name="scope"');
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toContain('--grid-template-columns-ticket-row:');
});

// Решение 0470: у страницы обращения нет скелетона загрузки, поэтому строка списка сама отвечает на нажатие: полоса
// внизу строки, которая есть всегда (без сдвига вёрстки) и видна только пока обращение открывается.
test('строка обращения отвечает на нажатие полосой ожидания без сдвига вёрстки', async () => {
  const { LinkPendingView } = await import('@/ui/components/LinkPending');
  const out = renderToStaticMarkup(<TicketList items={[item]} />);
  const row = out.match(/<a[^>]*href="[^"]*1042"[^>]*>/)?.[0] ?? '';
  expect(row).toMatch(/class="[^"]*\brelative\b/);
  const hint = out.match(/<span aria-hidden="true" data-link-pending="(?:idle|pending)"[^>]*>/)?.[0] ?? '';
  expect(hint).toContain('data-link-pending="idle"');
  expect(hint).toMatch(/\babsolute\b/);
  expect(hint).toMatch(/\bopacity-0\b/);
  const pending = renderToStaticMarkup(<LinkPendingView pending />);
  expect(pending).toContain('data-link-pending="pending"');
  expect(pending).toMatch(/\bopacity-100\b/);
  expect(pending).not.toMatch(/\bopacity-0\b/);
});
