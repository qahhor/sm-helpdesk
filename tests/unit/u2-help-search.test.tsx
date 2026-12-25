import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

// Веха U2, шаг U2-5г (docs/archive/plans/U2.md; решение 0385): поиск справки и ответ Теза по холсту "Smartup Hub" (экран search,
// метки П1-П4). Место ответа фиксированной высоты остаётся (план KB1, решение 5).

const { AnswerCard, AnswerHead } = await import('@/ui/kb/AnswerCard');
const { TezThinking } = await import('@/ui/kb/TezThinking');
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const labels = { title: 'Ответ', assistant: 'Тез · AI-ассистент', badge: 'подготовлен по статьям справки' };

test('П2 карточка ответа: контур тенью, полоса Теза сверху на подложке выбора', () => {
  const view = { warning: '', info: '', step: '' } as never;
  const block = { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Откройте Кассу' }] } as never;
  const card = html(<AnswerCard answer={{ leadId: 'steps', blocks: [{ article: null, block }], sources: [] }} labels={{ ...labels, more: '', leads: {} as never, source: '', summary: '', view }} articleHref={() => '#'} imageHref={() => ''} />);
  const frame = /<section[^>]*class="([^"]*)"/.exec(card)?.[1] ?? '';
  expect(frame).toContain('shadow-hairline');
  expect(frame).not.toContain('border ');
  const out = html(<AnswerHead labels={labels} />);
  expect(out).toMatch(/data-testid="kb-answer-head" class="[^"]*bg-selected[^"]*"/);
  expect(out).toMatch(/data-tez-circle=""[^>]*class="[^"]*rounded-chip bg-card/);
  expect(out).toContain('Тез · AI-ассистент');
  // Пока ответ готовится, Тез полосы невидим: на экране один Тез (он в ожидании).
  expect(html(<AnswerHead labels={labels} pending />)).toMatch(/class="[^"]*invisible[^"]*"[^>]*aria-hidden="true"/);
});

test('П2 ожидание: Тез в круге, три точки, подсказка', () => {
  const out = html(<TezThinking labels={{ title: 'Тез готовит ответ', hint: 'Статьи ниже можно открыть уже сейчас.' }} />);
  expect(out).toMatch(/data-testid="tez-thinking"/);
  expect(out).toMatch(/data-tez-circle=""[^>]*class="[^"]*rounded-chip bg-selected/);
  expect((out.match(/data-dot=""/g) ?? []).length).toBe(3);
});

test('П3 и П4: статьи карточкой с подписью внутри, "Не нашли ответ?" полосой Теза', () => {
  const src = readFileSync('src/ui/kb/SearchResults.tsx', 'utf8');
  expect(src).toMatch(/<Card asChild className="[^"]*"><section aria-labelledby="kb-search-articles">/);
  expect(src).toMatch(/<section[^>]*data-testid="kb-search-ask"[^>]*>\s*<TezTip/);
});
