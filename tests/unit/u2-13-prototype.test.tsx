import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Сверка кода с холстом 14.12 (план U2, шаг U2-13; решение 0389, пункты 24-28): подсказка Теза о сроках над
// очередью, подвал очереди с клавишами без второго обработчика J и K, колонка "Сведения" у обращения клиента.
vi.mock('@/ui/components/RowKeys', () => ({ RowKeys: () => <i data-row-keys="" /> }));
vi.mock('@/app/[locale]/(portal)/tickets/[number]/actions', () => ({ confirmAction: () => {}, reopenAction: () => {}, visibilityAction: () => {}, watchAction: () => {} }));
vi.mock('@/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog', () => ({ CloseRequestDialog: () => <i data-close-request="" /> }));
vi.mock('@/app/[locale]/(portal)/tickets/[number]/RateForm', () => ({ RateForm: () => <i data-rate="" /> }));
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const { slaSoon, SLA_SOON_MINUTES } = await import('@/ui/agent/queue-list');
const { TableFooter } = await import('@/ui/components/TableFooter');
const { TicketActions } = await import('@/app/[locale]/(portal)/tickets/[number]/TicketActions');

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
type Row = Parameters<typeof slaSoon>[0][number];
const row = (number: number, minutesLeft: number | null, extra: Partial<Row> = {}): Row => ({ number, status: 'new', minutesLeft, overdue: false, ...extra });

test('подсказка о сроках: только идущие сроки в ближайшие 30 рабочих минут, ближайшие первыми', () => {
  expect(SLA_SOON_MINUTES).toBe(30);
  const rows = [
    row(1, 45),
    row(2, 25),
    row(3, 5),
    row(4, 10, { status: 'waiting_customer' }),
    row(5, 0, { overdue: true }),
    row(6, null),
    row(7, 30, { status: 'in_progress' }),
    row(8, 1, { status: 'resolved' }),
  ];
  expect(slaSoon(rows)).toEqual({ count: 3, first: [3, 2] });
  expect(slaSoon([row(1, 31)])).toEqual({ count: 0, first: [] });
  expect(slaSoon([row(9, 12)], 10)).toEqual({ count: 0, first: [] });
});

test('подвал очереди подсказывает J, K, Enter и X, а клавиши ведёт сама очередь', () => {
  const keys = { rows: 'переход', open: 'открыть', select: 'выбрать' };
  const own = html(<TableFooter shown="Показано 1-26 из 26" keys={keys} ownKeys />);
  expect(own).toContain('Показано 1-26 из 26');
  expect(own.match(/<kbd/g)).toHaveLength(4);
  expect(own).not.toContain('data-row-keys');
  // Списки без своих клавиш по-прежнему получают обработчик J и K.
  expect(html(<TableFooter shown="Показано 1-3 из 3" keys={keys} />)).toContain('data-row-keys');
});

const labels = Object.fromEntries(
  ['confirm', 'reopen', 'reopenHint', 'reopenHintClosed', 'reopenClosed', 'createNew', 'toOrg', 'toPrivate', 'watch', 'unwatch', 'rateTitle', 'rateScore', 'rateReason', 'rateReasonHint', 'rateComment', 'rateSubmit', 'closeRequested'].map((k) => [k, `[${k}]`]),
) as Record<string, string>;
const actions = (part?: 'main' | 'side') =>
  html(
    <TicketActions
      part={part}
      number={42}
      status="in_progress"
      visibility="org"
      watching={false}
      closeRequested={false}
      can={{ confirm: true, reopen: false, rate: true, changeVisibility: true, watch: true, requestClose: true }}
      labels={{ ...labels, scores: [], reasons: [], rateErrors: {}, closeRequest: {} as never } as never}
    />,
  );

test('обращение клиента: "Следить" и "Сделать личным" в колонке "Сведения", остальные действия под перепиской', () => {
  const side = actions('side');
  expect(side).toContain('data-ticket-side-actions');
  expect(side).toContain('[watch]');
  expect(side).toContain('[toPrivate]');
  expect(side).not.toContain('[confirm]');
  expect(side).not.toContain('data-rate');
  const main = actions('main');
  expect(main).toContain('[confirm]');
  expect(main).toContain('data-rate');
  expect(main).toContain('data-close-request');
  expect(main).not.toContain('[watch]');
  expect(main).not.toContain('[toPrivate]');
  // Без part всё на месте, как раньше.
  const all = actions();
  for (const text of ['[confirm]', '[watch]', '[toPrivate]']) expect(all).toContain(text);
});

test('без прав на "Следить" и "Сделать личным" колонка действий не рисуется', () => {
  const none = html(
    <TicketActions
      part="side"
      number={1}
      status="closed"
      visibility="org"
      watching={false}
      closeRequested={false}
      can={{ confirm: false, reopen: false, rate: false, changeVisibility: false, watch: false, requestClose: false }}
      labels={{ ...labels, scores: [], reasons: [], rateErrors: {}, closeRequest: {} as never } as never}
    />,
  );
  expect(none).toBe('');
});

test('"Часто ищут": значение настройки неверного вида читается пустым, лишнее отбрасывается', async () => {
  const { asPopularQueries } = await import('@/modules/hdk/pref');
  expect(asPopularQueries(null)).toEqual({ ru: [], uz: [], en: [] });
  expect(asPopularQueries('смена')).toEqual({ ru: [], uz: [], en: [] });
  expect(asPopularQueries({ ru: ['a', 2, '', 'x'.repeat(41), 'b', 'c', 'd', 'e', 'f'], en: 'x' })).toEqual({ ru: ['a', 'b', 'c', 'd', 'e'], uz: [], en: [] });
});

test('поиск в шапке рабочего места: от 1280 px поле с подписью и Ctrl K, ниже значок', async () => {
  vi.doMock('@/ui/hotkeys/bus', () => ({ runHotkey: () => {} }));
  const { PaletteButton } = await import('@/ui/shell/agent/HeaderTools');
  const markup = html(<PaletteButton label="Поиск и команды" title="Поиск и команды: Ctrl+K или F2" keys="Ctrl K" />);
  // Имя кнопки из видимой подписи: ниже 1280 px подпись только для программ экранного доступа, Ctrl K скрыт.
  expect(markup).not.toContain('aria-label=');
  expect(markup).toContain('aria-keyshortcuts="Control+K F2"');
  expect(markup).toMatch(/<span class="[^"]*max-desktop:sr-only[^"]*">Поиск и команды<\/span>/);
  expect(markup).toMatch(/<kbd class="[^"]*max-desktop:hidden[^"]*">Ctrl K<\/kbd>/);
  expect(markup).toContain('desktop:min-w-56');
});
