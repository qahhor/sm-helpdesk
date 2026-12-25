import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { findUiRuleViolations } from '../../scripts/checks/ui-rules.mjs';
import { Card } from '@/ui/components/card';
import { ReleaseContent } from '@/ui/reader/ReleaseContent';
import { ArticlePager } from '@/ui/reader/ArticlePager';

// HDK1 часть Е (Д3, Д7, слои): одна идиома карточки, общий флажок и слои токенами в экранах модуля знаний.
const read = (file: string) => readFileSync(file, 'utf8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name).replaceAll('\\', '/');
    return statSync(path).isDirectory() ? walk(path) : path.endsWith('.tsx') ? [path] : [];
  });
}

const KB_SCREENS = [
  'src/app/[locale]/(agent)/agent/kb',
  'src/app/[locale]/(agent)/agent/solutions',
  'src/ui/reader',
  'src/ui/widget',
  'src/ui/kb',
].flatMap(walk);
const CHECKBOX_SCREENS = [...KB_SCREENS, ...walk('src/app/[locale]/(agent)/agent/settings/knowledge')];

test('Д3: Card с asChild отдаёт свой тег с классами карточки', () => {
  const html = renderToStaticMarkup(
    <Card asChild className="p-3">
      <section aria-label="x">x</section>
    </Card>,
  );
  expect(html).toMatch(/^<section/);
  expect(html).toContain('rounded-card');
  expect(html).toContain('shadow-hairline');
  expect(html).toContain('p-3');
  expect(html).not.toContain('border-border');
});

test('Д3: пункты выпуска и "Назад / Далее" справки идут карточкой без рамки border-border', () => {
  const release = renderToStaticMarkup(
    <ReleaseContent
      release={{ version: '1.0', releasedAt: '2026-12-01', locale: 'ru', title: 'Выпуск', intro: '', items: [{ kind: 'new', locale: 'ru', text: 'Пункт', links: [] }] } as never}
      labels={{ new: 'Новое' }}
      locale="ru"
    />,
  );
  expect(release).toMatch(/<li class="[^"]*rounded-card[^"]*shadow-hairline/);
  expect(release).not.toContain('border-border');
  const pager = renderToStaticMarkup(<ArticlePager prev={{ href: '/ru/help/a/1', title: 'A' }} next={null} labels={{ nav: 'n', prev: 'p', next: 'x' }} />);
  expect(pager).toMatch(/<a [^>]*class="[^"]*rounded-card[^"]*shadow-hairline/);
  expect(pager).not.toContain('border-border');
});

test('Д3: в экранах модуля знаний нет карточек рамкой border-border', () => {
  expect(KB_SCREENS.length).toBeGreaterThan(50);
  // Карточки, собранные классами с тенью, держит список исключений pnpm check (решение 0674).
  const framed = (path: string, line: number) => /(?<![\w-])border-border(?![\w-])/.test(read(path).split('\n')[line - 1]!);
  const found = KB_SCREENS.flatMap((path) => findUiRuleViolations(path, read(path)).filter((v) => v.rule === 'card-idiom' && framed(path, v.line)).map((v) => `${path}:${v.line}`));
  expect(found).toEqual([]);
  for (const file of ['src/ui/widget/HelpView.tsx', 'src/ui/widget/TicketView.tsx', 'src/app/[locale]/(agent)/agent/kb/spaces/[code]/SectionsTree.tsx'])
    expect(read(file), file).toContain('<Card');
});

test('Д7: флажки экранов знаний и решений идут через Checkbox', () => {
  const raw = CHECKBOX_SCREENS.filter((path) => /type="checkbox"|type=\{?'checkbox'/.test(read(path)));
  expect(raw).toEqual([]);
  for (const file of ['src/app/[locale]/(agent)/agent/kb/_flow/BulkBar.tsx', 'src/app/[locale]/(agent)/agent/solutions/[number]/ReviewPanel.tsx', 'src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx'])
    expect(read(file), file).toContain('<Checkbox');
});

const LAYER_FILES = [
  'src/ui/components/dialog.tsx',
  'src/ui/components/sheet.tsx',
  'src/ui/components/dropdown-menu.tsx',
  'src/ui/components/DisclosureMenu.tsx',
  'src/ui/components/SaveBar.tsx',
  'src/ui/components/OfflineNotice.tsx',
  'src/ui/shell/AuthShell.tsx',
  'src/ui/shell/agent/AgentShell.tsx',
  'src/ui/shell/agent/SectionsMenu.tsx',
  'src/ui/shell/agent/TopBar.tsx',
  'src/ui/shell/client/BottomNav.tsx',
  'src/ui/shell/client/ClientShell.tsx',
  'src/ui/doc/editor/SlashMenu.tsx',
  'src/app/[locale]/(agent)/agent/calls/CallCard.tsx',
  'src/app/[locale]/(agent)/agent/tickets/[number]/page.tsx',
  'src/app/[locale]/(agent)/agent/tickets/[number]/TicketSidebar.tsx',
  'src/app/[locale]/(agent)/agent/tickets/[number]/TicketNotices.tsx',
  'src/ui/chat/wait-game/ChessGame.tsx',
];

test('слои оболочек, окон и игры ожидания заданы токенами, порядок наложения прежний', () => {
  for (const file of LAYER_FILES) expect(read(file), file).not.toMatch(/(?<![\w-])-?z-(?:\d|\[)/);
  const tokens = read('src/ui/tokens.css');
  const layer = (name: string) => Number(tokens.match(new RegExp(`--z-index-${name}:\\s*(\\d+);`))?.[1]);
  // Прежние числа: шапка и нижняя полоса 40, окно и его подложка 50, ссылка "к содержимому" 50.
  expect(layer('header')).toBe(40);
  expect(layer('modal')).toBe(50);
  expect(layer('overlay')).toBe(50);
  expect(layer('skip-link')).toBe(50);
  expect(layer('sticky')).toBeLessThan(layer('notice'));
  expect(layer('notice')).toBeLessThan(layer('header'));
  expect(layer('raised')).toBeLessThan(layer('raised-focus'));
  expect(layer('raised-focus')).toBeLessThan(layer('raised-cover'));
  expect(read('src/ui/components/dialog.tsx')).toContain('z-modal');
  expect(read('src/ui/shell/agent/TopBar.tsx')).toContain('z-header');
});
