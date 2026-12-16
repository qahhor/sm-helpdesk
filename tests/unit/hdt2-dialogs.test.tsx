import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// HDT2, И13 и И24 (docs/plans/HDT2.md, часть Г): отказ "Объединить", "Передать", "Вернуть" показывается внутри окна,
// а не уведомлением за затемнённым фоном. Действие окна с полем early=1 возвращает коды итога, как кнопки шапки.

const { mergeTicket, transferToL2, returnToL1 } = vi.hoisted(() => ({ mergeTicket: vi.fn(), transferToL2: vi.fn(), returnToL1: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru', getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({ actor: { type: 'staff', staffRole: 'agent_l1' } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-hub-path': '/ru/agent/tickets/SUP-15' }), cookies: async () => ({ set: vi.fn() }) }));
vi.mock('next/cache', () => ({ refresh: vi.fn() }));
vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.test' } }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/modules/hdt/api', async (importOriginal) => ({ ...(await importOriginal<object>()), mergeTicket, transferToL2, returnToL1 }));

const { mergeAction, returnAction, transferAction } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/routing-actions');
const { DialogRefusal } = await import('@/app/[locale]/(agent)/agent/tickets/[number]/TicketActionForm');
const { HdtError } = await import('@/modules/hdt/error');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

test('И13: отказ объединения, передачи и возврата приходит ответом действия окна', async () => {
  mergeTicket.mockRejectedValueOnce(new HdtError('not_found'));
  expect(await mergeAction(form({ number: '15', into: 'SUP-999999', early: '1' }))).toMatchObject({ error: 'not_found' });
  transferToL2.mockRejectedValueOnce(new HdtError('transition_refused'));
  expect(await transferAction(form({ number: '15', reason: 'bug', checked: 'a', needed: 'b', early: '1' }))).toMatchObject({ error: 'transition_refused' });
  returnToL1.mockRejectedValueOnce(new HdtError('forbidden'));
  expect(await returnAction(form({ number: '15', explanation: 'x', early: '1' }))).toMatchObject({ error: 'forbidden' });
});

test('И13: отказ внутри окна объявляется сразу и получает фокус', () => {
  const html = renderToStaticMarkup(<DialogRefusal text="Обращение SUP-999999 не найдено" />);
  expect(html).toContain('role="alert"');
  expect(html).toContain('tabindex="-1"');
  expect(html).toContain('Обращение SUP-999999 не найдено');
});

test('И26: таймер ожидания чата до загрузки скриптов показывает время от показа страницы, а не 0:00', async () => {
  const { WaitTimer } = await import('@/app/[locale]/(agent)/agent/chats/WaitTimer');
  const html = renderToStaticMarkup(
    <WaitTimer since="2026-12-16T10:00:00Z" due="2026-12-16T10:10:00Z" start="2026-12-16T10:00:00Z" serverNow={Date.parse('2026-12-16T10:09:05Z')} labels={{ soon: 'скоро', breached: 'просрочено' }} />,
  );
  expect(html).toContain('9:05');
  expect(html).toContain('скоро');
});

test('Д3: флажки очередей и карточки обращения общим Checkbox, без своей разметки размера', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dirs = ['src/app/[locale]/(agent)/agent/queues', 'src/app/[locale]/(agent)/agent/tickets/[number]'];
  const own = dirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => /<input[^>]*type="checkbox"/.test(readFileSync(`${dir}/${file}`, 'utf8')))
      .map((file) => `${dir}/${file}`),
  );
  expect(own).toEqual([]);
});

test('Д4: раскрывающиеся блоки очередей и карточки обращения общим DisclosureSummary высотой не меньше min-h-control', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { DisclosureSummary } = await import('@/ui/components/DisclosureSummary');
  expect(renderToStaticMarkup(<details><DisclosureSummary>Столбцы</DisclosureSummary></details>)).toMatch(/<summary class="[^"]*min-h-control[^"]*">.*Столбцы<\/summary>/);
  const dirs = ['src/app/[locale]/(agent)/agent/queues', 'src/app/[locale]/(agent)/agent/tickets/[number]'];
  const own = dirs.flatMap((dir) =>
    readdirSync(dir)
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => /<summary[\s>]/.test(readFileSync(`${dir}/${file}`, 'utf8')))
      .map((file) => `${dir}/${file}`),
  );
  expect(own).toEqual([]);
});
