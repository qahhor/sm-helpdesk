import { expect, test } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';
import { ticketAiError } from '@/app/[locale]/(agent)/agent/tickets/[number]/ai-errors';

// HDA2, У7 (решение 0568): действия Теза на странице обращения называют причину отказа своими словами. Организация без
// AI-обработки не "роль не позволяет", а уже отмеченный ответ не "обращение изменилось".

test('коды модуля hda становятся кодами ошибок страницы обращения', () => {
  expect(ticketAiError('forbidden')).toBe('forbidden');
  expect(ticketAiError('ai_disabled')).toBe('ai_disabled');
  expect(ticketAiError('conflict')).toBe('already_flagged');
  expect(ticketAiError('not_found')).toBe('invalid_input');
  expect(ticketAiError('invalid_input')).toBe('invalid_input');
});

test('у каждого кода есть текст в ticket.controls.errors на трёх языках', () => {
  for (const messages of [ru, en, uz]) {
    const errors = messages.agent.ticket.controls.errors as Record<string, string>;
    for (const code of ['forbidden', 'ai_disabled', 'already_flagged', 'invalid_input']) expect(errors[code], code).toEqual(expect.any(String));
  }
});
