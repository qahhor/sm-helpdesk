import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { TezMark } from '@/ui/brand/TezMark';

// HDK1 часть Е (Д4, Д5, Д10, Д12): Тез и метки в справке и виджете через общие компоненты.
const read = (file: string) => readFileSync(file, 'utf8');

test('Д12: Тез в круге снимает охранное поле параметром inCircle, отступ классом снять нельзя', () => {
  expect(renderToStaticMarkup(<TezMark size={32} />)).toContain('p-1.5');
  expect(renderToStaticMarkup(<TezMark size={32} inCircle />)).not.toContain('p-1.5');
  for (const file of ['src/ui/kb/AnswerCard.tsx', 'src/ui/kb/TezThinking.tsx', 'src/ui/components/TezTip.tsx']) {
    expect(read(file), file).not.toMatch(/<TezMark[^>]*className="[^"]*\bp-/);
    expect(read(file), file).toMatch(/<TezMark[^>]*inCircle/);
  }
});

test('Д5: один "Тез думает": ожидание в обращении через TezThinking, без animate-pulse', () => {
  const ticket = read('src/app/[locale]/(portal)/tickets/[number]/AiThinking.tsx');
  expect(ticket).toContain('<TezThinking');
  expect(ticket).not.toContain('animate-pulse');
});

test('Д4, Д10: пустой поиск виджета через EmptyState с Тезом, "ваш ход" одной меткой с вкладкой обращений (холст, В4)', () => {
  const help = read('src/ui/widget/HelpView.tsx');
  expect(help).toMatch(/<EmptyState[^>]*withTez/);
  expect(help).toContain('<YourTurn');
  expect(read('src/ui/widget/TicketsView.tsx')).toContain('<YourTurn');
  expect(read('src/ui/widget/YourTurn.tsx')).toContain('data-your-turn=""');
});

test('Д6: полоса сайта справки в тёмной теме очерчена рамкой цвета текста', () => {
  expect(read('src/ui/reader/SiteBand.tsx')).toMatch(/border border-transparent dark:border-current/);
});

test('Д8: меню языка в шапке справки закрывается по Esc и по нажатию вне, как DisclosureMenu', () => {
  const shell = read('src/ui/reader/ReaderShell.tsx');
  expect(shell).toContain('<ReaderMenu');
  expect(shell).not.toMatch(/<details className="relative tablet:hidden" data-testid="reader-language-menu">/);
  const menu = read('src/ui/reader/ReaderMenu.tsx');
  expect(menu).toContain('useDetailsClose(ref)');
  expect(read('src/ui/components/DisclosureMenu.tsx')).toMatch(/export function useDetailsClose/);
});

test('Д9: чипы разделов поиска очерчены как FilterPill (border-input, контраст 3:1), без shadow-hairline', async () => {
  const { SectionChips } = await import('@/ui/kb/SearchResults');
  const html = renderToStaticMarkup(<SectionChips sections={['А', 'Б']} selected="А" labels={{ label: 'Разделы', all: 'Все' }} onSelect={() => {}} />);
  expect(html).not.toContain('shadow-hairline');
  expect(html).toContain('border-input');
});

test('Д11: слои справки, поиска и виджета токенами --z-index-* слоя 3, без чисел', () => {
  const tokens = read('src/ui/tokens.css');
  for (const name of ['sticky', 'dropdown', 'popover']) expect(tokens).toMatch(new RegExp(`--z-index-${name}: \\d+;`));
  for (const file of ['src/ui/reader/ReaderShell.tsx', 'src/ui/kb/SearchBox.tsx', 'src/ui/widget/TicketView.tsx', 'src/ui/site-chat/SiteChat.tsx']) expect(read(file), file).not.toMatch(/\bz-\d+\b/);
});

test('Д2: один вид "Коротко" в открытой справке, кабинете и виджете (общий ArticleSummary)', async () => {
  const { ArticleSummary } = await import('@/ui/reader/ArticleHeader');
  const html = renderToStaticMarkup(<ArticleSummary id="x-summary" testId="x" label="Коротко" summary="Ответ." locale="ru" />);
  expect(html).toMatch(/<section[^>]*class="[^"]*rounded-card bg-card-soft[^"]*"/);
  expect(html).not.toContain('border');
  expect(read('src/app/[locale]/(portal)/help/a/[ref]/page.tsx')).toMatch(/<ArticleSummary id="solution-summary" testId="solution-summary"/);
  expect(read('src/ui/widget/HelpReader.tsx')).toContain('<ArticleSummary');
  for (const locale of ['ru', 'uz', 'en']) expect(JSON.parse(read(`messages/${locale}.json`)).widget.help.summary, locale).toBeTruthy();
});
