import { expect, test } from 'vitest';
import { countKnowledgeShare, helpLinkNumbers } from '@/modules/hdt/knowledge-share';
import { REPLY_DRAFT_MAX_LINES, replyDraftText } from '@/modules/hdt/reply-draft';

// Черновик ответа из решения (веха CMP1-1, часть А; решение 0350, п. 1). Модель не участвует: текст собирается только
// из шаблонов и строк опубликованного решения. Других слов в черновике нет.

const texts = { intro: 'Здравствуйте! Похоже, это решение подойдёт:', open: 'Решение целиком', closing: 'Напишите, пожалуйста, помогло ли это.', otherLanguage: 'Решение пока есть только на русском языке.' };

test('черновик: вступление, заголовок, шаги по номерам, ссылка и вопрос, больше ничего', () => {
  const text = replyDraftText({ texts, title: 'Накладная не печатается', lines: ['Откройте настройки печати.', 'Выберите шаблон по умолчанию.'], url: 'https://hub.example/ru/help/a/12', otherLanguage: false });
  expect(text).toBe(
    [
      'Здравствуйте! Похоже, это решение подойдёт:',
      'Накладная не печатается',
      '1. Откройте настройки печати.\n2. Выберите шаблон по умолчанию.',
      'Решение целиком: https://hub.example/ru/help/a/12',
      'Напишите, пожалуйста, помогло ли это.',
    ].join('\n\n'),
  );
});

test('пустые строки решения пропускаются, пробелы по краям обрезаются, строк не больше предела', () => {
  const lines = ['  Шаг один  ', '', '   ', ...Array.from({ length: REPLY_DRAFT_MAX_LINES + 5 }, (_, i) => `Строка ${i + 2}`)];
  const text = replyDraftText({ texts, title: '  Касса  ', lines, url: null, otherLanguage: false });
  const numbered = text.split('\n').filter((line) => /^\d+\. /.test(line));
  expect(numbered[0]).toBe('1. Шаг один');
  expect(numbered).toHaveLength(REPLY_DRAFT_MAX_LINES);
  expect(text).toContain('\n\nКасса\n\n');
  // Без адреса строки со ссылкой нет.
  expect(text).not.toContain(texts.open);
});

test('решение на запасном языке: пометка после вступления', () => {
  const text = replyDraftText({ texts, title: 'Kassa', lines: ['Qadam'], url: 'https://hub.example/ru/help/a/3', otherLanguage: true });
  expect(text.split('\n\n').slice(0, 2)).toEqual([texts.intro, texts.otherLanguage]);
});

test('решение без строк не даёт черновика', () => {
  expect(() => replyDraftText({ texts, title: 'Пусто', lines: ['', ' '], url: null, otherLanguage: false })).toThrow();
});

// А4: отправленный черновик засчитывается в долю ответов из знаний (решение ТЗ 83) тем же признаком, что ссылка
// сотрудника: адрес решения в черновике без slug, helpLinkNumbers его берёт.
test('черновик из решения засчитывается в показатель знаний по ссылке на решение', () => {
  const text = replyDraftText({ texts, title: 'Касса', lines: ['Шаг'], url: 'https://hub.example/uz/help/a/42', otherLanguage: true });
  const link = helpLinkNumbers(text, 'https://hub.example');
  expect(link).toEqual([42]);
  const counts = countKnowledgeShare(
    [{ ticketId: 't1', createdOn: new Date('2026-12-10T10:00:00Z'), signs: { ai: [], link, merged: [], marked: [] } }],
    [{ articleId: 'a42', number: 42, firstPublishedOn: new Date('2026-12-01T10:00:00Z'), sourceTicketIds: [] }],
  );
  expect(counts).toMatchObject({ base: 1, answered: 1, link: 1 });
});
