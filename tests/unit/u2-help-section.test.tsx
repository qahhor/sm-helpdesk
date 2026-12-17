import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-5б (docs/archive/plans/U2.md; решение 0385): страница раздела справки по холсту "Smartup Hub" (экран section,
// метки Р1-Р3) и путь к странице.

const { Breadcrumbs } = await import('@/ui/reader/Breadcrumbs');
const { ArticleCard, SectionHead } = await import('@/ui/reader/ArticleList');
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

test('путь к странице: главная значком дома с названием для экранного доступа, разделитель "/", текущее звено жирным', () => {
  const out = html(<Breadcrumbs label="Путь к странице" items={[{ label: 'Справка', href: '/ru/kb' }, { label: 'Заказы' }]} />);
  expect(out).toMatch(/<a[^>]*data-crumb-home=""[^>]*href="\/ru\/kb"[^>]*>.*<svg[^>]*lucide-house.*<span class="sr-only">Справка<\/span><\/a>/);
  expect(out).toMatch(/<span aria-hidden="true" class="[^"]*">\/<\/span>/);
  expect(out).toMatch(/aria-current="page" class="[^"]*font-semibold text-foreground[^"]*">Заказы</);
  expect(out).not.toContain('lucide-chevron-right');
});

test('Р1 заголовок раздела: значок 48 px в плитке, описание и число статей', () => {
  const out = html(<SectionHead title={<h1>Заказы</h1>} description="Создание и отгрузка заказов." count="24 статьи" lang="ru" />);
  expect(out).toMatch(/data-section-head-icon="" aria-hidden="true" class="[^"]*size-section-head-icon[^"]*bg-selected[^"]*text-primary/);
  expect(out).toContain('<h1>Заказы</h1>');
  // Описание отдельно от числа статей: язык описания свой, число на языке страницы.
  expect(out).toMatch(/data-testid="reader-section-description"[^>]*>Создание и отгрузка заказов\.<\/span> <span[^>]*>24 статьи<\/span>/);
  const bare = html(<SectionHead title={<h1>Заказы</h1>} count="2 статьи" />);
  expect(bare).not.toContain('reader-section-description');
  expect(bare).toContain('2 статьи');
});

test('Р2 статьи раздела карточкой с подписью внутри', () => {
  const out = html(<ArticleCard id="section-articles" title="Статьи" items={[{ href: '/ru/kb/a/1-x', title: 'Как создать заказ', summary: 'Четыре шага.' }]} />);
  expect(out).toMatch(/^<section aria-labelledby="section-articles" class="[^"]*rounded-card bg-card[^"]*shadow-hairline/);
  expect(out).toMatch(/<h2[^>]*id="section-articles"[^>]*>Статьи<\/h2>/);
  expect(out).toContain('data-testid="reader-articles"');
});

test('страницы раздела в открытой справке и в кабинете собраны из общих частей', () => {
  for (const file of ['src/app/[locale]/(public)/kb/s/[ref]/page.tsx', 'src/app/[locale]/(portal)/help/s/[ref]/page.tsx']) {
    const page = readFileSync(file, 'utf8');
    expect(page, file).toContain('<SectionHead');
    expect(page, file).toContain('<ArticleCard');
  }
  expect(readFileSync('src/ui/tokens.css', 'utf8')).toContain('--spacing-section-head-icon: 48px');
});
