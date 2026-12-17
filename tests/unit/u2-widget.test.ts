import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-7 (docs/archive/plans/U2.md): панель виджета в Smartup по холсту "3 · Виджет" (Widget.dc.html, метки В1-В6).
// Компоненты виджета живут в рамке с сеансом Smartup, поэтому здесь проверяется разметка исходника; поведение проверяют
// браузерные наборы widget-host, widget-tickets и chat-c3.

const read = (file: string) => readFileSync(file, 'utf8');

test('шапка: Тез из пакета бренда в круге подложки и название панели (В1)', () => {
  const frame = read('src/ui/widget/WidgetFrame.tsx');
  expect(frame).toMatch(/<span className="flex shrink-0 rounded-chip bg-selected">\s*<TezMark size=\{24\} \/>/);
  expect(frame).toContain("<p className=\"flex-1 text-lg font-semibold\">{l['panel.title']}</p>");
});

test('вкладки: значок над подписью, состав и порядок по макету 19.14 ТЗ', () => {
  const frame = read('src/ui/widget/WidgetFrame.tsx');
  // "Сообщить" не вкладка, а кнопка на главной; справка стала главной со значком дома (план GAP1, CR-3; решение 0523).
  const tabs = [...frame.matchAll(/\{ id: '(\w+)', label: '[\w.]+', icon: '(\w+)' \}/g)].map((m) => [m[1], m[2]]);
  expect(tabs).toEqual([['help', 'home'], ['chat', 'chat'], ['whatsNew', 'whatsNew'], ['tickets', 'tickets']]);
  const order = tabs.map(([, icon]) => icon);
  // Значки маской из CSS, без путей и компонентов lucide в скрипте: бюджет скриптов панели (ТЗ 8.9).
  expect(frame).toContain('<span className={`widget-icon widget-icon-${icon} size-5`} aria-hidden />');
  expect(frame).toMatch(/import \{ X \} from 'lucide-react';/);
  const css = read('src/app/globals.css');
  for (const id of order) expect(css).toContain(`.widget-icon-${id} {`);
  expect(frame).toMatch(/active === id \? 'border-primary text-link'/);
});

test('"Похоже, это уже решали": одна карточка с полосой успеха, первое решение крупно, остальные строками (В2а)', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { SuggestionCard } = await import('@/ui/widget/SuggestionCard');
  const labels = { 'report.similar': 'Похоже, это уже решали', 'report.known': 'Мы знаем эту ошибку', 'report.orgCount': 'Встречалось у клиентов: {count}', 'report.openSolution': 'Открыть решение', 'report.notHelped': 'Не помогло' };
  const item = (number: number, orgCount: number | null) => ({ number, slug: `s${number}`, title: `Решение ${number}`, exact: false, orgCount });
  const out = renderToStaticMarkup(createElement(SuggestionCard, { items: [item(1, 12), item(2, null), item(3, null)], known: false, labels, onOpen: () => {}, onNotHelped: () => {} }));
  expect(out).toMatch(/<section[^>]*class="[^"]*border-s-4 border-success[^"]*"[^>]*data-testid="widget-suggestions"/);
  expect(out).toContain('Похоже, это уже решали');
  expect(out).toContain('Встречалось у клиентов: 12');
  // Кнопка "Открыть решение" одна: у остальных решений вся строка открывает решение.
  expect(out.match(/Открыть решение/g)).toHaveLength(1);
  expect(out).toMatch(/<ul[^>]*>.*Решение 2.*Решение 3.*<\/ul>/);
  expect(renderToStaticMarkup(createElement(SuggestionCard, { items: [], known: false, labels, onOpen: () => {}, onNotHelped: () => {} }))).toBe('');
  // Карточка грузится отдельно: первый экран панели в бюджете 170 КБ.
  expect(read('src/ui/widget/ReportView.tsx')).toContain("const SuggestionCard = lazy(() => import('./SuggestionCard')");
});

test('мои обращения: номер и время одной строкой, "Ваш ход" у ждущих ответа клиента (В4)', () => {
  const list = read('src/ui/widget/TicketsView.tsx');
  // Метка общая с домашним экраном виджета (HDK1 Д10): src/ui/widget/YourTurn.tsx.
  expect(list).toMatch(/row\.status === 'waiting_customer' && <YourTurn /);
  expect(list).toContain("label={l['page.turn.client'] ?? ''}");
});

test('обращение в виджете: переписка пузырями, общий MessageBubble с кабинетом (В6)', () => {
  expect(read('src/ui/widget/TicketView.tsx')).toMatch(/<MessageBubble\s+own=\{m\.isMine\}/);
  expect(read('src/app/[locale]/(portal)/tickets/[number]/page.tsx')).toContain("from '@/ui/components/MessageBubble'");
});
