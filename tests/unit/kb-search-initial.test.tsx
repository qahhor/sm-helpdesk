import { renderToString } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { SearchResultsLabels } from '@/ui/kb/SearchResults';
import type { KbCard } from '@/ui/kb/search-client';

// Решение 0470: выдачу открытой справки рисует сервер в первом ответе. Без браузера проверяется, что разметка
// первого ответа уже несёт статьи и место ответа по полю answer, а не "Ищем статьи".
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams({ q: 'закрыть смену' }) }));

const { SearchResults } = await import('@/ui/kb/SearchResults');

const labels = {
  title: 'Поиск по справке', query: 'Вы искали:', enterQuery: 'Введите вопрос.', loading: 'Ищем статьи.', preparing: 'Готовим ответ.', failed: 'Не получилось.', articles: 'Статьи', updated: 'обновлено {date}',
  empty: { title: 'Ничего не нашлось', text: 'Другие слова.' }, ask: { title: 'Не нашли ответ?', button: 'Создать обращение', note: 'Нужен вход' }, thinking: { title: 'Тез готовит ответ', hint: 'Читаю статьи.' },
  status: { answerReady: 'Ответ готов.', noAnswer: 'Ответа нет.', found: { one: 'Найдена {n} статья.', few: 'Найдено {n} статьи.', many: 'Найдено {n} статей.', other: 'Найдено {n} статьи.' } },
  rating: { question: 'Помог?', yes: 'Да', no: 'Нет', thanks: 'Спасибо.', failed: 'Не ушло.', limited: 'Много.' },
  answer: { title: 'Ответ', assistant: 'Тез', badge: 'по статьям', more: 'Ещё', source: 'Источник', summary: 'Коротко', leads: { direct_answer: 'Вот ответ.', steps: 'Вот шаги.', closest_match: 'Ближе всего.' }, view: { warning: 'Внимание', info: 'Заметка', step: 'Шаг {n}' } },
} satisfies SearchResultsLabels;
const card: KbCard = { number: 12, slug: 'zakrytie-smeny', title: 'Закрытие смены', summary: 'Касса', locale: 'ru', type: 'faq', section: null, updatedOn: null };

test('server-drawn results: the first HTML has the articles; answers off means the "no answer" line, not the waiting card', () => {
  const off = renderToString(<SearchResults zone="site" locale="ru" labels={labels} initial={{ q: 'закрыть смену', results: { articles: [card], logId: null, answer: false } }} />);
  expect(off).toContain('data-state="done"');
  // Слова запроса выделены элементом mark (план HDK3, Е2), текст прежний.
  expect(off.replace(/<\/?mark[^>]*>/g, '')).toContain('Закрытие смены');
  expect(off).toContain('data-testid="kb-answer-none"');
  expect(off).not.toContain('Ищем статьи.');
  const on = renderToString(<SearchResults zone="site" locale="ru" labels={labels} initial={{ q: 'закрыть смену', results: { articles: [card], logId: null, answer: true } }} />);
  expect(on).toContain('data-slot-state="waiting"');
  expect(on.replace(/<\/?mark[^>]*>/g, '')).toContain('Закрытие смены');
});

test('a different query in the address than the server one: the page searches itself, as before', () => {
  const other = renderToString(<SearchResults zone="site" locale="ru" labels={labels} initial={{ q: 'другой запрос', results: { articles: [card], logId: null, answer: false } }} />);
  expect(other).toContain('data-state="loading"');
  expect(other).not.toContain('Закрытие смены');
});
