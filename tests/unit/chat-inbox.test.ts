import { expect, test } from 'vitest';
import { chatHref, chatLocation, chatRows, nextChat, readChatSource, type ChatRow } from '@/app/[locale]/(agent)/agent/chats/inbox';

const row = (number: number, group: ChatRow['group'], lastAuthor = 'client'): ChatRow => ({
  number, group, lastAuthor, name: 'Клиент ' + number, contact: 'Сотрудник ' + number, title: 'Заказ', preview: 'Остаток ' + number,
  soon: null, since: number * 1000, due: null,
});
const rows = [row(34, 'waiting'), row(11, 'mine', 'staff'), row(44, 'ai'), row(23, 'mine')];

test('в начале ждут сотрудника, затем исходящие и AI. Последняя активность учитывает обе стороны', () => {
  expect(chatRows(rows, chatLocation({})).map((r) => r.number)).toEqual([23, 34, 11, 44]);
  expect(chatRows(rows, chatLocation({ order: 'recent' })).map((r) => r.number)).toEqual([44, 34, 23, 11]);
  expect(rows[0].number).toBe(34);
});

test('поиск внутри группы по номеру, теме, организации и последней реплике', () => {
  for (const q of [' SUP-23 ', '23', 'клиЕНТ 23', 'остАток 23', 'СОТРУДНИК 23']) {
    expect(chatRows(rows, chatLocation({ q, view: 'mine' })).map((r) => r.number)).toEqual([23]);
  }
  expect(chatRows(rows, chatLocation({ q: 'заказ', view: 'waiting' }))).toEqual([rows[0]]);
  expect(chatRows(rows, chatLocation({ q: '23', view: 'waiting' }))).toEqual([]);
});

test('к следующему только внутри отобранных чатов. После последнего возвращаемся в список', () => {
  const location = chatLocation({ view: 'mine', order: 'recent', q: 'Заказ' });
  const path = '/uz' + chatHref(location, 23);
  expect(readChatSource(path)).toEqual(location);
  expect(nextChat(rows, location, 23)).toBe(11);
  expect(nextChat(rows, location, 11)).toBeUndefined();
  expect(chatHref(location)).toMatch(/^\/agent\/chats\?view=mine&order=recent&q=/);
});

test('обычный переход из очереди, чужой путь и неоднозначный источник не включают режим чатов', () => {
  for (const path of ['/ru/agent/tickets/SUP-23?view=mine', '/ru/agent/chats?inbox=chats', '/ru/agent/tickets/SUP-23?inbox=chats&queue=mine', '/ru/agent/tickets/SUP-23?inbox=chats&inbox=bad']) {
    expect(readChatSource(path)).toBeNull();
  }
  expect(chatHref(chatLocation({ view: 'bad', order: 'bad', q: '   ' }))).toBe('/agent/chats');
});

test('нужен ответ включает мои входящие и очередь, исключает AI, служебные события и мои ответы', () => {
  const filter = chatLocation({ view: 'reply', q: 'заказ' });
  expect(chatRows([...rows, row(1, 'waiting', 'system')], filter).map((r) => r.number)).toEqual([23, 34]);
  expect(nextChat(rows, filter, 23)).toBe(34);
  expect(nextChat(rows, filter, 34)).toBeUndefined();
  expect(readChatSource('/ru' + chatHref(filter, 23))).toEqual({ view: 'reply', order: 'waiting', q: 'заказ' });
});

test('слова из разных полей, ё и е, поиск по номеру с решёткой, символы запроса буквальны', () => {
  const item = { ...row(89, 'mine'), contact: 'Семён', title: 'Отчёт по складу', preview: 'Остаток (шт.)' };
  for (const q of ['  склад   СЕМЕН   #89', 'отЧЕТ клиент (шт.)', 'sup 89 ост']) {
    expect(chatRows([item], chatLocation({ q }))).toEqual([item]);
  }
  for (const q of ['клиент запас', '.*', '#90']) {
    expect(chatRows([item], chatLocation({ q }))).toEqual([]);
  }
});
