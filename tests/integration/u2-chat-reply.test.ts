import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { loadSlaConfig } from '@/modules/hdr/api';
import { chatReplyMinutes } from '@/modules/hdt/api/chat';
import { liveSlaMinutes } from '@/modules/hdt/core/sla';
import { nextWorkStart } from '@/modules/hdt/sla';

// Веха U2, шаг U2-9, пункт Crisp CR-1 (решение 0389 п.14): строка "Отвечаем в течение ~N мин" в шапке чата. Источник
// числа - срок первого ответа живого чата из настройки портала (обещание, а не замер), только в рабочее время.

const SYSTEM = { type: 'system', job: 'test' } as const;

/** Первый час недели от опорной даты, который календарь считает рабочим (или нерабочим). */
async function hourWhere(working: boolean): Promise<Date> {
  const config = await loadSlaConfig(SYSTEM);
  const start = Date.UTC(2027, 0, 4, 0, 0, 0);
  for (let h = 0; h < 24 * 7; h += 1) {
    const at = new Date(start + h * 3_600_000);
    if ((nextWorkStart(at, config.calendar) === null) === working) return at;
  }
  throw new Error('календарь без такого часа');
}

test('в рабочее время: срок первого ответа живого чата из настройки', async () => {
  const expected = await withActor(SYSTEM, (tx) => liveSlaMinutes(tx));
  expect(await chatReplyMinutes(await hourWhere(true))).toBe(expected);
});

test('вне рабочего времени числа нет: обещание не даём', async () => {
  expect(await chatReplyMinutes(await hourWhere(false))).toBeNull();
});
