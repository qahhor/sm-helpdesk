import { expect, test } from 'vitest';
import { splitWhatsAppBody, whatsappBody } from '@/modules/hdh/adapters/whatsapp';

// Адаптер WhatsApp (веха C5; правки по проверке C5): тело с кнопками и длинный текст режутся без ссылки на портал;
// события другого номера на том же адресе вебхука не берутся.

const link = { text: 'Открыть в портале', url: 'https://hub.smartup.online/ru/tickets/SUP-1042' };

test('длинный ответ с кнопками: тело не длиннее 1024 знаков, ссылка на портал целиком в конце', () => {
  const body = whatsappBody({ threadExternalId: '998901234567', text: 'я'.repeat(3000), link, buttons: [{ text: 'Помогло', data: 'a:h:1', row: 0 }], idempotencyKey: 'x' });
  const text = (body.interactive as { body: { text: string } }).body.text;
  expect(Array.from(text).length).toBeLessThanOrEqual(1024);
  expect(text.endsWith(`${link.text}: ${link.url}`)).toBe(true);
});

test('длинный текст без кнопок: не длиннее 4096 знаков, ссылка целиком', () => {
  const body = whatsappBody({ threadExternalId: '998901234567', text: 'я'.repeat(5000), link, idempotencyKey: 'x' });
  const text = (body.text as { body: string }).body;
  expect(Array.from(text).length).toBeLessThanOrEqual(4096);
  expect(text.endsWith(link.url)).toBe(true);
});

test('события чужого номера и тело без настроенного номера не берутся', () => {
  const raw = (phoneNumberId: string) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ from: '998901234567', id: 'wamid.1', timestamp: '1765000000', type: 'text', text: { body: 'Привет' } }] } }] }],
  });
  expect(splitWhatsAppBody(raw('100200300400'), '100200300400')).toHaveLength(1);
  expect(splitWhatsAppBody(raw('555000111222'), '100200300400')).toHaveLength(0);
  expect(splitWhatsAppBody(raw('100200300400'), null)).toHaveLength(0);
});
