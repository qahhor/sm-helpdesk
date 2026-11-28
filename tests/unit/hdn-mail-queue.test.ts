import { expect, test } from 'vitest';
import { formatQueueCursor, parseQueueCursor, queueReason, REASON_MAX } from '@/modules/hdn/mail-queue';

// Очередь писем (FR-ADM-08; план W9, задача 1, решения 2 и 3): ключ листания и причина недоставки.

const ID = '0196f0a2-7c1e-7d3a-9b2c-3f4e5d6a7b8c';

test('ключ листания: туда и обратно без потери микросекунд', () => {
  const key = formatQueueCursor('1764316800123456', ID);
  expect(parseQueueCursor(key)).toEqual({ micros: '1764316800123456', id: ID });
});

test.each([
  ['пусто', undefined],
  ['пустая строка', ''],
  ['мусор', 'abc'],
  ['без идентификатора', '1764316800123456.'],
  ['идентификатор не uuid', '1764316800123456.not-a-uuid'],
  ['отрицательное время', `-1.${ID}`],
  ['слишком длинное время', `12345678901234567890.${ID}`],
  ['разметка', `1.<script>`],
  ['не строка', 42],
])('неверный ключ (%s): первая страница', (_name, value) => {
  expect(parseQueueCursor(value)).toBeNull();
});

test.each([
  ['bounced: Mailbox does not exist', { code: 'bounced', detail: 'Mailbox does not exist' }],
  ['complained', { code: 'complained', detail: '' }],
  ['failed: rejected by provider', { code: 'failed', detail: 'rejected by provider' }],
  ['delayed', { code: 'delayed', detail: '' }],
  ['код 503', { code: 'http', detail: '', status: 503 }],
  ['нет ответа', { code: 'no_response', detail: '' }],
  ['код 50x', { code: null, detail: 'код 50x' }],
  ['bouncedX', { code: null, detail: 'bouncedX' }],
])('причина %s переводится по коду, остальное как есть', (raw, expected) => {
  expect(queueReason(raw)).toEqual(expected);
});

test('нет причины: null', () => {
  expect(queueReason(null)).toBeNull();
  expect(queueReason('')).toBeNull();
});

test('причина обрезается до 200 знаков', () => {
  const long = `bounced: ${'x'.repeat(450)}`;
  const reason = queueReason(long);
  expect(REASON_MAX).toBe(200);
  expect(reason?.code).toBe('bounced');
  expect(reason?.detail).toHaveLength(200);
  expect(queueReason('y'.repeat(300))?.detail).toHaveLength(200);
});

// Решение 2 плана W9: адреса получателя-пользователя на экране нет, а текст отказа сервера получателя его обычно содержит.
test.each([
  ['bounced: 550 5.1.1 <ivan.petrov@client.uz>: Recipient address rejected', 'bounced', '550 5.1.1 <***>: Recipient address rejected'],
  ['failed: to=a.b+c@mail.example.org, cc x@y.uz', 'failed', 'to=***, cc ***'],
  ['Mailbox user@host unavailable', null, 'Mailbox *** unavailable'],
])('адрес почты в причине скрыт: %s', (raw, code, detail) => {
  expect(queueReason(raw)).toEqual({ code, detail });
});
