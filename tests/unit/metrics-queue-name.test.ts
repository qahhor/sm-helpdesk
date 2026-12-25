import { createTranslator } from 'next-intl';
import { describe, expect, test } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import { queueName } from '@/app/[locale]/(agent)/agent/metrics/_view/parts';
import { QUEUES } from '@/modules/hdt/pref';

// "Сроки по линиям" и "Взято в работу в срок": срез идёт по очереди обращения, в таблице стоит её название, а не код.

const messages = { ru, uz, en };

describe.each(['ru', 'uz', 'en'] as const)('название линии в показателях, %s', (locale) => {
  const t = createTranslator({ locale, messages: messages[locale], namespace: 'agent' }) as unknown as Parameters<typeof queueName>[0];

  test.each(QUEUES)('очередь %s названа так же, как в обращении', (queue) => {
    expect(queueName(t, queue)).toBe(messages[locale].agent.ticket.lines[queue]);
  });

  test('неизвестная очередь видна кодом, пустая пустой строкой', () => {
    expect(queueName(t, 'l9')).toBe('l9');
    expect(queueName(t, null)).toBe('');
  });
});
