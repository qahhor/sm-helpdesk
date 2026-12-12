import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Основы дизайн-системы U1-1 (план U1, решение 7; решение 0298): логика и доступная разметка общих компонентов.
// Ссылка портала читает язык из адреса через хуки Next.js: в модульных тестах она обычная ссылка.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const { formatTicketRef, ticketPath, TICKET_PREFIX } = await import('@/lib/ticket-ref');
const { formatNumber } = await import('@/modules/hdt/util');
const { priorityText, PRIORITY_TONE, ticketStatusTone } = await import('@/ui/ticket-status');
const { parseSort, sortParamFor, ariaSort } = await import('@/ui/components/table-sort');
const { paginationItems } = await import('@/ui/components/pagination-items');
const { PageTitle, SectionTitle, Eyebrow } = await import('@/ui/components/typography');
const { PageHeader } = await import('@/ui/components/PageHeader');
const { Tabs } = await import('@/ui/components/Tabs');
const { SectionNav, currentNavItem } = await import('@/ui/components/SectionNav');
const { SettingsLayout } = await import('@/ui/components/SettingsLayout');
const { FilterChips } = await import('@/ui/components/FilterChips');
const { Table, THead, Th, Tr, Td, TableFrame } = await import('@/ui/components/DataTable');
const { Pagination } = await import('@/ui/components/Pagination');
const { ListToolbar } = await import('@/ui/components/ListToolbar');
const { TicketRef } = await import('@/ui/components/TicketRef');
const { PriorityBadge } = await import('@/ui/components/PriorityBadge');
const { TicketStatusLabel } = await import('@/ui/components/TicketStatusLabel');
const { InfoList } = await import('@/ui/components/InfoList');
const { SectionCard } = await import('@/ui/components/SectionCard');
const { TextLink } = await import('@/ui/components/TextLink');
const { ConfirmDialog } = await import('@/ui/components/ConfirmDialog');
const { SaveBar } = await import('@/ui/components/SaveBar');
const { EmptyState } = await import('@/ui/components/EmptyState');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

// --- Номер, приоритет, статус ---

test('номер обращения собирается в одном месте, модуль обращений использует тот же помощник', () => {
  expect(TICKET_PREFIX).toBe('SUP-');
  expect(formatTicketRef(1042)).toBe('SUP-1042');
  expect(formatNumber(7)).toBe(formatTicketRef(7));
  expect(ticketPath(1042, 'agent')).toBe('/agent/tickets/SUP-1042');
  expect(ticketPath(1042, 'client')).toBe('/tickets/SUP-1042');
});

test('приоритет пишется P1-P4, тон только у P1 и P2', () => {
  expect(['p1', 'p2', 'p3', 'p4'].map(priorityText)).toEqual(['P1', 'P2', 'P3', 'P4']);
  expect(PRIORITY_TONE).toEqual({ p1: 'danger', p2: 'orange', p3: 'gray', p4: 'gray' });
  const p1 = html(<PriorityBadge priority="p1" />);
  expect(p1).toContain('>P1<');
  expect(p1).toContain('data-priority="p1"');
  expect(p1).toContain('text-destructive-on-bg');
  // Неизвестное значение не роняет страницу: серая метка с текстом как есть.
  expect(html(<PriorityBadge priority="urgent" />)).toContain('>URGENT<');
});

test('статус обращения: тон из ticket-status.ts, текст от вызывающего, неизвестный статус серый', () => {
  expect(ticketStatusTone('new')).toBe('green');
  expect(ticketStatusTone('waiting_customer')).toBe('purple');
  expect(ticketStatusTone('nonsense')).toBe('gray');
  const label = html(<TicketStatusLabel status="resolved" label="Решено" />);
  expect(label).toContain('data-status="resolved"');
  expect(label).toContain('text-label-teal-fg');
  expect(label).toContain('>Решено<');
});

test('TicketRef: ссылка с префиксом, адрес по зоне, копирование по желанию', () => {
  const agent = html(<TicketRef number={1042} />);
  expect(agent).toContain('href="/agent/tickets/SUP-1042"');
  expect(agent).toContain('>SUP-1042<');
  expect(html(<TicketRef number={5} zone="client" />)).toContain('href="/tickets/SUP-5"');
  expect(html(<TicketRef number={5} link={false} />)).not.toContain('<a');
  expect(html(<TicketRef number={5} copy={{ label: 'Скопировать номер', copied: 'Скопировано' }} />)).toContain('aria-label="Скопировать номер"');
});

test('TicketRef внутри текста подчёркнут всегда, отдельный только при наведении (WCAG 1.4.1, axe link-in-text-block)', () => {
  const classes = (out: string) => (out.match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
  const standalone = classes(html(<TicketRef number={5} />));
  expect(standalone).toContain('hover:underline');
  expect(standalone).not.toContain('underline');
  expect(classes(html(<TicketRef number={5} variant="inline" />))).toEqual(expect.arrayContaining(['text-link', 'underline']));
});

test('номер обращения в строке с текстом (заголовок "SUP-N тема", перечисление) передаёт variant="inline"', () => {
  // Проверка 08.12.2026: в панели "Неопознанные" номер в заголовке рядом с темой отличался только цветом, axe нашёл
  // link-in-text-block. Те же места: обращение в карточке каналов организации, звонок через точку, номера через запятую в журнале вызовов агента.
  const files = [
    'src/app/[locale]/(agent)/agent/queues/unidentified/BindPanel.tsx',
    'src/app/[locale]/(agent)/agent/organizations/[orgId]/OrgChannels.tsx',
    'src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx',
  ];
  for (const file of files) {
    const refs = [...readFileSync(join(process.cwd(), file), 'utf8').matchAll(/<TicketRef\b[^>]*>/g)].map((m) => m[0]);
    expect(refs.length, file).toBeGreaterThan(0);
    for (const ref of refs) expect(ref, file).toContain('variant="inline"');
  }
});

// --- Шкала заголовков ---

test('шкала заголовков: классы токенов и уровень заголовка параметром', () => {
  expect(html(<PageTitle>Очереди</PageTitle>)).toMatch(/^<h1 class="[^"]*text-page-title/);
  expect(html(<PageTitle as="h2">Предпросмотр</PageTitle>)).toMatch(/^<h2 /);
  expect(html(<SectionTitle>Сроки</SectionTitle>)).toMatch(/^<h2 class="[^"]*text-section-title/);
  expect(html(<SectionTitle as="h3" size="sub">Клиент</SectionTitle>)).toMatch(/^<h3 class="[^"]*text-subsection-title/);
  expect(html(<Eyebrow>Работа</Eyebrow>)).toMatch(/^<p class="[^"]*text-caption/);
});

test('PageHeader: путь "Группа / Раздел / Объект", последний отрезок текущий, действия справа', () => {
  const out = html(
    <PageHeader
      title="SUP-1042"
      breadcrumbs={[{ label: 'Работа' }, { label: 'Очереди', href: '/agent/queues' }, { label: 'SUP-1042' }]}
      breadcrumbsLabel="Путь"
      action={<button type="button">Взять себе</button>}
    />,
  );
  expect(out).toContain('aria-label="Путь"');
  // Группа без страницы: текст, не ссылка.
  expect(out).toContain('<span>Работа</span>');
  expect(out).toContain('href="/agent/queues"');
  expect(out).toContain('aria-current="page">SUP-1042</span>');
  expect((out.match(/aria-hidden="true">\/</g) ?? []).length).toBe(2);
  expect(out).toContain('text-page-title');
  expect(out).toContain('Взять себе');
});

test('PageHeader: кнопки не зависят от длины заголовка (план TQ1, задача Б; решение 0390)', () => {
  // Заголовок растёт и переносится сам (основа 20rem), блок кнопок не сжимается: при любой длине темы и до загрузки
  // шрифта кнопки стоят справа от заголовка на ноутбуке и под ним на телефоне, а не перескакивают между строками.
  const out = html(<PageHeader title="SUP-1042 Длинная тема обращения" action={<button type="button">Взять себе</button>} />);
  const title = /<h1 class="([^"]*)"/.exec(out)?.[1] ?? '';
  expect(title.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'basis-80', 'min-w-0']));
  expect(out).toMatch(/<div class="[^"]*\bshrink-0\b[^"]*"><button type="button">Взять себе/);
});

test('TableFrame: скрытые подписи остаются внутри прокрутки таблицы (план TQ1, задача Г)', () => {
  // sr-only (absolute) в шапке таблицы без relative у рамки раздвигал страницу очередей до 429 px на телефоне.
  const out = html(
    <TableFrame label="Очередь">
      <Table>
        <tbody />
      </Table>
    </TableFrame>,
  );
  expect(/<div role="region" [^>]*class="([^"]*)"/.exec(out)?.[1]?.split(' ')).toContain('relative');
});

test('PageHeader без пути показывает только заголовок', () => {
  const out = html(<PageHeader title="Показатели" />);
  expect(out).not.toContain('<nav');
  expect(out).toContain('>Показатели</h1>');
});

// --- Вкладки, колонка раздела, быстрые фильтры ---

const tabs = [
  { key: 'details', href: '/agent/organizations/o1', label: 'Сведения' },
  { key: 'channels', href: '/agent/organizations/o1?tab=channels', label: 'Все каналы', count: 3 },
];

test('Tabs: текущая вкладка с aria-current, остальные без, счётчик рядом с подписью', () => {
  const out = html(<Tabs label="Вкладки карточки" items={tabs} current="channels" />);
  expect(out).toContain('<nav aria-label="Вкладки карточки"');
  expect(out).toMatch(/href="\/agent\/organizations\/o1\?tab=channels"[^>]*aria-current="page"[^>]*data-tab="channels"/);
  expect(out).not.toMatch(/data-tab="details"[^>]*aria-current/);
  expect(out).not.toMatch(/aria-current="page"[^>]*data-tab="details"/);
  expect(out).toContain('>3<');
});

test('Tabs без текущей вкладки не отмечает ни одну, одна вкладка не показывается', () => {
  expect(html(<Tabs label="x" items={tabs} current={null} />)).not.toContain('aria-current');
  expect(html(<Tabs label="x" items={tabs.slice(0, 1)} current="details" />)).toBe('');
});

const groups = [
  { key: 'team', title: 'Команда', items: [{ key: 'staff', href: '/agent/settings/staff', label: 'Сотрудники' }] },
  { key: 'tickets', title: 'Обращения', items: [{ key: 'sla', href: '/agent/settings/sla', label: 'Сроки' }, { key: 'tags', href: '/agent/settings/tags', label: 'Теги' }] },
];

test('SectionNav: группы с заголовками, отметка текущего, выпадающий список без скриптов ниже 1024 px', () => {
  expect(currentNavItem(groups, 'tags')?.label).toBe('Теги');
  expect(currentNavItem(groups, null)).toBeNull();
  const out = html(
    <SectionNav label="Разделы настроек" menuLabel="Раздел: Теги" groups={groups} current="tags">
      <p>содержимое</p>
    </SectionNav>,
  );
  // Две области навигации: список для узкого экрана и колонка для широкого. Обе подписаны.
  expect((out.match(/<nav aria-label="Разделы настроек"/g) ?? []).length).toBe(2);
  expect(out).toContain('<details');
  expect(out).toContain('Раздел: Теги');
  expect((out.match(/aria-current="page"/g) ?? []).length).toBe(2);
  expect(out).toMatch(/aria-labelledby="[^"]+"/);
  expect(out).toContain('>Команда<');
  expect(out).toContain('w-section-nav');
  expect(out).toContain('<p>содержимое</p>');
});

test('SettingsLayout построен на SectionNav: группа без заголовка работает как раньше (группы с U1-5)', () => {
  const out = html(
    <SettingsLayout label="Разделы" menuLabel="Настройки" current="sla" groups={[{ key: 'settings', items: [{ key: 'sla', href: '/agent/settings/sla', label: 'Сроки' }] }]}>
      <p>форма</p>
    </SettingsLayout>,
  );
  expect(out).toContain('w-section-nav');
  expect(out).toMatch(/href="\/agent\/settings\/sla"[^>]*aria-current="page"/);
  expect(out).not.toContain('aria-labelledby');
});

test('FilterChips: быстрые фильтры, выбранный отмечен aria-current="true", не навигация', () => {
  const out = html(
    <FilterChips
      label="Статус"
      current="open"
      items={[
        { key: 'all', href: '/agent/calls', label: 'Все' },
        { key: 'open', href: '/agent/calls?f=open', label: 'Открытые', count: 4 },
      ]}
    />,
  );
  expect(out).toMatch(/^<div role="group" aria-label="Статус"/);
  expect(out).not.toContain('<nav');
  expect(out).toMatch(/href="\/agent\/calls\?f=open"[^>]*aria-current="true"/);
  expect(out).not.toMatch(/href="\/agent\/calls"[^>]*aria-current/);
});

// --- Таблица, сортировка, страницы, панель списка ---

test('сортировка: значение параметра "колонка" или "-колонка", повторное нажатие меняет направление', () => {
  expect(parseSort('created')).toEqual({ column: 'created', direction: 'asc' });
  expect(parseSort('-created')).toEqual({ column: 'created', direction: 'desc' });
  expect(parseSort(undefined)).toBeNull();
  expect(parseSort('')).toBeNull();
  expect(sortParamFor(null, 'created')).toBe('created');
  expect(sortParamFor('created', 'created')).toBe('-created');
  expect(sortParamFor('-created', 'created')).toBe('created');
  expect(sortParamFor('-created', 'title')).toBe('title');
  // Колонка, которая по смыслу сортируется сначала по убыванию (даты): первое нажатие даёт убывание.
  expect(sortParamFor(null, 'created', 'desc')).toBe('-created');
  expect(ariaSort('-created', 'created')).toBe('descending');
  expect(ariaSort('created', 'created')).toBe('ascending');
  expect(ariaSort('created', 'title')).toBe('none');
});

test('DataTable: подложка шапки, сортировка ссылкой с aria-sort, выбранная строка, рамка с прокруткой', () => {
  const out = html(
    <TableFrame label="Очередь">
      <Table>
        <THead>
          <tr>
            <Th sort={{ href: '/agent/queues?sort=-created', direction: 'asc' }}>Создано</Th>
            <Th sort={{ href: '/agent/queues?sort=title', direction: null }}>Тема</Th>
            <Th>Клиент</Th>
          </tr>
        </THead>
        <tbody>
          <Tr selected>
            <Td>1</Td>
          </Tr>
          <Tr>
            <Td>2</Td>
          </Tr>
        </tbody>
      </Table>
    </TableFrame>,
  );
  expect(out).toMatch(/^<div role="region" aria-label="Очередь" tabindex="0"[^>]*overflow-x-auto/);
  expect(out).toMatch(/<thead class="[^"]*bg-card-soft/);
  expect(out).toMatch(/<th scope="col" aria-sort="ascending"[^>]*><a href="\/agent\/queues\?sort=-created"/);
  expect(out).toMatch(/<th scope="col" aria-sort="none"[^>]*><a href="\/agent\/queues\?sort=title"/);
  // Колонка без сортировки не несёт aria-sort.
  expect(out).toMatch(/<th scope="col" class="[^"]*">Клиент<\/th>/);
  expect(out).toMatch(/<tr data-selected=""[^>]*bg-selected/);
  // Наведение подсвечивает обычную строку; выбранная остаётся в своём цвете.
  expect((out.match(/hover:bg-accent/g) ?? []).length).toBe(1);
});

test('страницы: первая, последняя, соседи текущей и пропуски', () => {
  expect(paginationItems(1, 1)).toEqual([1]);
  expect(paginationItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
  // Число элементов постоянно (семь), чтобы кнопки не прыгали при переходе.
  expect(paginationItems(1, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10]);
  expect(paginationItems(4, 10)).toEqual([1, 2, 3, 4, 5, 'gap', 10]);
  expect(paginationItems(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10]);
  expect(paginationItems(10, 10)).toEqual([1, 'gap', 6, 7, 8, 9, 10]);
  // Пропуск в одну страницу заменяется самой страницей.
  expect(paginationItems(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  // Страница за пределами приводится к границам.
  expect(paginationItems(99, 3)).toEqual([1, 2, 3]);
  expect(paginationItems(0, 0)).toEqual([]);
});

const pageLabels = { prev: 'Назад', next: 'Далее', first: 'В начало', page: 'Страница {page}' };

test('Pagination с числом страниц: текущая отмечена, крайние стрелки только когда есть куда идти', () => {
  const out = html(<Pagination label="Страницы" page={1} pageCount={3} pageHref={(p) => `/agent/x?page=${p}`} labels={pageLabels} />);
  expect(out).toMatch(/^<nav aria-label="Страницы"/);
  expect(out).toMatch(/aria-current="page"[^>]*>1</);
  expect(out).toContain('href="/agent/x?page=3"');
  expect(out).not.toContain('>Назад<');
  expect(out).toContain('aria-label="Страница 2"');
  expect(out).toMatch(/href="\/agent\/x\?page=2"[^>]*rel="next"/);
});

test('Pagination по курсору: без номеров, "В начало" и "Далее"', () => {
  const out = html(<Pagination label="Страницы" firstHref="/agent/x" nextHref="/agent/x?after=abc" labels={pageLabels} />);
  expect(out).toContain('href="/agent/x?after=abc"');
  expect(out).toContain('>В начало<');
  expect(out).not.toContain('aria-current');
  // Одна страница без продолжения: блок не нужен.
  expect(html(<Pagination label="Страницы" page={1} pageCount={1} pageHref={(p) => `?page=${p}`} labels={pageLabels} />)).toBe('');
});

test('ListToolbar: поиск, фильтры, счёт "N из M" и одно основное действие', () => {
  const out = html(<ListToolbar search={<input aria-label="Поиск" />} filters={<span>фильтр</span>} count="50 из 240" action={<button type="button">Создать</button>} />);
  expect(out).toContain('aria-label="Поиск"');
  expect(out).toContain('фильтр');
  expect(out).toMatch(/role="status"[^>]*>50 из 240</);
  expect(out).toContain('Создать');
});

// --- Карточки, ссылки, сведения ---

test('InfoList: пары "название: значение" списком определений, пустое значение пропускается', () => {
  const out = html(<InfoList items={[{ label: 'Клиент', value: 'Барака Маркет' }, { label: 'Срок', value: null }]} />);
  expect(out).toMatch(/^<dl /);
  expect(out).toContain('<dt class="text-muted-foreground">Клиент</dt>');
  expect(out).toContain('Барака Маркет</dd>');
  expect(out).not.toContain('Срок');
});

test('SectionCard: заголовок блока, действие справа, содержимое', () => {
  const out = html(
    <SectionCard title="Сроки" action={<button type="button">Изменить</button>} headingLevel="h3">
      <p>тело</p>
    </SectionCard>,
  );
  expect(out).toContain('rounded-card');
  expect(out).toMatch(/<h3 class="[^"]*text-section-title[^"]*">Сроки<\/h3>/);
  expect(out).toContain('Изменить');
  expect(out).toContain('<p>тело</p>');
});

test('TextLink: в тексте подчёркнута всегда, отдельная только при наведении; внешняя открывается обычной ссылкой', () => {
  const classes = (out: string) => (out.match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
  const inline = classes(html(<TextLink href="/help">Справка</TextLink>));
  expect(inline).toEqual(expect.arrayContaining(['text-link', 'underline']));
  const standalone = classes(html(<TextLink href="/help" variant="standalone">Справка</TextLink>));
  expect(standalone).toContain('hover:underline');
  expect(standalone).not.toContain('underline');
  expect(html(<TextLink href="https://smartup.uz" external>Сайт</TextLink>)).toContain('rel="noopener noreferrer"');
});

// --- Подтверждение, полоса сохранения, пустое состояние ---

test('ConfirmDialog без скриптов: раскрывающийся блок с формой подтверждения и скрытыми полями', () => {
  const action = async () => {};
  const out = html(
    <ConfirmDialog
      action={action}
      fields={{ orgId: 'o1', userId: 'u1' }}
      labels={{ open: 'Обезличить', title: 'Обезличить Иван?', text: 'Действие необратимо.', confirm: 'Обезличить', cancel: 'Отмена', close: 'Закрыть' }}
    />,
  );
  expect(out).toMatch(/^<details/);
  expect(out).toContain('<summary');
  expect(out).toContain('Обезличить Иван?');
  expect(out).toContain('name="orgId" value="o1"');
  expect(out).toContain('name="userId" value="u1"');
  expect(out).toMatch(/type="submit"[^>]*data-variant="danger"/);
});

test('SaveBar: закреплённая полоса высотой токена, сообщение о состоянии объявляется', () => {
  const out = html(<SaveBar status="Есть несохранённые изменения"><button type="submit">Сохранить</button></SaveBar>);
  expect(out).toContain('sticky');
  expect(out).toContain('min-h-action-bar');
  expect(out).toMatch(/role="status"[^>]*>Есть несохранённые изменения</);
});

test('EmptyState: "ничего не найдено" предлагает сбросить фильтры, уровень заголовка параметром', () => {
  const empty = html(<EmptyState title="Обращений нет" text="Новые появятся здесь." heading="h3" />);
  expect(empty).toMatch(/<h3 class="[^"]*text-section-title/);
  expect(empty).toContain('data-empty="empty"');
  const none = html(<EmptyState kind="no-results" title="Ничего не найдено" text="Измените условия." reset={{ href: '/agent/queues', label: 'Сбросить фильтры' }} />);
  expect(none).toContain('data-empty="no-results"');
  expect(none).toMatch(/href="\/agent\/queues"[^>]*>Сбросить фильтры</);
});
