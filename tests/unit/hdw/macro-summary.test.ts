import { expect, test } from 'vitest';
import { macroMenuItem } from '@/modules/hdw/macro-summary';
import type { MacroAction } from '@/modules/hdw/macro-schema';

// Пункт меню макросов на странице обращения (HDW1, Б5 и У6): виды действий для сводки второй строкой и признак
// "спросить подтверждение" у макроса, который закрывает обращение или передаёт его на другую линию.

const item = (actions: MacroAction[]) => macroMenuItem({ macroId: '019a0000-0000-7000-8000-000000000001', name: 'Макрос', actions });

test('сводка: виды действий по порядку без повторов, "исполнитель я" как назначение', () => {
  expect(
    item([
      { action: 'set_status', status: 'waiting_customer' },
      { action: 'add_tag', tagId: '019a0000-0000-7000-8000-00000000000a' },
      { action: 'add_tag', tagId: '019a0000-0000-7000-8000-00000000000b' },
      { action: 'assign_me' },
    ]).actions,
  ).toEqual(['set_status', 'add_tag', 'assign']);
});

test('закрытие и смена линии спрашивают подтверждение, остальное нет', () => {
  expect(item([{ action: 'set_status', status: 'closed' }]).confirm).toBe('close');
  expect(item([{ action: 'set_queue', queue: 'l2' }]).confirm).toBe('queue');
  // Оба сразу: сначала называется закрытие, оно заметнее для клиента.
  expect(item([{ action: 'set_queue', queue: 'l1' }, { action: 'set_status', status: 'closed' }]).confirm).toBe('close');
  expect(item([{ action: 'set_status', status: 'in_progress' }, { action: 'add_note', text: 'Заметка' }]).confirm).toBeNull();
});
