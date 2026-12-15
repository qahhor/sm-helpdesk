import { expect, test, vi } from 'vitest';

// Массовая привязка к известной проблеме (план HDT1, К7): отказы модуля проблем приходят в панель с приставкой
// problem_, как общий отказ, иначе панель показывала бы сам код ("already_linked") вместо текста.

const { bulkLinkProblem } = vi.hoisted(() => ({ bulkLinkProblem: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'ru' }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor: async () => ({ actor: { type: 'staff', staffRole: 'agent_l2' } }) }));
vi.mock('@/modules/hdp/api/links', () => ({ bulkLinkProblem }));

const { bulkQueueAction } = await import('@/app/[locale]/(agent)/agent/queues/actions');

test('отказы привязки к проблеме с приставкой problem_', async () => {
  bulkLinkProblem.mockResolvedValueOnce({ done: [1], refused: [{ number: 2, code: 'already_linked' }] });
  const form = new FormData();
  form.set('action', 'link_problem');
  form.set('problem', 'PRB-7');
  form.append('numbers', '1');
  form.append('numbers', '2');
  const state = await bulkQueueAction({ status: 'idle' }, form);
  expect(state).toEqual({ status: 'done', done: [1], refused: [{ number: 2, code: 'problem_already_linked' }] });
});
