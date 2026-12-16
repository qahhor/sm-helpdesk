import { expect, test } from 'vitest';
import { splitWhatsAppBody, whatsappBodies } from '@/modules/hdh/adapters/whatsapp';

// Адаптер WhatsApp (веха C5; правки по проверке C5): тело с кнопками и длинный текст режутся без ссылки на портал;
// события другого номера на том же адресе вебхука не берутся.

const link = { text: 'Открыть в портале', url: 'https://hub.smartup.online/ru/tickets/SUP-1042' };

// HDH1, часть Ж (разбор hdh-improve.md, Б3 и Б9; решение 0600): длинный ответ уходит частями, а не обрезается; выбор
// из 4-10 вариантов (до пяти обращений и "Новый вопрос") идёт списком, а не теряет варианты сверх трёх кнопок.
type Body = Record<string, unknown>;
const textOf = (body: Body) => (body.type === 'text' ? (body.text as { body: string }).body : (body.interactive as { body: { text: string } }).body.text);
const len = (text: string) => Array.from(text).length;

test('длинный ответ с кнопками: части по порядку, последняя с кнопками не длиннее 1024, ссылка целиком в конце', () => {
  const bodies = whatsappBodies({ threadExternalId: '998901234567', text: 'я '.repeat(3000), link, buttons: [{ text: 'Помогло', data: 'a:h:1', row: 0 }], idempotencyKey: 'x' });
  expect(bodies.length).toBeGreaterThan(1);
  const last = bodies.at(-1) as Body;
  expect(last.type).toBe('interactive');
  expect(len(textOf(last))).toBeLessThanOrEqual(1024);
  expect(textOf(last).endsWith(`${link.text}: ${link.url}`)).toBe(true);
  for (const body of bodies.slice(0, -1)) expect(len(textOf(body))).toBeLessThanOrEqual(4096);
  // Текст не теряется: части вместе дают исходный ответ.
  expect(bodies.map(textOf).join('').replace(`\n\n${link.text}: ${link.url}`, '')).toBe('я '.repeat(3000));
});

test('длинный текст без кнопок: частями не длиннее 4096, ссылка целиком в последней, цитата только у первой', () => {
  const text = `${'а'.repeat(4000)}\n${'б'.repeat(4000)}\n${'в'.repeat(100)}`;
  const bodies = whatsappBodies({ threadExternalId: '998901234567', text, link, replyToExternalId: 'wamid.1', idempotencyKey: 'x' });
  expect(bodies).toHaveLength(3);
  for (const body of bodies) expect(len(textOf(body))).toBeLessThanOrEqual(4096);
  expect(textOf(bodies.at(-1) as Body).endsWith(link.url)).toBe(true);
  expect(bodies.map((b) => b.context ?? null)).toEqual([{ message_id: 'wamid.1' }, null, null]);
});

test('короткий ответ: одно сообщение, как раньше', () => {
  const bodies = whatsappBodies({ threadExternalId: '998901234567', text: 'Готово', link, idempotencyKey: 'x' });
  expect(bodies).toHaveLength(1);
  expect(textOf(bodies[0] as Body)).toBe(`Готово\n\n${link.text}: ${link.url}`);
});

test('выбор из пяти обращений и "Новый вопрос": список со всеми вариантами, кнопка списка подписана', () => {
  const buttons = [1, 2, 3, 4, 5].map((n) => ({ text: `SUP-104${n}: очень длинная тема обращения`, data: `c:104${n}:anchor`, row: n }));
  buttons.push({ text: 'Новый вопрос', data: 'c:new:anchor', row: 6 });
  const [body] = whatsappBodies({ threadExternalId: '998901234567', text: 'К какому обращению это сообщение?', buttons, menu: 'Выбрать', idempotencyKey: 'x' });
  const interactive = (body as Body).interactive as { type: string; action: { button: string; sections: { rows: { id: string; title: string; description?: string }[] }[] } };
  expect(interactive.type).toBe('list');
  expect(interactive.action.button).toBe('Выбрать');
  const rows = interactive.action.sections.flatMap((x) => x.rows);
  expect(rows.map((r) => r.id)).toEqual(buttons.map((b) => b.data));
  for (const row of rows) expect(len(row.title)).toBeLessThanOrEqual(24);
  // Полная тема видна в описании строки.
  expect(rows[0]?.description).toBe('SUP-1041: очень длинная тема обращения');
});

test('три варианта и меньше: обычные кнопки ответа', () => {
  const buttons = [{ text: 'SUP-1', data: 'c:1', row: 0 }, { text: 'Новый вопрос', data: 'c:new', row: 1 }];
  const [body] = whatsappBodies({ threadExternalId: '998901234567', text: 'Куда?', buttons, menu: 'Выбрать', idempotencyKey: 'x' });
  expect(((body as Body).interactive as { type: string }).type).toBe('button');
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
