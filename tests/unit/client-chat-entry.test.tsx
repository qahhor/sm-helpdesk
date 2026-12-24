import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { DescribeBox } from '@/app/[locale]/(portal)/DescribeBox';
import { ChatLink } from '@/ui/shell/client/ChatLink';
import { WidgetContext } from '@/ui/widget/session';
import { WidgetFrame } from '@/ui/widget/WidgetFrame';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
  useLocale: () => 'ru',
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/app/[locale]/(portal)/tickets/new/Suggestions', () => ({ Suggestions: () => null }));

// Вход в чат с поддержкой (решение 0304): значок в шапке кабинета, кнопка на главной и вкладка виджета видны, только
// когда чат включён организации клиента. Сервер отклоняет чат и сам, здесь проверяется, что входа не видно.

test('значок чата в шапке: есть при включённом чате, нет при выключенном', () => {
  expect(renderToStaticMarkup(<ChatLink label="Чат с поддержкой" enabled />)).toContain('href="/chat"');
  expect(renderToStaticMarkup(<ChatLink label="Чат с поддержкой" enabled={false} />)).toBe('');
});

const labels = {
  label: 'Опишите проблему', hint: 'Подсказка', report: 'Сообщить о проблеме',
  search: 'Найти', clear: 'Очистить вопрос', short: 'Допишите', long: 'Сократите', contact: 'Поддержка',
  feedback: { pending: 'Ищем', empty: 'Нет подсказок', unavailable: 'Нет связи' },
  suggest: { title: 'Похоже', exact: 'Точно', notHelped: 'Не помогло' },
};

test('главная без скриптов: поиск в кабинете и переход к обращению доступны из одного поля', () => {
  const out = renderToStaticMarkup(<DescribeBox sessionId="s" labels={{ ...labels, chat: null }} />);
  expect(out).toContain('action="/ru/tickets/new"');
  expect(out).toContain('formAction="/ru/help/search"');
  expect(out).toContain('name="q"');
  expect(out).toContain('name="s" value="s"');
  expect(out.match(/data-variant="primary"/g)).toHaveLength(1);
  expect(out).not.toContain('Очистить вопрос');
});

test('кнопка "Чат с поддержкой" на главной: есть при включённом чате, нет при выключенном', () => {
  const on = renderToStaticMarkup(<DescribeBox sessionId="s" labels={{ ...labels, chat: 'Чат с поддержкой' }} />);
  expect(on).toContain('href="/chat"');
  expect(on).toContain('Чат с поддержкой');
  const off = renderToStaticMarkup(<DescribeBox sessionId="s" labels={{ ...labels, chat: null }} />);
  expect(off).not.toContain('href="/chat"');
  expect(off).toContain('Сообщить о проблеме');
});

const nav = { help: () => {}, report: () => {}, tickets: () => {}, whatsNew: () => {}, chat: () => {}, ticket: () => {}, portalHref: (path: string) => path };
const frame = (chatEnabled: boolean) =>
  renderToStaticMarkup(
    <WidgetContext.Provider
      value={{
        status: 'ready',
        platform: 'web',
        locale: 'ru',
        draftScope: null,
        chatEnabled,
        hints: {},
        labels: { 'panel.tabChat': 'Чат', 'panel.tabHome': 'Главная', 'panel.tabTickets': 'Мои обращения', 'release.title': 'Новое' },
        request: async () => new Response(null),
        ticketCreated: () => {},
        close: null,
        nav,
      }}
    >
      <WidgetFrame active="report">
        <p>экран</p>
      </WidgetFrame>
    </WidgetContext.Provider>,
  );

test('вкладка "Чат" виджета: есть при включённом чате, нет при выключенном; остальные вкладки на месте', () => {
  expect(frame(true)).toContain('>Чат<');
  const off = frame(false);
  expect(off).not.toContain('>Чат<');
  for (const tab of ['Главная', 'Новое', 'Мои обращения']) expect(off).toContain(tab);
  // "Сообщить" не вкладка, а кнопка на главной (план GAP1, CR-3; решение 0523).
  expect(off).not.toContain('Сообщить');
});
