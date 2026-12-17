import { readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BookOpen } from 'lucide-react';
import { expect, test, vi } from 'vitest';

// Веха U2, шаг U2-5ж (docs/archive/plans/U2.md): главная кабинета клиента по холсту "2 · Кабинет и обращения", метки К1-К5.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  usePathname: () => '/',
}));

const { HomeTiles, IdeaOfMonthCard } = await import('@/app/[locale]/(portal)/(home)/home-blocks');

test('К3: блоки помощи карточками со значком в плитке, без рамки и стрелки', () => {
  const out = renderToStaticMarkup(
    <HomeTiles title="Помощь и новости" items={[{ href: '/help', title: 'Справка', text: 'Ответы', icon: BookOpen }]} />,
  );
  const link = out.match(/<a[^>]*href="\/help"[^>]*>/)?.[0] ?? '';
  expect(link).toContain('shadow-hairline');
  expect(link).toContain('hover:shadow-primary-ring');
  expect(link).not.toMatch(/\bborder\b/);
  expect(out).toMatch(/data-tile-icon="" aria-hidden="true" class="[^"]*\bsize-section-icon\b[^"]*\bbg-selected\b[^"]*\btext-primary\b/);
  expect(out).not.toContain('lucide-chevron-right');
  expect(out).toContain('data-testid="home-blocks"');
});

test('К5: "Идея месяца" карточкой с подписью раздела и кнопкой "Предложить идею"', () => {
  const out = renderToStaticMarkup(
    <IdeaOfMonthCard
      title="Идея месяца"
      href="/ideas/12"
      cardTitle="Повтор заказа"
      votes="148 голосов"
      meta="IDEA-12"
      status={<span>Выпущено</span>}
      propose={{ href: '/ideas/new', label: 'Предложить идею' }}
    />,
  );
  expect(out).toMatch(/^<section[^>]*data-testid="idea-of-month"[^>]*class="[^"]*\bshadow-hairline\b/);
  expect(out).toContain('href="/ideas/12"');
  expect(out).toMatch(/<a[^>]*href="\/ideas\/new"[^>]*>Предложить идею<\/a>/);
  expect(out).toContain('148 голосов');
});

test('на компьютере правая колонка главной 380 px, как на холсте; действие на карточке', () => {
  const page = readFileSync('src/app/[locale]/(portal)/(home)/page.tsx', 'utf8');
  expect(page).toContain('laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)]');
  expect(page).toMatch(/aria-labelledby="home-title" className="[^"]*\bshadow-hairline\b/);
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toContain('--spacing-home-side: 380px;');
});
