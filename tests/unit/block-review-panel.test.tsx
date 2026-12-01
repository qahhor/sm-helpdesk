import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import ru from '../../messages/ru.json';

// Панель проверки блока публичной статьи (решения 0225 и 0228; проверка W15, M3 и M4). Тексты берутся из
// messages/ru.json; действия сервера подменены: проверяется только то, что панель показывает.

vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const root = namespace.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], ru);
    return (key: string, values: Record<string, unknown> = {}) => {
      const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], root);
      if (typeof text !== 'string') throw new Error(`нет текста ${namespace}.${key}`);
      return text.replace(/\{(\w+)(,[^{}]*(\{[^{}]*\}[^{}]*)*)?\}/g, (_, name: string) => String(values[name] ?? ''));
    };
  },
}));
vi.mock('@/app/[locale]/(agent)/agent/kb/blocks/actions', () => ({ decideBlockReviewAction: async () => {}, requestBlockReviewAction: async () => {} }));

const { BlockReviewPanel } = await import('@/app/[locale]/(agent)/agent/kb/blocks/[id]/BlockReviewPanel');

const ME = '11111111-1111-4111-8111-111111111111';
const AUTHOR = '22222222-2222-4222-8222-222222222222';
const row = (over: Record<string, unknown> = {}) => ({ reviewId: '33333333-3333-4333-8333-333333333333', round: 1, step: 1, reviewerId: ME, requestedBy: AUTHOR, state: 'requested' as const, note: null, decidedOn: null, current: true, ...over });
const view = (reviews: ReturnType<typeof row>[], over: Record<string, unknown> = {}) => ({ required: true, steps: 2, finalSteps: [2], versionId: '44444444-4444-4444-8444-444444444444', round: reviews.length ? 1 : 0, cleared: false, reviews, ...over });
const member = (userId: string, name: string) => ({ userId, name }) as never;
const render = async (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    await BlockReviewPanel({ blockId: '55555555-5555-4555-8555-555555555555', locale: 'ru', userId: ME, canRequest: false, names: new Map([[ME, 'Рецензент']]), firstReviewers: [], nextReviewers: [], ...props } as never),
  );

test('a pending request with the text of the request offers approve and return', async () => {
  const html = await render({ review: view([row()]), nextReviewers: [member(AUTHOR, 'Забота')] });
  expect(html).toContain('>Утвердить<');
  expect(html).toContain('>Вернуть автору<');
  expect(html).not.toContain('Автор изменил текст после отправки');
});

test('M3: a request whose text was edited after sending says so and offers only the return', async () => {
  const html = await render({ review: view([row({ current: false })]), nextReviewers: [member(AUTHOR, 'Забота')] });
  expect(html).toContain('Автор изменил текст после отправки');
  expect(html).not.toContain('>Утвердить<');
  expect(html).toContain('>Вернуть автору<');
});

test('M4: no reviewer for the next step: the reason is on the screen instead of an empty list', async () => {
  const html = await render({ review: view([row()]), nextReviewers: [] });
  expect(html).toContain('Подходящих рецензентов для следующего шага нет');
  expect(html).not.toContain('>Утвердить<');
  expect(html).toContain('>Вернуть автору<');
});

test('M4: no reviewer for the first step: the author sees the reason instead of the form', async () => {
  const html = await render({ review: view([]), canRequest: true, firstReviewers: [] });
  expect(html).toContain('Подходящих рецензентов нет');
  expect(html).not.toContain('>Отправить на проверку<');
  const ok = await render({ review: view([]), canRequest: true, firstReviewers: [member(AUTHOR, 'Вторая линия')] });
  expect(ok).toContain('>Отправить на проверку<');
});
