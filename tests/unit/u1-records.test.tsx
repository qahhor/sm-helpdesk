import { existsSync, readFileSync } from 'node:fs';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Карточки объектов и состояния загрузки кабинета U1-6 (план U1, решения 7 и 10; решение 0306): шаблон RecordPage,
// баннер "нет сети" без потери введённого текста, скелетоны загрузки кабинета только на своих страницах (код 404
// соседних страниц не меняется), линия подвала кабинета на всю ширину сетки.
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const { RecordPage } = await import('@/ui/components/RecordPage');
const { Tabs } = await import('@/ui/components/Tabs');
const { InfoList } = await import('@/ui/components/InfoList');
const { LoadingRegion } = await import('@/ui/components/skeleton');
const { OfflineNotice } = await import('@/ui/components/OfflineNotice');
const { holdSubmitWhileOffline, offlineView, subscribeConnection } = await import('@/ui/offline');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const read = (path: string) => readFileSync(path, 'utf8');
const PORTAL = 'src/app/[locale]/(portal)';

// --- RecordPage ---

test('карточка: путь, название, метки, действия, вкладки, основная колонка и сведения справа', () => {
  const out = html(
    <RecordPage
      title="KP-12 Не печатается накладная"
      breadcrumbs={[{ label: 'Знания' }, { label: 'Известные проблемы', href: '/agent/problems' }, { label: 'KP-12' }]}
      breadcrumbsLabel="Путь"
      labels={<span data-label="">Открыта</span>}
      action={<button type="button">Сохранить</button>}
      tabs={<Tabs label="Разделы карточки" current="a" items={[{ key: 'a', href: '/x', label: 'Описание' }, { key: 'b', href: '/x?tab=b', label: 'Обращения' }]} />}
      notices={<p data-notice="">Сохранено</p>}
      aside={<InfoList items={[{ label: 'Обращений', value: 3 }]} />}
      asideLabel="Сведения"
      testId="agent-problem"
    >
      <p data-body="">Описание</p>
    </RecordPage>,
  );
  expect(out).toContain('data-record-page=""');
  expect(out).toMatch(/<nav aria-label="Путь">.*Знания.*href="\/agent\/problems".*aria-current="page">KP-12</);
  expect(out).toMatch(/<h1[^>]*>KP-12 Не печатается накладная<\/h1>/);
  // Метки строкой под названием, действия справа от него, вкладки под шапкой и над колонками.
  expect(out.indexOf('data-label')).toBeGreaterThan(out.indexOf('<h1'));
  expect(out.indexOf('Сохранить</button>')).toBeGreaterThan(out.indexOf('<h1'));
  expect(out.indexOf('data-tab="a"')).toBeLessThan(out.indexOf('data-record-main'));
  // Сообщения над содержимым основной колонки, сведения в правой колонке с подписью.
  expect(out).toMatch(/data-testid="agent-problem"[^>]*laptop:grid-cols-3/);
  expect(out).toMatch(/data-record-main=""[^>]*laptop:col-span-2[^>]*><p data-notice="">Сохранено<\/p><p data-body="">/);
  expect(out).toMatch(/<aside data-record-aside="" aria-label="Сведения"[^>]*><dl/);
});

test('карточка без сведений: основная колонка на всю ширину, пустой правой колонки нет', () => {
  for (const aside of [undefined, null, false]) {
    const out = html(<RecordPage title="Звонок" aside={aside}>тело</RecordPage>);
    expect(out).not.toContain('<aside');
    expect(out).not.toContain('laptop:grid-cols-3');
    expect(out).not.toContain('laptop:col-span-2');
  }
});

test('карточки известной проблемы, идеи и звонка на RecordPage, путь от группы меню', () => {
  const AGENT = 'src/app/[locale]/(agent)/agent';
  for (const [file, group] of [
    [`${AGENT}/problems/[number]/page.tsx`, 'knowledge'],
    [`${AGENT}/ideas/[number]/page.tsx`, 'clients'],
    [`${AGENT}/calls/[callId]/page.tsx`, 'work'],
  ] as const) {
    const source = read(file);
    expect(source, file).toMatch(/<RecordPage\n/);
    expect(source, file).toMatch(/aside=\{/);
    expect(source, file).toContain(`nav.groups.${group}`);
    expect(source, file).not.toMatch(/<PageHeader/);
  }
  // Вкладки проблемы на Tabs, а не чипами-ссылками.
  expect(read(`${AGENT}/problems/[number]/page.tsx`)).toMatch(/<Tabs\n/);
  expect(read(`${AGENT}/problems/[number]/page.tsx`)).not.toContain('rounded-chip border');
});

test('вкладки идей на Tabs: список и страница циклов с одним составом', async () => {
  const { ideaTabItems } = await import('@/app/[locale]/(agent)/agent/ideas/tabs');
  const items = ideaTabItems({ moderation: 'Модерация', all: 'Все', comments: 'Комментарии', cycles: 'Циклы' });
  expect(items.map((item) => `${item.key} ${item.href}`)).toEqual([
    'moderation /agent/ideas?tab=moderation',
    'all /agent/ideas?tab=all',
    'comments /agent/ideas?tab=comments',
    'cycles /agent/ideas/cycles',
  ]);
  const out = html(<Tabs label="Разделы идей" current="cycles" items={items} />);
  expect(out).toMatch(/href="\/agent\/ideas\/cycles" aria-current="page" data-tab="cycles"/);
  for (const file of ['src/app/[locale]/(agent)/agent/ideas/page.tsx', 'src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx']) {
    expect(read(file), file).toMatch(/<Tabs\n[^]*?items=\{ideaTabItems\(/);
    expect(read(file), file).not.toContain('rounded-chip border');
  }
});

test('обращение сотрудника: блоки "Клиент", "Сроки", "Контекст", "Работа" парами InfoList, атрибуты для тестов на значениях', () => {
  // Правая колонка вынесена из page.tsx в TicketSidebar.tsx (план HDT1, К10).
  const source = read('src/app/[locale]/(agent)/agent/tickets/[number]/TicketSidebar.tsx');
  const block = (id: string, next: string) => source.slice(source.indexOf(`    ${id}: (`), source.indexOf(`    ${next}: (`));
  for (const [id, next] of [
    ['client', 'sla'],
    ['sla', 'context'],
    ['context', 'work'],
    ['work', 'ai'],
  ] as const)
    expect(block(id, next), id).toMatch(/<InfoList\n/);
  expect(block('work', 'ai')).toMatch(/data-pickup=""/);
  // Поля контекста Smartup в своём блоке "Контекст" (UX8, Р-2), в "Работе" их нет.
  expect(block('context', 'work')).toMatch(/data-context=\{field\}/);
  expect(block('work', 'ai')).not.toMatch(/data-context=/);
  expect(block('client', 'sla')).toMatch(/data-callback-number=""/);
  // Прежние строки "Название: значение" из одного сообщения ушли.
  expect(source).not.toMatch(/t\('ticket\.(line|source|firstResponse|resolution|server|category)'/);
});

test('подтверждение удаления в настройках через ConfirmDialog, отдельного ConfirmDelete нет', () => {
  expect(existsSync('src/app/[locale]/(agent)/agent/settings/ConfirmDelete.tsx')).toBe(false);
  for (const [page, action, fields] of [
    ['agents/[id]', 'revokeTokenAction', 'fields'],
    ['macros/[macroId]', 'deleteMacroAction', '{ macroId: macro.macroId, ...filters }'],
    ['rules/[ruleId]', 'deleteRuleAction', '{ ruleId: rule.ruleId, ...filters }'],
    ['webhooks/[endpointId]', 'deleteWebhookAction', '{ endpointId, find, view, tab }'],
  ] as const) {
    const source = read(`src/app/[locale]/(agent)/agent/settings/${page}/page.tsx`);
    if (page === 'agents/[id]') expect(source).toContain('const fields = { tokenId: token.tokenId, ...selection }');
    expect(source.replace(/\s+/g, ' '), page).toContain(`<ConfirmDialog action={${action}} fields={${fields}}`);
  }
});

test('карточка организации: вкладки Обращения, Люди, Каналы, Настройки, вкладка из адреса', async () => {
  const { orgTabsFor, orgTabOf, orgTabHref, orgTabItems } = await import('@/app/[locale]/(agent)/agent/organizations/[orgId]/tabs');
  const client = orgTabsFor('client');
  expect(client).toEqual(['tickets', 'people', 'channels', 'smartup', 'settings']);
  // У служебной организации "Неопознанные" ленты каналов нет (сервис orgChannels отдаёт ей null), задач Smartup тоже (INT1-3).
  expect(orgTabsFor('service')).toEqual(['tickets', 'people', 'settings']);
  expect(orgTabOf('smartup', client)).toBe('smartup');
  expect(orgTabOf('smartup', orgTabsFor('service'))).toBe('tickets');
  expect(orgTabOf(undefined, client)).toBe('tickets');
  expect(orgTabOf('people', client)).toBe('people');
  expect(orgTabOf('settings', client)).toBe('settings');
  // Прежняя вкладка "Сведения" (C7) открывает людей, неизвестное значение и недоступная вкладка: "Обращения".
  expect(orgTabOf('details', client)).toBe('people');
  expect(orgTabOf('channels', orgTabsFor('service'))).toBe('tickets');
  expect(orgTabOf('<script>', client)).toBe('tickets');
  expect(orgTabHref('o1', 'tickets')).toBe('/agent/organizations/o1');
  expect(orgTabHref('o1', 'people')).toBe('/agent/organizations/o1?tab=people');
  const items = orgTabItems('o1', client, { tickets: 'Обращения', people: 'Люди', channels: 'Каналы', smartup: 'Задачи Smartup', settings: 'Настройки' });
  expect(items.map((item) => `${item.key} ${item.href} ${item.label}`)).toEqual([
    'tickets /agent/organizations/o1 Обращения',
    'people /agent/organizations/o1?tab=people Люди',
    'channels /agent/organizations/o1?tab=channels Каналы',
    'smartup /agent/organizations/o1?tab=smartup Задачи Smartup',
    'settings /agent/organizations/o1?tab=settings Настройки',
  ]);
});

test('карточка организации на RecordPage: подтверждения окном, действия возвращают на свою вкладку, чат в настройках', () => {
  const dir = 'src/app/[locale]/(agent)/agent/organizations/[orgId]';
  const page = read(`${dir}/page.tsx`);
  expect(page).toMatch(/<RecordPage\n/);
  expect(page).toContain('nav.groups.clients');
  // Карточки подтверждения по параметрам адреса confirm, role, anonymize ушли в ConfirmDialog у кнопки строки.
  expect(page).not.toMatch(/query\.(confirm|role|anonymize)|firstParam\(query\.(confirm|role|anonymize)\)/);
  const people = read(`${dir}/OrgPeople.tsx`);
  expect(people.match(/<ConfirmDialog\n/g)).toHaveLength(3);
  // Переключатель чата (решение 0304) на вкладке "Настройки" рядом с согласием на AI.
  const settings = read(`${dir}/OrgSettings.tsx`);
  expect(settings.indexOf('setOrgAiAction')).toBeGreaterThan(-1);
  expect(settings.indexOf('setOrgChatAction')).toBeGreaterThan(settings.indexOf('setOrgAiAction'));
  const actions = read(`${dir}/actions.ts`);
  for (const [name, tab] of [
    ['changeRoleAction', 'people'],
    ['setMemberPhoneAction', 'people'],
    ['setMemberStateStaffAction', 'people'],
    ['inviteStaffAction', 'people'],
    ['revokeStaffAction', 'people'],
    ['anonymizeMemberAction', 'people'],
    ['updateOrgSettingsAction', 'settings'],
    ['setOrgAiAction', 'settings'],
    ['setOrgChatAction', 'settings'],
    ['setContractEndAction', 'settings'],
    ['setPilotAction', 'settings'],
    ['addDomainAction', 'settings'],
    ['removeDomainAction', 'settings'],
  ] as const) {
    const body = actions.slice(actions.indexOf(`function ${name}`), actions.indexOf('\n}\n', actions.indexOf(`function ${name}`)));
    expect(body, name).toContain(tab === 'people' ? 'PEOPLE' : 'SETTINGS');
  }
  expect(actions).toContain("const PEOPLE = '&tab=people';");
  expect(actions).toContain("const SETTINGS = '&tab=settings';");
});

// --- "Нет сети" ---

test('смена связи: подписка на события online и offline окна и отписка', () => {
  const target = new EventTarget();
  const onChange = vi.fn();
  const off = subscribeConnection(target, onChange);
  target.dispatchEvent(new Event('offline'));
  target.dispatchEvent(new Event('online'));
  expect(onChange).toHaveBeenCalledTimes(2);
  off();
  target.dispatchEvent(new Event('offline'));
  expect(onChange).toHaveBeenCalledTimes(2);
});

test('без связи форма не отправляется и текст остаётся; со связью отправка обычная', () => {
  const target = new EventTarget();
  let online = false;
  const onHeld = vi.fn();
  const later = vi.fn();
  const off = holdSubmitWhileOffline(target, () => online, onHeld);
  // Обработчик React и браузера стоит дальше по пути события: при задержке он его не получает.
  target.addEventListener('submit', later);
  const offlineSubmit = new Event('submit', { cancelable: true });
  target.dispatchEvent(offlineSubmit);
  expect(offlineSubmit.defaultPrevented).toBe(true);
  expect(onHeld).toHaveBeenCalledTimes(1);
  expect(later).not.toHaveBeenCalled();

  online = true;
  const onlineSubmit = new Event('submit', { cancelable: true });
  target.dispatchEvent(onlineSubmit);
  expect(onlineSubmit.defaultPrevented).toBe(false);
  expect(later).toHaveBeenCalledTimes(1);
  expect(onHeld).toHaveBeenCalledTimes(1);

  off();
  online = false;
  const afterOff = new Event('submit', { cancelable: true });
  target.dispatchEvent(afterOff);
  expect(afterOff.defaultPrevented).toBe(false);
});

test('что говорит баннер: нет связи, отправка задержана, связь вернулась после задержки', () => {
  expect(offlineView(true, false)).toBe('none');
  expect(offlineView(false, false)).toBe('offline');
  expect(offlineView(false, true)).toBe('held');
  expect(offlineView(true, true)).toBe('back');
});

test('баннер на сервере: пустая вежливая живая область без высоты, без сообщения', () => {
  const out = html(<OfflineNotice labels={{ offline: 'Нет связи', held: 'Не отправлено', back: 'Связь вернулась' }} />);
  expect(out).toMatch(/^<div role="status" class="[^"]*sticky top-header[^"]*"><\/div>$/);
  expect(out).not.toContain('Нет связи');
});

test('баннер стоит в оболочке кабинета, подписи из сообщений на трёх языках', () => {
  const shell = read('src/ui/shell/client/ClientShell.tsx');
  expect(shell).toMatch(/<OfflineNotice labels=\{\{ offline: t\('client\.offline\.offline'\), held: t\('client\.offline\.held'\), back: t\('client\.offline\.back'\) \}\} \/>/);
  for (const locale of ['ru', 'uz', 'en']) {
    const messages = JSON.parse(read(`messages/${locale}.json`)) as { client: { offline: Record<string, string>; loading: string } };
    expect(Object.keys(messages.client.offline).sort(), locale).toEqual(['back', 'held', 'offline']);
    expect(messages.client.loading, locale).toBeTruthy();
  }
});

// --- Скелетоны ---

test('область загрузки: объявляется словами, заготовки скрыты от программ экранного доступа, широкая страница по сетке', () => {
  const out = html(
    <LoadingRegion label="Загружаем страницу" wide>
      <div aria-hidden className="h-8" />
    </LoadingRegion>,
  );
  expect(out).toMatch(/^<div role="status" data-loading="" data-wide=""[^>]*><span class="sr-only">Загружаем страницу<\/span>/);
  expect(html(<LoadingRegion label="x">y</LoadingRegion>)).not.toContain('data-wide');
});

test('страница обращения: чат и живое обновление в своих границах Suspense, действия и форма ответа вне их (решение 0470, п. 8)', () => {
  const page = read(`${PORTAL}/tickets/[number]/page.tsx`);
  for (const part of ['PortalChatBar', 'LiveRefresh']) expect(page, part).toMatch(new RegExp(`<Suspense>\\s*<${part}[\\s>]`));
  // Заглушек нет: у частей нет своих запросов, сервер рисует их сразу, и вёрстка не сдвигается.
  expect(page).not.toMatch(/<Suspense fallback/);
  // Серверные действия с параметрами сервер шифрует асинхронно: в границе действия и форма ответа пришли бы отдельной
  // частью ответа после подвала (CLS 0,106). Блок известной проблемы читает базу: в границе он тоже пришёл бы позже.
  for (const part of ['TicketActions', 'ReplyForm', 'KnownProblemBlock']) expect(page, part).not.toMatch(new RegExp(`<Suspense>\\s*<${part}[\\s>]`));
  expect(page.match(/<Suspense>/g)).toHaveLength(2);
});

test('скелетон справки: без скриптов и только над своей страницей; у главной и обращений скелетонов нет', () => {
  const files = [`${PORTAL}/help/(home)/loading.tsx`];
  for (const file of files) {
    expect(existsSync(file), file).toBe(true);
    // Заготовка рисуется сервером: новых клиентских скриптов в кабинете нет (бюджет 170 КБ на телефоне).
    expect(read(file), file).not.toMatch(/['"]use client['"]/);
    expect(read(file), file).toMatch(/from '[./]+loading-views'/);
  }
  const views = read(`${PORTAL}/loading-views.tsx`);
  expect(views).not.toMatch(/['"]use client['"]/);
  expect(views.match(/<LoadingRegion /g)).toHaveLength(1);
  // У главной, списка обращений и обращения скелетонов нет (решение 0470, п. 3 и 9): при первой загрузке скелетон уходил
  // в оболочке, содержимое открывалось только после скриптов страницы (Lighthouse считал главное содержимое на 4 секунде),
  // а заготовка другой высоты сдвигала подвал.
  for (const file of [`${PORTAL}/(home)/loading.tsx`, `${PORTAL}/tickets/(list)/loading.tsx`, `${PORTAL}/tickets/[number]/loading.tsx`]) expect(existsSync(file), file).toBe(false);
  expect(views).not.toMatch(/HomeSkeleton|TicketsSkeleton|TicketSkeleton/);
  // Граница загрузки выше страницы с кодом 404 сделала бы её ответ 200: на уровне кабинета, списка обращений и справки
  // скелетонов нет, страницы под ними стоят в своих группах маршрутов.
  for (const dir of [PORTAL, `${PORTAL}/tickets`, `${PORTAL}/help`]) expect(existsSync(`${dir}/loading.tsx`), dir).toBe(false);
  expect(existsSync(`${PORTAL}/(home)/page.tsx`)).toBe(true);
  expect(existsSync(`${PORTAL}/tickets/(list)/page.tsx`)).toBe(true);
  expect(existsSync(`${PORTAL}/help/(home)/page.tsx`)).toBe(true);
  // Страница обращения: "не найдено" решается в раскладке до начала ответа, код 404 сохраняется.
  const layout = read(`${PORTAL}/tickets/[number]/layout.tsx`);
  expect(layout).toMatch(/ticketPageExists\(client, /);
  expect(layout).toMatch(/notFound\(\)/);
});

test('пункты меню кабинета показывают полосу ожидания перехода вместо скелетона (решение 0470, п. 9)', () => {
  for (const file of ['src/ui/shell/client/TopNav.tsx', 'src/ui/shell/client/BottomNav.tsx']) {
    const nav = read(file);
    // Полоса стоит внутри каждой ссылки меню (useLinkStatus читает ближайшую ссылку): в шапке, строке и нижнем меню.
    expect(nav.match(/<LinkPending \/>\s*<\/Link>/g)?.length, file).toBe(file.endsWith('TopNav.tsx') ? 2 : 1);
  }
});

// --- Подвал кабинета ---

test('линия подвала кабинета во всю ширину, ссылки по сетке (решение 0389 уточняет 0306: полоса как в справке)', () => {
  const shell = read('src/ui/shell/client/ClientShell.tsx');
  const footer = shell.slice(shell.indexOf('<footer'), shell.indexOf('</footer>'));
  expect(footer).toMatch(/className="[^"]*w-full border-t border-border bg-card/);
  expect(footer).toMatch(/<nav [^>]*className="mx-auto w-full max-w-client px-4/);
  expect(footer).not.toMatch(/max-w-client-text[^"]*border-t|border-t[^"]*max-w-client-text/);
});
