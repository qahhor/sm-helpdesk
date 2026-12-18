import { expect, test } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import { WAIT_GAME_KEYS, waitGameLabels } from '@/ui/chat/wait-game/labels';
import { gameMessages, newReplies, offerDueAt, type WaitState } from '@/ui/chat/wait-game/offer';
import { CAPACITY, parseShelves } from '@/ui/chat/wait-game/order-sort';

// Когда предлагать игру (план GAME1, раздел 4; решение 0460): живой чат, последнее сообщение от клиента, Тез не
// готовит ответ, игра включена в настройках портала. Срок отсчитывается от сообщения клиента.

test('все языки игр содержат подписи и одинаковые параметры подстановки', () => {
  const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const messages of [ru, uz, en]) {
    const game = messages.client.chat.game;
    const labels = waitGameLabels((key) => game[key as keyof typeof game]);
    expect(labels).toBeDefined();
    for (const key of WAIT_GAME_KEYS) {
      expect(game[key].trim(), key).not.toBe('');
      expect(params(game[key]), key).toEqual(params(ru.client.chat.game[key]));
    }
  }
});

const base: NonNullable<WaitState> = {
  mode: 'live',
  status: 'new',
  aiAnswering: false,
  awaitingSince: '2026-12-12T10:00:00.000Z',
  waitGameAfter: 10,
};

const line = { messageId: 'a', authorType: 'staff', body: 'Заказ найден', createdOn: '2026-12-18T10:00:01.000Z' };
const mine = { ...line, authorType: 'client', messageId: 'b', body: 'Спасибо', isMine: true };
const second = { ...line, authorType: 'support', messageId: 'c', body: 'Уточните адрес' };

test('диалог содержит публичные ответы и свои реплики по порядку, без данных автора, заметок и повторов', () => {
  const messages = gameMessages([
    { ...line, createdOn: new Date(line.createdOn) }, mine, second, second,
    { ...line, messageId: 'd', isAuto: true }, { ...line, messageId: 'e', isInternal: true },
    { ...mine, messageId: 'f', isMine: false }, { ...line, messageId: 'g', authorType: 'system' },
    { ...line, messageId: 'h', authorType: 'ai' }, { ...mine, messageId: 'i', isMine: undefined, mine: true },
  ]);
  expect(messages).toEqual([
    { messageId: 'a', body: line.body, mine: false, createdOn: line.createdOn },
    { messageId: 'b', body: mine.body, mine: true, createdOn: line.createdOn },
    { messageId: 'c', body: second.body, mine: false, createdOn: line.createdOn },
    { messageId: 'i', body: mine.body, mine: true, createdOn: line.createdOn },
  ]);
});

test('новые ответы считаются по идентификаторам с последнего продолжения, свои реплики счётчик не меняют', () => {
  const messages = gameMessages([line, mine, second, { ...second, messageId: 'd' }]);
  expect(newReplies(messages, new Set(['a']))).toEqual({ first: 2, count: 2 });
  expect(newReplies(messages, new Set(['a', 'c', 'd']))).toEqual({ first: -1, count: 0 });
  expect(newReplies(messages.slice(2), new Set(['a', 'c']))).toEqual({ first: 1, count: 1 });
  expect(newReplies([], new Set())).toEqual({ first: -1, count: 0 });
});

test('срок предложения: сообщение клиента плюс порог настройки', () => {
  expect(offerDueAt(base)).toBe(Date.parse('2026-12-12T10:00:10.000Z'));
  expect(offerDueAt({ ...base, waitGameAfter: 30 })).toBe(Date.parse('2026-12-12T10:00:30.000Z'));
});

test('не предлагать: нет чата, обычный режим, закрыт, отвечает Тез, есть ответ, игра выключена', () => {
  expect(offerDueAt(null)).toBeNull();
  expect(offerDueAt({ ...base, mode: 'async' })).toBeNull();
  expect(offerDueAt({ ...base, status: 'closed' })).toBeNull();
  expect(offerDueAt({ ...base, aiAnswering: true })).toBeNull();
  expect(offerDueAt({ ...base, awaitingSince: null })).toBeNull();
  expect(offerDueAt({ ...base, waitGameAfter: null })).toBeNull();
  expect(offerDueAt({ ...base, awaitingSince: 'не дата' })).toBeNull();
});

test('сохранённая партия: принимается только раскладка этой игры', () => {
  const ok = [[0, 1, 2, 3], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [], []];
  expect(parseShelves(ok)).toEqual(ok);
  expect(parseShelves(null)).toBeNull();
  expect(parseShelves(ok.slice(0, 5))).toBeNull();
  // Уровень 2: пять видов на семи полках.
  const level2 = [[0, 1, 2, 3], [4, 0, 1, 2], [3, 4, 0, 1], [2, 3, 4, 0], [1, 2, 3, 4], [], []];
  expect(parseShelves(level2)).toEqual(level2);
  expect(parseShelves([[0, 0, 0, 0, 0], [1, 2, 3], [1, 2, 3], [1, 2, 3], [1, 2, 3], []])).toBeNull();
  expect(parseShelves([[0, 1, 2, 9], [1, 2, 3, 0], [2, 3, 0, 1], [3, 0, 1, 2], [], []])).toBeNull();
  expect(parseShelves([[0, 0, 0, 0], [0, 0, 0, 0], [2, 2, 2, 2], [3, 3, 3, 3], [], []])).toBeNull();
  expect(CAPACITY).toBe(4);
});
