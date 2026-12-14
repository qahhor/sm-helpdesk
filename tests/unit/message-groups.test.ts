import { describe, expect, test } from 'vitest';
import { groupPositions } from '@/ui/message-groups';

// Группы сообщений (план GAP1, CR-7; решение 0524).
const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 10, minute));

describe('groupPositions', () => {
  test('подряд одного автора в пределах 5 минут: first, middle, last; другой автор и пауза рвут группу', () => {
    expect(
      groupPositions([
        { author: 'me', at: at(0) },
        { author: 'me', at: at(1) },
        { author: 'me', at: at(6) },
        { author: 'support', at: at(7) },
        { author: 'me', at: at(8) },
        { author: 'me', at: at(20) },
      ]),
    ).toEqual(['first', 'middle', 'last', 'single', 'single', 'single']);
  });

  test('запись без автора (событие, Тез, пометка) не входит в группу и рвёт её', () => {
    expect(
      groupPositions([
        { author: 'support', at: at(0) },
        { author: null, at: at(1) },
        { author: 'support', at: at(2) },
        { author: 'support', at: '2026-12-14T10:03:00.000Z' },
      ]),
    ).toEqual(['single', 'single', 'first', 'last']);
  });

  test('пустая лента и одно сообщение', () => {
    expect(groupPositions([])).toEqual([]);
    expect(groupPositions([{ author: 'me', at: at(0) }])).toEqual(['single']);
  });
});

test('пузырь в группе: подпись у продолжения только для экранного доступа, угол у стыка меньше', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { MessageBubble } = await import('@/ui/components/MessageBubble');
  const render = (own: boolean, position: 'single' | 'first' | 'middle' | 'last') => renderToStaticMarkup(createElement(MessageBubble, { own, position, meta: 'Вы, 10:00', children: 'текст' }));
  expect(render(true, 'first')).not.toContain('sr-only');
  expect(render(true, 'first')).not.toContain('rounded-se-bubble-tail');
  expect(render(true, 'last')).toMatch(/class="[^"]*sr-only[^"]*">Вы, 10:00</);
  expect(render(true, 'middle')).toContain('rounded-se-bubble-tail');
  expect(render(false, 'last')).toContain('rounded-ss-bubble-tail');
  expect(render(false, 'single')).toContain('data-group="single"');
});
