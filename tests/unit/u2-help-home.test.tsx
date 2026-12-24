import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-5а (docs/archive/plans/U2.md; решение 0385): главная справки и шапка справки по холсту "Smartup Hub"
// (страница "База знаний", метки Ш, Г, Ф).

const { SectionGrid } = await import('@/ui/reader/SectionGrid');
const { PopularList, WhatsNew } = await import('@/ui/reader/HomeBlocks');
const { VisitorAsk } = await import('@/ui/reader/VisitorAsk');
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const css = readFileSync('src/ui/tokens.css', 'utf8');

test('в кабинете один раздел занимает всю строку, несколько идут в две колонки', () => {
  const card = { href: '/ru/help/s/1-orders', name: 'Заказы', count: '2 статьи' };
  const one = html(<SectionGrid items={[card]} portal />);
  expect(one).not.toContain('grid-cols-4');
  expect(one).not.toContain('grid-cols-2');
  expect(one).toContain('href="/ru/help/s/1-orders"');
  const many = html(<SectionGrid portal items={[card, { ...card, href: '/ru/help/s/2-stock' }]} />);
  expect(many).toContain('tablet:grid-cols-2');
});

test('Г2 разделы: четыре колонки от ноутбука, значок в плитке, название цветом текста, счётчик серым', () => {
  const out = html(<SectionGrid items={[{ href: '/ru/kb/s/1-zakazy', name: 'Заказы', count: '24 статьи' }]} />);
  expect(out).toContain('tablet:grid-cols-2');
  expect(out).toContain('laptop:grid-cols-4');
  expect(out).toMatch(/data-section-icon="" aria-hidden="true" class="[^"]*size-section-icon[^"]*bg-selected[^"]*text-primary/);
  expect(out).toMatch(/<span class="[^"]*font-semibold text-foreground[^"]*">Заказы<\/span>/);
  expect(out).toMatch(/text-muted-foreground[^"]*">24 статьи</);
  // Подсветка карточки под указателем контуром primary, а не заливкой.
  expect(out).toContain('hover:shadow-primary-ring');
});

test('Г3 и Г4: "Популярное" и "Что нового" карточками с подписью внутри, выпуск меткой версии и датой', () => {
  const popular = html(<PopularList title="Популярное" items={[{ href: '/a', title: 'Как создать заказ', summary: 'За четыре шага.' }]} />);
  expect(popular).toMatch(/class="[^"]*rounded-card bg-card[^"]*shadow-hairline[^"]*" data-testid="reader-popular"/);
  const news = html(
    <WhatsNew
      title="Что нового"
      releaseLabel="Версия {version} от {date}"
      all={{ href: '/ru/kb/releases', label: 'Все релизы' }}
      items={[
        {
          href: '/ru/kb/releases/5.13',
          version: '5.13',
          date: '02.12.2026',
          title: 'Контроль остатков',
        },
      ]}
    />,
  );
  expect(news).toMatch(/data-testid="reader-whats-new" class="[^"]*rounded-card bg-card[^"]*shadow-hairline/);
  expect(news).toMatch(/data-release-version=""[^>]*>5\.13<\/span>/);
  // Программа экранного доступа читает выпуск фразой, метка и дата для глаз.
  expect(news).toContain('<span class="sr-only">Версия 5.13 от 02.12.2026</span><span aria-hidden="true"');
  expect(news).toContain('02.12.2026');
  expect(news).toMatch(/text-link[^"]*">Контроль остатков</);
  expect(news).toContain('Все релизы');
});

test('Г5 "Не нашли ответ?": кнопка посетителя без строки под ней, строка в полосе Теза', () => {
  const out = html(<VisitorAsk href="/ru/sign-in" label="Создать обращение" variant="primary" />);
  expect(out).toContain('Создать обращение');
  expect(out).not.toContain('<p');
  const page = readFileSync('src/app/[locale]/(public)/kb/page.tsx', 'utf8');
  expect(page).toMatch(/<TezTip\s/);
  expect(page).toContain('data-own-ask');
});

test('строка поиска главной: крупная карточка с тенью и кнопкой "Найти" цвета действия', () => {
  const box = readFileSync('src/ui/kb/SearchBox.tsx', 'utf8');
  expect(box).toContain("hero ? 'primary' : 'secondary'");
  expect(box).toContain('shadow-search-hero');
  expect(box).toContain('h-search-hero');
  for (const file of ['src/app/[locale]/(public)/kb/page.tsx', 'src/app/[locale]/(portal)/help/(home)/page.tsx'])
    expect(readFileSync(file, 'utf8'), file).toMatch(/<SearchBox[^>]*\shero[\s/]/);
});

test('заголовки справки: главная 32 px, остальные 28 px от ноутбука, на телефоне 24 px', () => {
  expect(css).toContain('--text-hero-title: 32px');
  expect(css).toMatch(/\[data-reader\][^{]*\{[^}]*--text-page-title: 28px/);
  expect(css).toContain('--spacing-search-hero: 60px');
  expect(css).toContain('--spacing-section-icon: 36px');
  expect(readFileSync('src/ui/components/typography.tsx', 'utf8')).toContain("size === 'hero'");
});

test('Ш1 шапка справки: пункт "Справка" текущим с чертой, "Что нового" от ноутбука, вход белой кнопкой', () => {
  const shell = readFileSync('src/ui/reader/ReaderShell.tsx', 'utf8');
  expect(shell).toContain('data-reader-nav=""');
  expect(shell).toMatch(/aria-current="true" className=\{READER_TAB\}/);
  expect(shell).toMatch(/max-laptop:hidden[^>]*>\s*\{t\('releaseReader\.title'\)\}/);
  const account = readFileSync('src/ui/reader/AccountLink.tsx', 'utf8');
  expect(account).toContain('tablet:bg-card tablet:text-foreground');
});
