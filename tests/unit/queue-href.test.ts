import { describe, expect, test } from 'vitest';
import { defaultQueueSort, hasQueueFilters, QUEUE_FILTERS, queueActionHref, queueHref, queueReturnHref, queueTicketHref, readQueueLocation, SAVED_QUERY_KEYS, savedQueueHref, searchAllHref, triageTicketHref } from '@/modules/hdt/queue-href';

// Ссылки страницы очередей (итоговая проверка волны 1, замечание F2). У очереди "Все" своя сортировка по умолчанию
// (по последнему изменению), у остальных по сроку: ссылка не должна терять выбранную сортировку и не должна
// переносить чужую сортировку по умолчанию в рабочую очередь.

test('диалоги сохраняют очередь, поиск, приоритет и страницу при переключении, ответе и возврате', () => {
  const location = readQueueLocation({ queue: 'mine', priority: 'p1', q: 'склад', page: '3', view: 'dialogs' });
  const href = queueTicketHref(12, location, location);
  const next = queueActionHref('/ru/agent/tickets/SUP-17?queue=new', '/ru' + href);
  const params = Object.fromEntries(new URL(next, 'https://example.test').searchParams);
  expect(params).toMatchObject({ view: 'dialogs', queue: 'mine', priority: 'p1', q: 'склад', page: '3' });
  expect(queueReturnHref(params)).toBe(queueHref(location, location));
  expect(queueHref(location, { queue: 'new' })).toContain('view=dialogs');
  expect(queueHref({ ...location, dialogs: undefined }, location)).not.toContain('view=');
});

test('режим диалогов включается только явно и не входит в сохранённые фильтры', () => {
  for (const view of [undefined, 'table', 'other', ['dialogs', 'dialogs']]) {
    const location = readQueueLocation({ view });
    expect(queueHref(location, {})).toBe('/agent/queues?queue=new');
  }
  expect(SAVED_QUERY_KEYS).not.toContain('view');
  expect(queueActionHref('/ru/agent/queues?view=dialogs', '/ru/agent/tickets/SUP-12?queue=mine')).not.toContain('view=');
});

test('сортировка по умолчанию: "Все" по последнему изменению, остальные по сроку', () => {
  expect(defaultQueueSort('all')).toBe('updated');
  expect(defaultQueueSort('new')).toBe('sla');
  expect(defaultQueueSort('mine')).toBe('sla');
});

test('следующая страница "Все" с выбранной сортировкой по сроку сохраняет её', () => {
  const current = { queue: 'all', sort: 'sla', sortChosen: true } as const;
  expect(queueHref(current, { page: 2 })).toBe('/agent/queues?queue=all&sort=sla&page=2');
  expect(queueHref(current, {})).toBe('/agent/queues?queue=all&sort=sla');
});

test('сортировка по умолчанию в адрес не пишется', () => {
  expect(queueHref({ queue: 'all', sort: 'updated', sortChosen: false }, { page: 3 })).toBe('/agent/queues?queue=all&page=3');
  expect(queueHref({ queue: 'new', sort: 'sla', sortChosen: false }, { page: 2 })).toBe('/agent/queues?queue=new&page=2');
});

test('переход из "Все" в рабочую очередь не переносит сортировку по умолчанию', () => {
  const fromAll = { queue: 'all', sort: 'updated', sortChosen: false, q: 'счёт' } as const;
  expect(queueHref(fromAll, { queue: 'new', q: undefined, page: 1 })).toBe('/agent/queues?queue=new');
  // И обратно: из "Новых" по сроку в "Все" по её умолчанию.
  expect(queueHref({ queue: 'new', sort: 'sla', sortChosen: false }, { queue: 'all', q: undefined, page: 1 })).toBe('/agent/queues?queue=all');
});

test('сортировка, выбранная сотрудником, переносится в другую очередь', () => {
  const chosen = { queue: 'new', sort: 'client_waiting', sortChosen: true } as const;
  expect(queueHref(chosen, { queue: 'l2', q: undefined, page: 1 })).toBe('/agent/queues?queue=l2&sort=client_waiting');
  expect(queueHref({ queue: 'new', sort: 'sla', sortChosen: true }, { queue: 'all', q: undefined, page: 1 })).toBe('/agent/queues?queue=all&sort=sla');
});

test('сохранённый фильтр открывается со своей сортировкой, поиск сохраняется при листании', () => {
  const current = { queue: 'new', sort: 'sla', sortChosen: false } as const;
  expect(queueHref(current, { queue: 'all', sort: 'sla', q: 'ИНН 123', page: 1 })).toBe('/agent/queues?queue=all&sort=sla&q=%D0%98%D0%9D%D0%9D+123');
  expect(queueHref({ ...current, q: 'склад' }, { page: 2 })).toBe('/agent/queues?queue=new&q=%D1%81%D0%BA%D0%BB%D0%B0%D0%B4&page=2');
});

test('листание по ключу: ссылка "Дальше" несёт ключ вместо номера страницы, смена очереди или поиска ключ сбрасывает', () => {
  const all = { queue: 'all', sort: 'updated', sortChosen: false } as const;
  const key = '2026-11-24T10:00:00.123456Z_01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';
  expect(queueHref(all, { after: key })).toBe(`/agent/queues?queue=all&after=${encodeURIComponent(key)}`);
  // Ключ и номер страницы вместе не пишутся: ключ важнее.
  expect(queueHref(all, { after: key, page: 7 })).toBe(`/agent/queues?queue=all&after=${encodeURIComponent(key)}`);
  expect(queueHref(all, { queue: 'new', q: undefined, page: 1 })).toBe('/agent/queues?queue=new');
  expect(queueHref(all, { page: 1 })).toBe('/agent/queues?queue=all');
});

test('переход в обращение и назад сохраняет фильтр и страницу очереди', () => {
  const tag = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';
  const current = { queue: 'all', sort: 'sla', sortChosen: true, q: 'ИНН & склад', tag } as const;
  const href = queueTicketHref(145, current, { page: 3 });
  const params = new URL(href, 'https://example.test').searchParams;
  expect(href.startsWith('/agent/tickets/SUP-145?')).toBe(true);
  expect(queueReturnHref(Object.fromEntries(params))).toBe(queueHref(current, { page: 3 }));
});

test('возврат пропускает недопустимые и посторонние параметры', () => {
  expect(queueReturnHref({ queue: '//example.test' })).toBe('/agent/queues');
  const search = { queue: 'all', tag: 'bad', sort: 'invalid', after: 'bad', open: '12', page: '1.5' };
  expect(queueReturnHref(search)).toBe('/agent/queues?queue=all');
  expect(queueReturnHref({ queue: 'l2', sort: 'sla', q: ['one', 'two'] })).toBe('/agent/queues?queue=l2');
});

test('результат действия сохраняет очередь, сортировку, поиск, тег и листание', () => {
  const tag = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';
  const cursor = `2026-11-24T10:00:00.123456Z_${tag}`;
  const source = `/ru/agent/tickets/SUP-145?queue=all&sort=updated&q=shop&tag=${tag}&after=${encodeURIComponent(cursor)}&done=old&shown=100&next=//example.test`;
  for (const target of ['/ru/agent/tickets/SUP-145?done=status', '/ru/agent/tickets/SUP-146', '/ru/agent/queues?done=queue_done']) {
    const actual = new URL(queueActionHref(target, source), 'https://example.test');
    const expected = new URL(target, 'https://example.test');
    expect(actual.pathname).toBe(expected.pathname);
    expect(Object.fromEntries(actual.searchParams)).toEqual({ queue: 'all', sort: 'updated', q: 'shop', tag, after: cursor, ...Object.fromEntries(expected.searchParams) });
  }
});

test('действие не переносит контекст с другого экрана или в редактор решения', () => {
  const target = '/ru/agent/tickets/SUP-145?error=invalid_input';
  const editor = '/ru/agent/solutions/52?done=from_ticket';
  expect(queueActionHref(target, '/ru/agent/settings?queue=all')).toBe(target);
  expect(queueActionHref(target, '/ru/agent/tickets/SUP-145?queue=all&queue=l2')).toBe(target);
  expect(queueActionHref(editor, '/ru/agent/tickets/SUP-145?queue=all')).toBe(editor);
});

test('поиск без результата в рабочей очереди продолжается во всех обращениях (FR-AG-10; аудит 06.12.2026, Р-1)', () => {
  expect(searchAllHref({ queue: 'new', sort: 'sla', sortChosen: false, q: 'SUP-1042' })).toBe('/agent/queues?queue=all&q=SUP-1042&from=new');
  // Форма поиска отправляет сортировку всегда: сортировка по умолчанию рабочей очереди в "Все" не уезжает (П8).
  expect(searchAllHref({ queue: 'new', sort: 'sla', sortChosen: true, q: 'SUP-1042' })).toBe('/agent/queues?queue=all&q=SUP-1042&from=new');
  // Выбранная сортировка сохраняется, фильтр по тегу рабочей очереди снимается.
  expect(searchAllHref({ queue: 'mine', sort: 'client_waiting', sortChosen: true, q: 'склад', tag: '0192d2a4-0000-7000-8000-000000000001' })).toBe(
    '/agent/queues?queue=all&sort=client_waiting&q=%D1%81%D0%BA%D0%BB%D0%B0%D0%B4&from=mine',
  );
  // В очереди "Все" и без запроса продолжать некуда.
  expect(searchAllHref({ queue: 'all', sort: 'updated', sortChosen: false, q: 'SUP-1042' })).toBeNull();
  expect(searchAllHref({ queue: 'new', sort: 'sla', sortChosen: false })).toBeNull();
});

// --- UX8-б, Р-9: организация в отборе и сохранённый список с тегом и организацией (план UX8, решение 4) ---

const ORG = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';
const TAG = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c18';

test('отбор по организации читается из адреса, неверное значение отбрасывается, это отбор для "Сбросить фильтры"', () => {
  const read = readQueueLocation({ queue: 'new', org: ORG });
  expect(read.org).toBe(ORG);
  expect(hasQueueFilters(read)).toBe(true);
  expect(readQueueLocation({ queue: 'new', org: 'acme' }).org).toBeUndefined();
  expect(readQueueLocation({ queue: 'new', org: [ORG, ORG] }).org).toBeUndefined();
  expect(QUEUE_FILTERS).toContain('org');
});

test('организация живёт в своей очереди, как остальной отбор: листание сохраняет, другая очередь снимает', () => {
  const current = readQueueLocation({ queue: 'new', org: ORG });
  expect(queueHref(current, { page: 2 })).toBe(`/agent/queues?queue=new&org=${ORG}&page=2`);
  expect(queueHref(current, { queue: 'l2', q: undefined, page: 1 })).toBe('/agent/queues?queue=l2');
  expect(queueHref(current, { org: undefined, page: 1 })).toBe('/agent/queues?queue=new');
  // С отбором по организации пустой поиск не уводит в "Все": там отбор пропал бы (решение 0303).
  expect(searchAllHref({ ...current, q: 'склад' })).toBeNull();
});

test('сохранённый список открывается с тегом и организацией; старая запись без них читается как прежде', () => {
  const current = readQueueLocation({ queue: 'new' });
  expect(savedQueueHref(current, { queue: 'all', sort: 'sla', q: 'склад', tag: TAG, org: ORG, priority: 'p1' })).toBe(
    `/agent/queues?queue=all&sort=sla&q=%D1%81%D0%BA%D0%BB%D0%B0%D0%B4&tag=${TAG}&priority=p1&org=${ORG}`,
  );
  expect(savedQueueHref(current, { queue: 'mine', sort: 'sla' })).toBe('/agent/queues?queue=mine');
  // Неверные значения в старой записи не применяются, неизвестная очередь открывается как "Все".
  expect(savedQueueHref(current, { queue: 'gone', tag: 'bad', org: 'bad' })).toBe('/agent/queues?queue=all');
  // Отбор текущего адреса в сохранённый список не протекает.
  expect(savedQueueHref(readQueueLocation({ queue: 'all', org: ORG, tag: TAG }), { queue: 'all' })).toBe('/agent/queues?queue=all');
});

test('поля сохранённого списка: очередь, сортировка, поиск, тег и весь отбор', () => {
  expect([...SAVED_QUERY_KEYS]).toEqual(['queue', 'sort', 'q', 'tag', 'priority', 'status', 'assignee', 'channel', 'org']);
});

describe('triageTicketHref (CR-9, решение 0529)', () => {
  test('адрес обращения из очереди с отметкой разбора; отбор и сортировка сохраняются', () => {
    const location = readQueueLocation({ queue: 'new', sort: 'updated', priority: 'p1' });
    const href = triageTicketHref(42, location);
    expect(href.startsWith('/agent/tickets/SUP-42?')).toBe(true);
    const query = new URLSearchParams(href.split('?')[1]);
    expect(query.get('queue')).toBe('new');
    expect(query.get('sort')).toBe('updated');
    expect(query.get('priority')).toBe('p1');
    expect(query.get('triage')).toBe('1');
  });
  test('действие на странице разбора сохраняет отметку в адресе следующего обращения', () => {
    const source = '/ru/agent/tickets/SUP-42?queue=new&sort=updated&triage=1';
    const href = queueActionHref('/ru/agent/tickets/SUP-43?queue=new&triage=1', source);
    expect(new URLSearchParams(href.split('?')[1]).get('triage')).toBe('1');
  });
});
