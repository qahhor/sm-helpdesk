import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import type { NotificationRow } from '@/modules/hdn/api/notifications';

// Веха U2, шаг U2-6г (docs/archive/plans/U2.md; решение 0389): отбор "Все / Непрочитанные" на странице уведомлений клиента и
// сотрудника. Отбор в адресе (show=unread), страница работает без скриптов, следующая страница отбор не теряет.

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
const view = await import('@/app/[locale]/notifications-view');

const row = (id: string): NotificationRow => ({ notificationId: id, kind: 'ticket_reply', ticketNumber: 1, ticketId: null, payload: {}, readOn: null, createdOn: new Date() });
const page = (n: number) => Array.from({ length: n }, (_, i) => row(`00000000-0000-4000-8000-00000000000${i % 10}`));

test('show=unread включает отбор, остальное значит "Все"', () => {
  expect(view.isUnreadView('unread')).toBe(true);
  expect(view.isUnreadView(undefined)).toBe(false);
  expect(view.isUnreadView('all')).toBe(false);
});

test('"Показать ещё" сохраняет отбор', () => {
  const rows = page(50);
  expect(view.moreHrefOf('notifications', rows, 50)).toBe(`notifications?before=${rows[49]!.notificationId}`);
  expect(view.moreHrefOf('notifications', rows, 50, true)).toBe(`notifications?show=unread&before=${rows[49]!.notificationId}`);
  expect(view.moreHrefOf('notifications', rows, 50, true, 'A&B')).toBe(`notifications?show=unread&before=${rows[49]!.notificationId}&find=A%26B`);
  expect(view.moreHrefOf('notifications', page(3), 50, true)).toBeNull();
});

test('переключатель: две ссылки, активная отмечена', async () => {
  const filter = await view.notificationFilter('/agent/notifications', true);
  expect(filter.label).toBe('filterLabel');
  expect(filter.items).toEqual([
    { key: 'all', href: '/agent/notifications', label: 'filterAll', active: false },
    { key: 'unread', href: '/agent/notifications?show=unread', label: 'filterUnread', active: true },
  ]);
});

test('пустой отбор говорит "Непрочитанных нет", а не "Уведомлений пока нет"', async () => {
  expect((await view.notificationLabelsFor(false)).empty).toBe('empty');
  expect(await view.notificationLabelsFor(true)).toMatchObject({ empty: 'emptyUnread', emptyText: 'emptyUnreadText' });
});

test('обе страницы уведомлений показывают переключатель и передают отбор в список и ссылку дальше', () => {
  for (const [file, base] of [
    ['src/app/[locale]/(portal)/notifications/page.tsx', '/notifications'],
    ['src/app/[locale]/(agent)/agent/notifications/page.tsx', '/agent/notifications'],
  ] as const) {
    const src = readFileSync(file, 'utf8');
    expect(src).toContain(`notificationFilter('${base}', unread)`);
    expect(src).toContain('<Segmented label={filter.label} items={filter.items}');
    expect(src).toMatch(/listNotifications\(\w+\.actor, \{ \.\.\.\(before \? \{ before \} : \{\}\), unread, q: find \}\)/);
    expect(src).toContain("moreHrefOf('notifications', rows, 50, unread, find)");
    expect(src).toContain('notificationLabelsFor(unread)');
  }
});

// Шаг U2-6д: подвал кабинета как в справке, одни и те же ссылки (FooterLinks).
test('подвал кабинета: общий FooterLinks, адрес поддержки первым пунктом, над нижним меню на телефоне', () => {
  const shell = readFileSync('src/ui/shell/client/ClientShell.tsx', 'utf8');
  expect(shell).toContain('<FooterLinks');
  expect(shell).toContain("t.rich('client.footer.support'");
  expect(shell).toContain('mb-[calc(var(--spacing-nav-tab)+env(safe-area-inset-bottom))]');
  expect(shell).toMatch(/data-testid="client-footer"[\s\S]*bg-card/);
  expect(readFileSync('src/ui/reader/ReaderFooter.tsx', 'utf8')).toContain('<FooterLinks locale={locale} policy={policy} labels={labels} />');
  expect(readFileSync('src/app/[locale]/(portal)/layout.tsx', 'utf8')).toContain('policy={policyVersion !== null}');
});

test('"Прочитать все" в отборе "Непрочитанные" отбор не сбрасывает', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { NotificationsList } = await import('@/ui/components/NotificationsList');
  const labels = { empty: 'e', emptyText: 'et', markAll: 'Прочитать все', unread: 'Новое', more: 'Ещё', days: { today: 'Сегодня', yesterday: 'Вчера', earlier: 'Раньше' } };
  const items = [{ id: '1', href: '/ru/notifications/1', icon: 'reply' as const, day: 'today' as const, text: 'Ответ', time: 'сейчас', unread: true }];
  const props = { items, labels, markAll: async () => {}, moreHref: null };
  expect(renderToStaticMarkup(createElement(NotificationsList, { ...props, unread: true }))).toContain('<input type="hidden" name="show" value="unread"/>');
  expect(renderToStaticMarkup(createElement(NotificationsList, props))).not.toContain('name="show"');
  for (const file of ['src/app/[locale]/(portal)/notifications/actions.ts', 'src/app/[locale]/(agent)/agent/notifications/actions.ts'])
    expect(readFileSync(file, 'utf8')).toContain("formData?.get('show') === 'unread' ? '?show=unread' : ''");
});

// План HDN1, часть В: строка списка - ссылка (открывается в новой вкладке), значок вида, заголовки дней.
test('список уведомлений: ссылки, значки и дни', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const { NotificationsList } = await import('@/ui/components/NotificationsList');
  const labels = { empty: 'e', emptyText: 'et', markAll: 'Прочитать все', unread: 'Новое', more: 'Ещё', days: { today: 'Сегодня', yesterday: 'Вчера', earlier: 'Раньше' } };
  const items = [
    { id: 'a', href: '/ru/notifications/a', icon: 'reply' as const, day: 'today' as const, text: 'Ответ', more: 'Ещё новых по этому обращению: 2', time: '10:00', unread: true },
    { id: 'b', href: '/ru/notifications/b', icon: 'idea' as const, day: 'earlier' as const, text: 'Идея', time: '01.12.2026, 10:00', unread: false },
  ];
  const html = renderToStaticMarkup(createElement(NotificationsList, { items, labels, markAll: async () => {}, moreHref: null }));
  expect(html).toContain('href="/ru/notifications/a"');
  expect(html).toContain('data-notice-icon="idea"');
  expect(html).toContain('Сегодня');
  expect(html).toContain('Раньше');
  expect(html).not.toContain('Вчера');
  expect(html).toContain('Ещё новых по этому обращению: 2');
  // Ссылка обычная, без предзагрузки: загрузка адреса отмечает уведомление прочитанным.
  expect(readFileSync('src/ui/components/NotificationsList.tsx', 'utf8')).not.toMatch(/from '@\/i18n\/navigation'|from 'next\/link'/);
});
