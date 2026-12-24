import { expect, test, vi } from 'vitest';

// Массовая привязка к известной проблеме (план HDT1, К7): отказы модуля проблем приходят в панель с приставкой
// problem_, как общий отказ, иначе панель показывала бы сам код ("already_linked") вместо текста.

const { bulkLinkProblem, bulkAction } = vi.hoisted(() => ({ bulkLinkProblem: vi.fn(), bulkAction: vi.fn() }));
vi.mock('@/modules/hdt/api', () => ({ bulkAction }));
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

test('пустой выбор не снимает исполнителя, явное снятие отправляет null', async () => {
  const form = new FormData();
  form.set('action', 'assign');
  form.append('numbers', '42');
  form.set('assigneeId', '');
  bulkAction.mockResolvedValue({ done: [42], refused: [] });
  expect(await bulkQueueAction({ status: 'idle' }, form)).toEqual({ status: 'error', code: 'invalid_input' });
  expect(bulkAction).not.toHaveBeenCalled();
  form.delete('assigneeId');
  form.set('action', 'unassign');
  expect(await bulkQueueAction({ status: 'idle' }, form)).toMatchObject({ status: 'done', done: [42] });
  expect(bulkAction).toHaveBeenCalledWith(expect.anything(), { action: 'assign', numbers: [42], assigneeId: null });
});
