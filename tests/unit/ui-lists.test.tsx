import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Списки рабочего места U1-4 (план U1, решения 6, 7 и 10; решение 0303): шаблон ListPage, карточки статусов, состав
// колонок очереди, строка итогов, сортировка в заголовке и отбор очереди в адресе страницы.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const { ListPage } = await import('@/ui/components/ListPage');
const { StatusCounters } = await import('@/ui/components/StatusCounters');
const { TicketRef } = await import('@/ui/components/TicketRef');
const { queueColumns, queueSummary, queueSortHeader } = await import('@/ui/agent/queue-list');
const { hasQueueFilters, queueHref, queueReturnHref, queueTicketHref, readQueueLocation, searchAllHref, ticketQueueLocation } = await import('@/modules/hdt/queue-href');
const { queueInput } = await import('@/modules/hdt/input');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

// --- ListPage ---

test('ListPage: один порядок списка, пустое состояние вместо таблицы, колонка слева и панель справа', () => {
  const out = html(
    <ListPage
      title="Очереди"
      breadcrumbs={[{ label: 'Работа' }, { label: 'Очереди' }]}
      breadcrumbsLabel="Путь"
      action={<button type="button">Новое обращение</button>}
      tabs={<nav>вкладки</nav>}
      notices={<p>сообщение</p>}
      counters={<p>счётчики</p>}
      toolbar={<p>панель</p>}
      pagination={<p>страницы</p>}
      footer={<p>под списком</p>}
      aside={<nav>очереди</nav>}
      preview={<aside>рядом</aside>}
    >
      <table />
    </ListPage>,
  );
  const order = ['Новое обращение', 'вкладки', '<nav>очереди', 'сообщение', 'панель', 'счётчики', '<table', 'страницы', 'под списком', '<aside>рядом'];
  const at = order.map((part) => out.indexOf(part));
  expect(at.every((value) => value >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
  expect(out).toContain('data-list-page=""');
  // Пустой список: пустое состояние в карточке, таблицы нет.
  const empty = html(
    <ListPage title="Организации" empty={<p>пусто</p>}>
      <table />
    </ListPage>,
  );
  expect(empty).toContain('пусто');
  expect(empty).not.toContain('<table');
  expect(empty).toMatch(/rounded-card[^>]*><p>пусто/);
});

// --- StatusCounters ---

test('StatusCounters: число и подпись, выбранная карточка aria-current="true", без адреса карточка не ссылка', () => {
  const out = html(
    <StatusCounters
      label="Обращения по статусам"
      current="new"
      items={[
        { key: 'all', label: 'Все', count: 12, href: '/agent/queues?queue=mine' },
        { key: 'new', label: 'Новое', count: 3, href: '/agent/queues?queue=mine&status=new', tone: 'blue' },
        { key: 'ai', label: 'Очередь AI', count: 0 },
      ]}
    />,
  );
  expect(out).toMatch(/^<div role="group" aria-label="Обращения по статусам"/);
  expect(out).not.toContain('<nav');
  expect(out).toMatch(/href="\/agent\/queues\?queue=mine&amp;status=new" aria-current="true" data-counter="new"/);
  expect(out).not.toMatch(/href="\/agent\/queues\?queue=mine" aria-current/);
  expect(out).toMatch(/data-counter="all"[^>]*><span class="[^"]*text-figure[^"]*">12</);
  expect(out).toMatch(/<div data-counter="ai"/);
  // Тон точкой рядом с подписью, сам статус назван текстом.
  expect(out).toMatch(/aria-hidden="true" class="[^"]*bg-label-blue-fg[^"]*"><\/span>Новое/);
  expect(html(<StatusCounters label="x" items={[]} />)).toBe('');
});

// --- Номер со ссылкой страницы ---

test('TicketRef в строке очереди: свой адрес и атрибуты строки, текст SUP-N', () => {
  const out = html(<TicketRef number={42} href="/agent/tickets/SUP-42?queue=all" attrs={{ 'data-row-link': '', 'data-open': undefined }} />);
  expect(out).toMatch(/^<a href="\/agent\/tickets\/SUP-42\?queue=all"[^>]*data-row-link=""[^>]*>SUP-42<\/a>$/);
  expect(out).not.toContain('data-open');
});

// --- Колонки, итоги, сортировка очереди ---

test('колонки очереди: без пустой колонки предпросмотра; рядом с предпросмотром компактный набор; выбор только у пишущих', () => {
  // План U2, шаг U2-11а (холст, метка М3): приоритет первым, клиент второй строкой под темой, а не колонкой.
  expect(queueColumns({ canWrite: true, compact: false })).toEqual(['select', 'priority', 'number', 'title', 'status', 'sla', 'assignee']);
  expect(queueColumns({ canWrite: false, compact: false })).toEqual(['priority', 'number', 'title', 'status', 'sla', 'assignee']);
  expect(queueColumns({ canWrite: true, compact: true })).toEqual(['select', 'priority', 'number', 'title', 'status', 'sla']);
  // Скрытые сотрудником столбцы (MR12, решение 0509): номер и тема остаются всегда, флажок выбора тоже.
  expect(queueColumns({ canWrite: true, compact: false, hidden: ['assignee', 'sla'] })).toEqual(['select', 'priority', 'number', 'title', 'status']);
  expect(queueColumns({ canWrite: false, compact: true, hidden: ['priority', 'status', 'sla', 'assignee'] })).toEqual(['number', 'title']);
});

test('строка итогов: показано, P1, срок нарушен, без исполнителя', () => {
  const row = (priority: string, slaPhase: string, assigneeId: string | null) => ({ priority, slaPhase, assigneeId }) as never;
  expect(queueSummary([row('p1', 'breached', null), row('p3', 'calm', 'u1'), row('p1', 'soon', 'u2'), row('p4', 'breached', null)])).toEqual({
    shown: 4,
    urgent: 2,
    breached: 2,
    unassigned: 2,
  });
  expect(queueSummary([])).toEqual({ shown: 0, urgent: 0, breached: 0, unassigned: 0 });
});

test('сортировка в заголовке очереди: "Срок" по ближайшему сроку, остальные колонки без сортировки', () => {
  const href = (sort: string) => `/agent/queues?queue=all&sort=${sort}`;
  expect(queueSortHeader('sla', 'sla', href)).toEqual({ href: href('sla'), direction: 'asc' });
  expect(queueSortHeader('sla', 'updated', href)).toEqual({ href: href('sla'), direction: null });
  expect(queueSortHeader('sla', 'client_waiting', href)).toEqual({ href: href('sla'), direction: null });
  expect(queueSortHeader('title', 'sla', href)).toBeUndefined();
  expect(queueSortHeader('assignee', 'sla', href)).toBeUndefined();
});

// --- Отбор очереди в адресе ---

const ASSIGNEE = '01a20ab0-3c68-79e2-a4ae-1a2ec7e60c17';

test('отбор по приоритету, статусу, исполнителю и каналу читается из адреса, неверные значения отбрасываются', () => {
  const read = readQueueLocation({ queue: 'all', priority: 'p1', status: 'in_progress', assignee: ASSIGNEE, channel: 'telegram' });
  expect(read).toMatchObject({ queue: 'all', priority: 'p1', status: 'in_progress', assignee: ASSIGNEE, channel: 'telegram' });
  expect(hasQueueFilters(read)).toBe(true);
  expect(readQueueLocation({ queue: 'all', assignee: 'me' }).assignee).toBe('me');
  expect(readQueueLocation({ queue: 'all', assignee: 'none' }).assignee).toBe('none');
  const bad = readQueueLocation({ queue: 'all', priority: 'p9', status: 'deleted', assignee: 'someone', channel: 'fax' });
  expect(bad).toMatchObject({ priority: undefined, status: undefined, assignee: undefined, channel: undefined });
  expect(hasQueueFilters(bad)).toBe(false);
  // Тег тоже отбор: "Сбросить фильтры" снимает и его.
  expect(hasQueueFilters(readQueueLocation({ queue: 'all', tag: ASSIGNEE }))).toBe(true);
});

test('отбор живёт в своей очереди: листание его сохраняет, переход в другую очередь снимает, ссылка может задать свой', () => {
  const current = { ...readQueueLocation({ queue: 'new', priority: 'p1', channel: 'phone' }) };
  expect(queueHref(current, { page: 2 })).toBe('/agent/queues?queue=new&priority=p1&channel=phone&page=2');
  expect(queueHref(current, { queue: 'l2', q: undefined, page: 1 })).toBe('/agent/queues?queue=l2');
  expect(queueHref(current, { status: 'new', page: 1 })).toBe('/agent/queues?queue=new&priority=p1&status=new&channel=phone');
  expect(queueHref(current, { priority: undefined, channel: undefined, page: 1 })).toBe('/agent/queues?queue=new');
});

test('переход в обращение и обратно, "к следующему" и итог действия сохраняют отбор', () => {
  const current = readQueueLocation({ queue: 'all', sort: 'sla', assignee: 'none', status: 'new' });
  const href = queueTicketHref(145, current, { page: 1 });
  const params = new URL(href, 'https://example.test').searchParams;
  expect(params.get('assignee')).toBe('none');
  expect(queueReturnHref(Object.fromEntries(params))).toBe(queueHref(current, { page: 1 }));
  expect(ticketQueueLocation(`/ru${href}`)).toMatchObject({ queue: 'all', assignee: 'none', status: 'new' });
});

test('поиск во всех обращениях не уводит из очереди с отбором', () => {
  expect(searchAllHref(readQueueLocation({ queue: 'new', q: 'склад' }))).toBe('/agent/queues?queue=all&q=%D1%81%D0%BA%D0%BB%D0%B0%D0%B4&from=new');
  expect(searchAllHref(readQueueLocation({ queue: 'new', q: 'склад', priority: 'p2' }))).toBeNull();
});

test('схема входа очереди: отбор только из перечней, исполнитель "me", "none" или идентификатор', () => {
  expect(queueInput.safeParse({ queue: 'all', priority: 'p2', status: 'waiting_customer', assignee: ASSIGNEE, channel: 'chat' }).success).toBe(true);
  expect(queueInput.safeParse({ assignee: 'me' }).success).toBe(true);
  expect(queueInput.safeParse({ assignee: 'none' }).success).toBe(true);
  for (const bad of [{ priority: 'p0' }, { status: 'open' }, { assignee: 'admin' }, { assignee: `${ASSIGNEE}'` }, { channel: 'fax' }]) expect(queueInput.safeParse(bad).success).toBe(false);
});
