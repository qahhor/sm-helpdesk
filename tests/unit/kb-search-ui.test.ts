import { expect, test } from 'vitest';
import { KB_SEARCH_QUERY_MAX, KB_SEARCH_QUERY_MIN } from '@/modules/hdk/api/kb-search';
import { helpSearchPath, publicSearchPath } from '@/modules/hdk/api/search-paths';
import {
  KB_QUERY_MAX,
  KB_QUERY_MIN,
  newTicketPath,
  readAnswerPayload,
  readAskPayload,
  readSearchPayload,
  readSuggestPayload,
  TICKET_QUESTION_MAX,
  ticketQuestion,
} from '@/ui/kb/search-client';

// Веха K4, поток Д, задача 13 (решение 0238): страница поиска справки читает ответы API в браузере. Здесь чистые
// функции: адреса страниц поиска, разбор ответов /api/kb/search и /api/kb/answer и вопрос для формы обращения.

const card = { number: 12, slug: 'zakrytie-smeny', title: 'Закрытие смены', summary: 'Коротко', locale: 'ru', type: 'instruction', section: 'Касса', updatedOn: '2026-11-02T09:00:00.000Z' };

test('search page addresses: one builder, the query in ?q=', () => {
  expect(publicSearchPath('ru')).toBe('/ru/kb/search');
  expect(publicSearchPath('uz', 'smena & kassa?')).toBe('/uz/kb/search?q=smena+%26+kassa%3F');
  expect(helpSearchPath('en', 'shift')).toBe('/en/help/search?q=shift');
});

test('query limits of the page equal the limits of the search route', () => {
  expect(KB_QUERY_MAX).toBe(KB_SEARCH_QUERY_MAX);
  expect(KB_QUERY_MIN).toBe(KB_SEARCH_QUERY_MIN);
});

test('search payload: articles and the log id, anything else is not a payload', () => {
  expect(readSearchPayload({ articles: [card], mode: 'words', logId: '0192f1e2-0000-4000-8000-000000000001' })).toEqual({ articles: [card], logId: '0192f1e2-0000-4000-8000-000000000001', answer: true });
  expect(readSearchPayload({ articles: [], mode: 'words', logId: null })).toEqual({ articles: [], logId: null, answer: true });
  // Строка без номера или заголовка отбрасывается, лишние поля не переносятся.
  expect(readSearchPayload({ articles: [{ ...card, number: '12' }, { ...card, articleId: 'x', audience: 'internal' }], logId: null })).toEqual({ articles: [card], logId: null, answer: true });
  for (const bad of [null, 'x', { articles: 'x' }, { logId: null }]) expect(readSearchPayload(bad)).toBeNull();
  // Раздел и дата обновления (макет 18.9): неверные значения становятся пустыми, строка остаётся.
  expect(readSearchPayload({ articles: [{ ...card, section: 7, updatedOn: 'вчера' }], logId: null })).toEqual({ articles: [{ ...card, section: null, updatedOn: null }], logId: null, answer: true });
  // Будет ли ответ AI (решение 0470): только явное false выключает ожидание ответа, иное значение не ломает выдачу.
  expect(readSearchPayload({ articles: [card], logId: null, answer: false })).toEqual({ articles: [card], logId: null, answer: false });
  expect(readSearchPayload({ articles: [card], logId: null, answer: 'нет' })).toEqual({ articles: [card], logId: null, answer: true });
});

test('suggestions: number, slug and title only', () => {
  expect(readSuggestPayload({ items: [{ number: 3, slug: 's', title: 'T', extra: 1 }, { number: 'x' }] })).toEqual([{ number: 3, slug: 's', title: 'T' }]);
  expect(readSuggestPayload(null)).toEqual([]);
});

test('ask payload: pending with a token, or a status with articles', () => {
  const pending = { status: 'pending', answerId: '0192f1e2-0000-4000-8000-000000000002', pollToken: 'A'.repeat(43) };
  expect(readAskPayload(pending)).toEqual(pending);
  expect(readAskPayload({ status: 'bot_check', articles: [card] })).toEqual({ status: 'bot_check', articles: [card] });
  expect(readAskPayload({ status: 'answered', articles: [] })).toBeNull();
  expect(readAskPayload({ status: 'pending' })).toBeNull();
});

const block = { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Откройте Кассу' }] };

test('answer payload: lead id from the approved list, blocks of articles, sources; no text of the model', () => {
  const answer = readAnswerPayload({ status: 'answered', leadId: 'steps', blocks: [{ article: 12, block }, { article: null, block }], sources: [card], lead: 'Текст модели' });
  expect(answer).toEqual({ status: 'answered', leadId: 'steps', blocks: [{ article: 12, block }, { article: null, block }], sources: [card] });
  expect(JSON.stringify(answer)).not.toContain('Текст модели');
  // Вступление не из утверждённого списка, пустой ответ и блок без вида: ответа нет.
  expect(readAnswerPayload({ status: 'answered', leadId: 'free_text', blocks: [{ article: 12, block }], sources: [card] })).toBeNull();
  expect(readAnswerPayload({ status: 'answered', leadId: 'steps', blocks: [], sources: [card] })).toBeNull();
  expect(readAnswerPayload({ status: 'answered', leadId: 'steps', blocks: [{ article: 12, block: { attrs: { id: 'x' } } }], sources: [] })).toBeNull();
  expect(readAnswerPayload({ status: 'pending' })).toEqual({ status: 'pending' });
  expect(readAnswerPayload({ status: 'limited', articles: [card] })).toEqual({ status: 'limited', articles: [card] });
});

test('question for the request form: trimmed, without control characters, at most 500 characters', () => {
  expect(TICKET_QUESTION_MAX).toBe(500);
  expect(ticketQuestion('  как закрыть смену  ')).toBe('как закрыть смену');
  expect(ticketQuestion('a\u0000b​c\nd')).toBe('abc d');
  expect([...ticketQuestion('я'.repeat(600))]).toHaveLength(500);
  expect(ticketQuestion(undefined)).toBe('');
  expect(ticketQuestion(['a', 'b'])).toBe('');
  expect(newTicketPath('ru', 'как закрыть смену')).toBe('/ru/tickets/new?q=%D0%BA%D0%B0%D0%BA+%D0%B7%D0%B0%D0%BA%D1%80%D1%8B%D1%82%D1%8C+%D1%81%D0%BC%D0%B5%D0%BD%D1%83');
  expect(newTicketPath('uz', '')).toBe('/uz/tickets/new');
});

test('пометка версии Smartup (решение 0344): только yours или newer, иначе полей нет', () => {
  const base = { number: 7, slug: 's', title: 'T', summary: '', locale: 'ru', type: 'faq', section: null, updatedOn: null };
  expect(readSearchPayload({ articles: [{ ...base, productVersion: '5.4', versionFit: 'newer' }], logId: null })?.articles[0]).toMatchObject({ productVersion: '5.4', versionFit: 'newer' });
  expect(readSearchPayload({ articles: [{ ...base, productVersion: '5.4', versionFit: 'other' }], logId: null })?.articles[0]).not.toHaveProperty('versionFit');
});
