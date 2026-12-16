import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// HDT2, часть Д (docs/plans/HDT2.md): И14 "Сделать личным" с вопросом о последствии и двумя итогами, И15 "Не решено"
// с необязательной причиной, которая уходит в переписку.

const { reopenTicket, setTicketVisibility } = vi.hoisted(() => ({ reopenTicket: vi.fn(), setTicketVisibility: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru' }));
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock('@/modules/hdu/api', () => ({ requireClientActor: async () => ({ actor: { type: 'client' } }), isHduError: () => false, switchOrganizationOfRequest: vi.fn() }));
vi.mock('@/modules/hdt/api', async (importOriginal) => ({ ...(await importOriginal<object>()), reopenTicket, setTicketVisibility }));
vi.mock('@/app/[locale]/(portal)/tickets/[number]/CloseRequestDialog', () => ({ CloseRequestDialog: () => <i data-close-request="" /> }));
vi.mock('@/app/[locale]/(portal)/tickets/[number]/RateForm', () => ({ RateForm: () => <i data-rate="" /> }));
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const { reopenAction, visibilityAction } = await import('@/app/[locale]/(portal)/tickets/[number]/actions');
const { TicketActions } = await import('@/app/[locale]/(portal)/tickets/[number]/TicketActions');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const words = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, `[${k}]`]));
const labels = {
  ...words(['confirm', 'reopen', 'reopenHint', 'reopenHintClosed', 'reopenClosed', 'createNew', 'toOrg', 'toPrivate', 'watch', 'unwatch', 'rateTitle', 'rateScore', 'rateReason', 'rateReasonHint', 'rateComment', 'rateSubmit', 'closeRequested']),
  privateConfirm: words(['title', 'text', 'cancel', 'close']),
  reopenDialog: words(['title', 'text', 'reason', 'submit', 'cancel', 'close']),
  scores: [],
  reasons: [],
  rateErrors: {},
  closeRequest: {},
} as never;
const actions = (visibility: string, reopen = false) =>
  renderToStaticMarkup(
    <TicketActions
      number={42}
      status="resolved"
      visibility={visibility}
      watching={false}
      closeRequested={false}
      can={{ confirm: true, reopen, rate: false, changeVisibility: true, watch: false, requestClose: false }}
      labels={labels}
    />,
  );

test('И14: "Сделать личным" сначала спрашивает и называет последствие; "Показать коллегам" без вопроса', () => {
  const org = actions('org');
  expect(org).toContain('[toPrivate]');
  expect(org).toContain('[text]');
  const mine = actions('private');
  expect(mine).toContain('[toOrg]');
  expect(mine).not.toContain('[text]');
});

test('И14: два итога смены видимости, а не один "Видимость изменена"', async () => {
  setTicketVisibility.mockResolvedValue(undefined);
  await expect(visibilityAction(form({ number: '42', visibility: 'private' }))).rejects.toThrow('redirect /ru/tickets/SUP-42?done=visibility_private');
  await expect(visibilityAction(form({ number: '42', visibility: 'org' }))).rejects.toThrow('redirect /ru/tickets/SUP-42?done=visibility_org');
});

test('И15: "Не решено" с необязательным полем "Что не так?", текст уходит в переписку', async () => {
  const html = actions('org', true);
  expect(html).toContain('[reopen]');
  expect(html).toMatch(/<textarea[^>]*name="body"/);
  reopenTicket.mockResolvedValue(undefined);
  await expect(reopenAction(form({ number: '42', body: '  Отчёт снова пустой  ' }))).rejects.toThrow('redirect /ru/tickets/SUP-42?done=reopened');
  expect(reopenTicket).toHaveBeenLastCalledWith(expect.anything(), { number: 42, body: 'Отчёт снова пустой' });
  await expect(reopenAction(form({ number: '42', body: '   ' }))).rejects.toThrow('done=reopened');
  expect(reopenTicket).toHaveBeenLastCalledWith(expect.anything(), { number: 42 });
});

test('И20: "Чат с поддержкой" с главной уносит описанный текст первым сообщением чата', async () => {
  const { chatHref } = await import('@/app/[locale]/(portal)/describe-href');
  expect(chatHref('')).toBe('/chat');
  expect(chatHref('   ')).toBe('/chat');
  expect(chatHref('  Не печатается накладная  ')).toBe('/chat?q=%D0%9D%D0%B5+%D0%BF%D0%B5%D1%87%D0%B0%D1%82%D0%B0%D0%B5%D1%82%D1%81%D1%8F+%D0%BD%D0%B0%D0%BA%D0%BB%D0%B0%D0%B4%D0%BD%D0%B0%D1%8F');
  const { chatFirstBody } = await import('@/app/[locale]/(portal)/describe-href');
  expect(chatFirstBody(undefined)).toBe('');
  expect(chatFirstBody(['a', 'b'])).toBe('a');
  expect(chatFirstBody('x'.repeat(30_000))).toHaveLength(2000);
});
