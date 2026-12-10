import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { queuesHintVisible } from '@/ui/agent/queue-list';

// UX8-б (план UX8, решения 4, 5, 6, 9; ответ владельца на вопрос 1, вариант А): очереди, палитра, главная и подписи.

type Tree = { [key: string]: string | Tree };
const messages = Object.fromEntries((['ru', 'en', 'uz'] as const).map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as Tree]));
const at = (locale: string, key: string): string | undefined => {
  let node: string | Tree | undefined = messages[locale];
  for (const part of key.split('.')) node = typeof node === 'object' ? node[part] : undefined;
  return typeof node === 'string' ? node : undefined;
};

test('Р-10: подсказка "Начните с очередей" только когда в "Моих" и "Новых" пусто', () => {
  expect(queuesHintVisible({ mine: 0, new: 0 })).toBe(true);
  expect(queuesHintVisible({ mine: 1, new: 0 })).toBe(false);
  expect(queuesHintVisible({ mine: 0, new: 3 })).toBe(false);
  // Счётчика нет (не посчитан): подсказка не мешает, как при пустой очереди.
  expect(queuesHintVisible({ mine: null, new: null })).toBe(true);
});

test('Р-12, вариант А: названия из ТЗ не меняются', () => {
  expect(at('ru', 'agent.newTicket.title')).toBe('Обращение за клиента');
  expect(at('ru', 'agent.newTicket.open')).toBe('Обращение за клиента');
  expect(at('ru', 'agent.playbooks.title')).toBe('Памятки первой линии');
  expect(at('ru', 'agent.ticket.transfer.submit')).toBe('Передать на вторую');
  expect(at('ru', 'agent.queues.bulk.submit')).toBe('Применить к выбранным');
  expect(at('ru', 'agent.queues.thanks.title')).toBe('Не открыли обращение');
});

test('Р-12: столбец приоритета коротко "P", полное название для подсказки и программы экранного доступа', () => {
  for (const locale of ['ru', 'en', 'uz']) {
    expect(at(locale, 'agent.queues.columns.priorityShort'), locale).toBe('P');
    expect(at(locale, 'agent.queues.columns.priority'), locale).toBe(at(locale, 'agent.queues.filters.priority'));
    // Пояснение очереди "Не открыли обращение" под её названием.
    expect(at(locale, 'agent.queues.thanks.hint'), locale).toBeTruthy();
  }
  const page = readFileSync('src/app/[locale]/(agent)/agent/queues/page.tsx', 'utf8');
  expect(page).toMatch(/<abbr title=\{header\.priority\}/);
  // Приоритет в фильтре общим форматом, без сырого toUpperCase (Р-11).
  expect(page).not.toMatch(/toUpperCase\(\)/);
});

test('Р-13: пустой результат палитры в живой области', () => {
  const palette = readFileSync('src/ui/agent/CommandPalette.tsx', 'utf8');
  expect(palette).toMatch(/role="status"[^>]*aria-live="polite"|aria-live="polite"[^>]*role="status"/);
});

test('Р-13: проверка контраста знает приглушённый текст на подложке внутренней заметки', () => {
  const pairs = JSON.parse(readFileSync('scripts/checks/contrast-pairs.json', 'utf8')) as { fg: string; bg: string }[];
  // Подложка заметки в ленте обращения: bg-warning-bg (Timeline.tsx).
  expect(pairs).toContainEqual(expect.objectContaining({ fg: 'muted-foreground', bg: 'warning-bg' }));
});
