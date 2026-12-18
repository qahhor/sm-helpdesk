import { expect, it } from 'vitest';
import { previewMessages } from '@/app/[locale]/(agent)/agent/queues/preview-messages';

const client = { type: 'message', authorType: 'client', isInternal: false, body: 'Три склада' } as const;
const reply = { type: 'message', authorType: 'staff', isInternal: false, body: 'Уточняем' } as const;
const note = { ...reply, isInternal: true, body: 'Проверить обмен' };
const event = { type: 'event' } as const;

it('показывает последнее уточнение клиента перед заметкой или ответом, пропускает события', () => {
  const first = { ...client, body: 'Сбой' };
  expect(previewMessages([first, client, event, reply, note, event])).toEqual([client, note]);
  expect(previewMessages([client, reply])).toEqual([client, reply]);
});

it('не повторяет сообщение клиента, когда оно последнее', () => {
  expect(previewMessages([reply, client, event])).toEqual([client]);
});

it('не придумывает реплику клиента за границей загруженной ленты и не считает заметку публичной', () => {
  expect(previewMessages([event])).toEqual([]);
  expect(previewMessages([])).toEqual([]);
  expect(previewMessages([reply, note])).toEqual([note]);
  expect(previewMessages([{ ...client, isInternal: true }, reply])).toEqual([reply]);
});
