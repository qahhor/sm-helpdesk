import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Веха U2, шаг U2-5е (docs/archive/plans/U2.md): меню кабинета клиента в тёмной шапке по холсту "2 · Кабинет и обращения".
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  usePathname: () => '/tickets/12',
}));

const { TopNav } = await import('@/ui/shell/client/TopNav');
const { BottomNav } = await import('@/ui/shell/client/BottomNav');
const { GROUP_TAB } = await import('@/ui/menu-trigger');

const items = [
  { key: 'home' as const, href: '/', label: 'Главная' },
  { key: 'tickets' as const, href: '/tickets', label: 'Обращения' },
  { key: 'help' as const, href: '/help', label: 'Справка' },
  { key: 'ideas' as const, href: '/ideas', label: 'Идеи' },
];

test('в шапке: меню видно от 1024, пункты как группы рабочего места, текущий раздел отмечен', () => {
  const out = renderToStaticMarkup(<TopNav items={items} label="Основное меню" placement="header" />);
  const nav = out.match(/<nav[^>]*>/)?.[0] ?? '';
  expect(nav).toContain('data-nav="header"');
  expect(nav).toMatch(/class="[^"]*\bhidden\b[^"]*\blaptop:flex\b/);
  // При крупном шрифте меню прокручивается внутри шапки, а не сдвигает страницу (UX-C-12).
  expect(nav).toMatch(/class="[^"]*\bmin-w-0\b[^"]*\boverflow-x-auto\b/);
  const current = out.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0] ?? '';
  expect(current).toContain('href="/tickets"');
  for (const cls of GROUP_TAB.split(' ')) expect(current).toContain(cls);
  expect(current).toContain('shrink-0');
  // В тёмной шапке подписи без значков, как на холсте.
  expect(out).not.toContain('<svg');
});

test('строкой под шапкой: только от 600 до 1023', () => {
  const out = renderToStaticMarkup(<TopNav items={items} label="Основное меню" />);
  const nav = out.match(/<nav[^>]*>/)?.[0] ?? '';
  expect(nav).toContain('data-nav="top"');
  expect(nav).toMatch(/\btablet:block\b/);
  expect(nav).toMatch(/\blaptop:hidden\b/);
});

test('нижняя панель телефона: полоса 3 px у верхнего края текущего пункта, пункт не ниже 60 px', () => {
  const out = renderToStaticMarkup(<BottomNav items={items} label="Основное меню" />);
  const current = out.match(/<a[^>]*aria-current="page"[^>]*>.*?<\/a>/)?.[0] ?? '';
  expect(current).toContain('min-h-nav-tab');
  expect(current).toMatch(/<span aria-hidden="true" class="[^"]*\bh-0\.75\b[^"]*\brounded-b-chip\b/);
});

test('имя под аватаром в шапке кабинета видно с 1280 px: с 1024 шапку делит меню разделов', () => {
  const layout = readFileSync('src/app/[locale]/(portal)/layout.tsx', 'utf8');
  expect(layout).toContain('nameFrom="desktop"');
  expect(readFileSync('src/ui/shell/UserMenu.tsx', 'utf8')).toContain("nameFrom === 'desktop' ? 'max-desktop:sr-only' : 'max-tablet:sr-only'");
});
