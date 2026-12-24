import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { MessageBubble, TimelineEvent } from '@/ui/components/MessageBubble';
import { StatusLine } from '@/app/[locale]/(portal)/tickets/[number]/StatusLine';

// Веха U2, шаг U2-5к (docs/archive/plans/U2.md): страница обращения клиента по холсту "2 · Кабинет и обращения", метки Т1-Т3.
const labels = { label: 'Ход обращения', created: 'Создано', work: 'В работе', resolved: 'Решено', current: 'сейчас', turn: 'Сейчас отвечает поддержка' };

test('Т3: своё сообщение справа на подложке выбора, скругление у угла отправителя', () => {
  const out = renderToStaticMarkup(<MessageBubble own meta={<span>Вы, 10:14</span>}>текст</MessageBubble>);
  expect(out).toMatch(/^<article data-bubble="own" class="[^"]*\bself-end\b[^"]*\bitems-end\b/);
  expect(out).toMatch(/class="[^"]*\bbg-selected\b[^"]*\brounded-ee-bubble-tail\b/);
});

test('Т3: сообщение поддержки и коллег слева карточкой', () => {
  const out = renderToStaticMarkup(<MessageBubble meta={<span>Поддержка Smartup, 11:05</span>}>текст</MessageBubble>);
  expect(out).toMatch(/^<article data-bubble="other" class="[^"]*\bself-start\b/);
  expect(out).toMatch(/class="[^"]*\bshadow-hairline\b[^"]*\brounded-es-bubble-tail\b/);
});

test('событие строкой посередине с линиями по сторонам', () => {
  const out = renderToStaticMarkup(<TimelineEvent>Статус изменён, 10:32</TimelineEvent>);
  expect(out).toMatch(/^<p data-timeline-event="" class="[^"]*\bbefore:h-px\b[^"]*\bafter:h-px\b/);
});

test('Т1: шаги полосами 6 px, текущий шаг полужирный, чей ход полосой со значком часов', () => {
  const out = renderToStaticMarkup(<StatusLine status="in_progress" labels={labels} />);
  expect((out.match(/data-step-bar=""/g) ?? []).length).toBe(3);
  expect(out).toMatch(/data-step-bar="" aria-hidden="true" class="[^"]*\bh-1\.5\b[^"]*\bbg-primary\b/);
  expect(out).toMatch(/data-turn-strip="" class="[^"]*\bbg-selected\b/);
  expect(out).toContain('lucide-clock');
});

test('страница обращения собирает переписку из пузырей и событий', () => {
  const page = readFileSync('src/app/[locale]/(portal)/tickets/[number]/page.tsx', 'utf8');
  expect(page).toContain('<MessageBubble');
  expect(page).toContain('<TimelineEvent');
});

test('срок и переход к ответу видны рядом с текущим ходом', () => {
  const out = renderToStaticMarkup(
    <StatusLine status="waiting_customer" labels={labels} deadline={<span>Сегодня</span>} jump={{ href: '#field-body', label: 'Ответить' }} />,
  );
  expect(out).toContain('Сегодня');
  expect(out).toContain('href="#field-body"');
  expect(out).toContain('Ответить');
  expect((out.match(/aria-current="step"/g) ?? []).length).toBe(1);
  const closed = renderToStaticMarkup(<StatusLine status="closed" labels={{ ...labels, turn: 'Обращение закрыто' }} />);
  expect(closed).not.toContain('href="#field-body"');
});

test('ссылка на подложке выбора проверяется на контраст', () => {
  const pairs = JSON.parse(readFileSync('scripts/checks/contrast-pairs.json', 'utf8')) as { fg: string; bg: string }[];
  expect(pairs.some((p) => p.fg === 'link' && p.bg === 'selected')).toBe(true);
});
