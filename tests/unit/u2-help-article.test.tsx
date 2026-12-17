import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { parseSolutionDoc } from '@/modules/hdk/doc-schema';
import { DocView } from '@/ui/doc/DocView';
import everyBlock from '../fixtures/doc/every-block.json';

// Веха U2, шаг U2-5в (docs/archive/plans/U2.md; решение 0385): статья справки по холсту "Smartup Hub" (экран article,
// метки С1-С9).

const { ArticleHeader } = await import('@/ui/reader/ArticleHeader');
const { ArticleActions } = await import('@/ui/reader/ArticleActions');
const { ArticleTiles } = await import('@/ui/reader/ArticleList');
const { ArticleToc } = await import('@/ui/reader/ArticleToc');
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

const doc = html(<DocView doc={parseSolutionDoc(structuredClone(everyBlock))} labels={{ warning: 'Внимание', info: 'Заметка', step: (n) => `Шаг ${n}` }} imageSrc={(id) => `/f/${id}`} />);

test('шаги: номер в круге 28 px цвета действия', () => {
  expect(doc).toMatch(/<ol[^>]*data-steps[^>]*><li[^>]*><span aria-hidden="true" class="[^"]*size-step[^"]*bg-primary[^"]*text-primary-foreground/);
});

test('С5 предупреждение и заметка: плашка со значком без полосы слева', () => {
  expect(doc).toMatch(/<aside[^>]*data-tone="warning" class="[^"]*rounded-card[^"]*bg-warning-bg[^"]*text-warning[^"]*"><svg[^>]*lucide-triangle-alert/);
  expect(doc).toMatch(/<aside[^>]*data-tone="info" class="[^"]*rounded-card[^"]*bg-card-soft[^"]*"><svg[^>]*lucide-info/);
  expect(doc).not.toContain('border-s-4');
});

test('С2 и С3: версия меткой, "Коротко" подложкой без рамки и подписью раздела', () => {
  const out = html(<ArticleHeader title="Заказ не сохраняется" meta={['Обновлено 14.11.2026']} version={{ label: 'Актуально для версии', text: 'Smartup 5.12' }} summary="Товара меньше." summaryLabel="Коротко" locale="ru" />);
  expect(out).toMatch(/data-article-version=""[^>]*><span class="sr-only">Актуально для версии <\/span>Smartup 5\.12<\/span>/);
  expect(out).toMatch(/data-testid="reader-summary"/);
  expect(out).toMatch(/<section[^>]*class="[^"]*rounded-card bg-card-soft[^"]*"[^>]*data-testid="reader-summary"/);
  expect(out).not.toMatch(/reader-summary[^>]*border/);
  expect(out).toMatch(/<h2 class="[^"]*text-label[^"]*uppercase[^"]*" id="reader-summary"/);
});

test('С7 "Версия для печати" кнопкой со значком принтера', () => {
  const out = html(<ArticleActions printHref="/ru/kb/a/1/print" printLabel="Версия для печати" markdownHref="/ru/kb/a/1.md" />);
  expect(out).toMatch(/<a[^>]*class="[^"]*h-control-small[^"]*"[^>]*href="\/ru\/kb\/a\/1\/print"[^>]*><svg[^>]*lucide-printer/);
});

test('С9 похожие статьи карточками в две колонки', () => {
  const out = html(<ArticleTiles testId="reader-similar-list" items={[{ href: '/a', title: 'Резерв товара', summary: 'Как резерв уменьшает остаток.' }]} />);
  expect(out).toMatch(/<ul class="[^"]*grid[^"]*tablet:grid-cols-2[^"]*" data-testid="reader-similar-list"/);
  expect(out).toMatch(/rounded-card bg-card[^"]*shadow-hairline[^"]*hover:shadow-primary-ring/);
});

test('С6 оглавление: под ним кнопка обращения, если страница её передала', () => {
  const items = ['Почему', 'Что сделать', 'Если не помогло'].map((text, i) => ({ id: `h${i}`, anchor: `a${i}`, text, level: 2 as const }));
  const out = html(<ArticleToc label="Содержание" items={items} after={<span>Создать обращение</span>} />);
  expect(out).toContain('Создать обращение');
  // Кнопка под оглавлением, но вне его <nav>: в оглавлении только заголовки статьи.
  expect(out).toMatch(/<\/nav><div class="pt-3"><span>Создать обращение/);
  expect(readFileSync('src/app/[locale]/(public)/kb/a/[ref]/page.tsx', 'utf8')).toMatch(/<ArticleToc[^>]*after=/);
});

test('С8 оценка: вопрос и кнопки одной строкой, причины кнопками-метками', () => {
  const form = readFileSync('src/ui/reader/FeedbackForm.tsx', 'utf8');
  expect(form).toContain('data-feedback-row=""');
  expect(form).toContain('has-[:checked]:bg-selected');
  // Переключатель прозрачным слоем на всю метку: нажатие приходится на него (браузерные тесты).
  expect(form).toContain('absolute inset-0 size-full cursor-pointer appearance-none rounded-chip');
});
