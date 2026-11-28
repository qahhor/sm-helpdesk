import { expect, test } from 'vitest';
import { countKnowledgeShare, helpLinkNumbers, type KnowledgeTicket, type SolutionFact } from '@/modules/hdt/knowledge-share';

// Второе число решения ТЗ 83 (план W9, задача 4, решение 0184): номера решений из ссылок /help/a/{номер}-{slug} в
// ответах сотрудника и подсчёт обращений-вопросов с готовым ответом в знаниях по четырём признакам.

const HUB = 'https://help.smartup.uz';

test('extracts solution numbers from help links in any locale', () => {
  const body = [
    `Смотрите ${HUB}/ru/help/a/12-ne-pechataetsya-nakladnaya.`,
    `Ko'ring: ${HUB}/uz/help/a/7-hisobot`,
    `See (${HUB}/en/help/a/12-invoice) and ${HUB}/help/a/30-bez-yazyka`,
    `Короткая ссылка ${HUB}/ru/help/a/45`,
  ].join('\n');
  expect(helpLinkNumbers(body, HUB)).toEqual([12, 7, 30, 45]);
  // Адрес портала с портом и косой чертой в конце, регистр имени узла не важен.
  expect(helpLinkNumbers('http://LOCALHOST:3000/ru/help/a/5-x', 'http://localhost:3000/')).toEqual([5]);
});

test('ignores links to other hosts and malformed numbers', () => {
  const body = [
    'https://evil.example/ru/help/a/1-x',
    `${HUB}.evil.example/ru/help/a/2-x`,
    `https://sub.help.smartup.uz/ru/help/a/3-x`,
    `x${HUB}/ru/help/a/4-x`,
    `${HUB}/ru/help/a/012-x`,
    `${HUB}/ru/help/a/13abc`,
    `${HUB}/ru/help/a/-5-x`,
    `${HUB}/ru/help/a/1234567890123-x`,
    `${HUB}/de/help/a/6-x`,
    `${HUB}/ru/help/b/8-x`,
    '/ru/help/a/9-x',
  ].join(' ');
  expect(helpLinkNumbers(body, HUB)).toEqual([]);
  expect(helpLinkNumbers('', HUB)).toEqual([]);
});

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
const fact = (articleId: string, number: number, published: number, sources: string[] = []): SolutionFact => ({ articleId, number, firstPublishedOn: day(published), sourceTicketIds: sources });
const ticket = (ticketId: string, created: number, signs: Partial<KnowledgeTicket['signs']>): KnowledgeTicket => ({
  ticketId,
  createdOn: day(created),
  signs: { ai: [], link: [], merged: [], marked: [], ...signs },
});

test('each sign counts with a solution published before the ticket; a ticket with several signs counts once', () => {
  const facts = [fact('s1', 1, 1), fact('s2', 2, 1)];
  const counts = countKnowledgeShare(
    [
      ticket('t1', 10, { ai: ['s1'] }),
      ticket('t2', 10, { link: [2] }),
      ticket('t3', 10, { merged: ['s2'] }),
      ticket('t4', 10, { marked: ['s1'] }),
      ticket('t5', 10, { ai: ['s1'], link: [1], merged: ['s1'], marked: ['s1'] }),
      ticket('t6', 10, {}),
    ],
    facts,
  );
  expect(counts).toEqual({ base: 6, answered: 5, ai: 2, link: 2, merged: 2, marked: 2 });
});

test('solution published after the ticket, created from this ticket, or unknown does not count', () => {
  const facts = [fact('late', 3, 20), fact('own', 4, 1, ['t2']), fact('same', 5, 10)];
  const counts = countKnowledgeShare(
    [
      ticket('t1', 10, { ai: ['late'], link: [3], merged: ['late'], marked: ['late'] }),
      ticket('t2', 10, { ai: ['own'], link: [4], merged: ['own'], marked: ['own'] }),
      // Опубликовано в тот же миг, что создано обращение: ответа "уже" не было.
      ticket('t3', 10, { link: [5] }),
      // Внутреннее или неопубликованное решение фактов не имеет.
      ticket('t4', 10, { ai: ['internal'], link: [99] }),
      // Решение из другого обращения засчитывается.
      ticket('t5', 10, { link: [4] }),
    ],
    facts,
  );
  expect(counts).toEqual({ base: 5, answered: 1, ai: 0, link: 1, merged: 0, marked: 0 });
});
