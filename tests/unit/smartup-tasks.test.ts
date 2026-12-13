import { expect, test } from 'vitest';
import { type McpCaller, McpUnavailableError } from '@/modules/hdc/api/mcp-client';
import { BillingUnavailableError } from '@/modules/hdu/billing/types';
import { createSmartupTasks, selectClientTasks, type ClientTask } from '@/modules/hdu/billing/tasks';

// Задачи клиента из таск-менеджера Smartup (план INT1, шаг INT1-3, решение 0434): маршруты и параметры, отбор
// конфиденциальных и старых закрытых, порядок, счётчики. Сеть подменена вызовами инструментов.

const NOW = new Date('2026-12-12T10:00:00Z');
type Call = { name: string; args: Record<string, unknown> };

function caller(answer: (call: Call) => unknown): { mcp: McpCaller; calls: Call[] } {
  const calls: Call[] = [];
  return { calls, mcp: { async callTool(name, args) { calls.push({ name, args }); return answer({ name, args }); } } };
}

const COLUMNS = ['task_id', 'task_no', 'title', 'status_id', 'status_name', 'priority_name', 'project_name', 'responsible_names', 'executor_names', 'deadline', 'is_overdue_name', 'created_on', 'is_confidential', 'is_overdue', 'deadline_date', 'resolved_date', 'created_date'];

test('два запроса: список с архивом по объекту client и закрытые по карточке объекта; лишние поля не берутся', async () => {
  const { mcp, calls } = caller(({ args }) =>
    args.route === '/biruni/ms/task_list:table'
      ? {
          columns: COLUMNS,
          rows: [
            [11, 'T-11', 'Не проводится накладная', 1, 'В работе', 'Высокий', 'Проект', 'Иванов', 'Петров', '10.12.2026', 'Да', '01.12.2026', 'N', 'Y', '10.12.2026', null, '01.12.2026'],
            [12, 'T-12', 'Секретная задача', 1, 'Новая', 'Средний', 'Проект', 'Иванов', 'Петров', null, 'Нет', '02.12.2026', 'Y', 'N', null, null, '02.12.2026'],
            [13, 'T-13', 'Старый отчёт', 2, 'Закрыто', 'Низкий', 'Проект', 'Иванов', 'Петров', null, 'Нет', '01.01.2026', 'N', 'N', null, '05.01.2026', '01.01.2026'],
            [14, 'T-14', 'Новый отчёт', 2, 'Закрыто', 'Низкий', 'Проект', 'Иванов', 'Петров', null, 'Нет', '01.11.2026', 'N', 'N', null, '20.11.2026', '01.11.2026'],
          ],
          total: 4,
        }
      : { columns: ['task_id', 'task_no', 'title', 'status_name', 'priority_name', 'deadline', 'is_overdue_name'], rows: [[13], [14]], total: 2 },
  );
  const result = await createSmartupTasks(mcp).listForClient(77, NOW);
  expect(calls).toEqual([
    {
      name: 'tasks_list',
      args: {
        route: '/biruni/ms/task_list:table',
        params: { object_type: 'client', object_id: 77, include_archived: 'Y' },
        extra_columns: ['is_confidential', 'is_overdue', 'deadline_date', 'resolved_date', 'created_date'],
        sort: ['-created_on'],
        limit: 100,
      },
    },
    { name: 'tasks_list', args: { route: '/biruni/ms/task_object:by_object', params: { object_type: 'client', object_id: 77, closed: 'Y' }, limit: 100 } },
  ]);
  expect(result.tasks.map((task) => task.taskId)).toEqual([11, 14]);
  expect(result.tasks[0]).toEqual({ taskId: 11, taskNo: 'T-11', title: 'Не проводится накладная', statusName: 'В работе', priorityName: 'Высокий', deadlineOn: '2026-12-10', isOverdue: true, isClosed: false, createdOn: '2026-12-01', resolvedOn: null });
  expect(result).toMatchObject({ open: 1, overdue: 1, capped: false });
  // Ответственные, исполнители и проект в портал не переносятся.
  expect(JSON.stringify(result)).not.toContain('Иванов');
});

test('нет признака конфиденциальности: задача скрыта; ответ не по договору и сбой сети: понятная ошибка', async () => {
  const noFlag = caller(({ args }) =>
    args.route === '/biruni/ms/task_list:table' ? { columns: ['task_id', 'title'], rows: [[21, 'Без признака']] } : { columns: ['task_id'], rows: [] },
  );
  expect((await createSmartupTasks(noFlag.mcp).listForClient(1, NOW)).tasks).toEqual([]);
  await expect(createSmartupTasks(caller(() => ({ rows: 'x' })).mcp).listForClient(1, NOW)).rejects.toMatchObject({ code: 'bad_response' });
  const down: McpCaller = { callTool: async () => { throw new McpUnavailableError('unavailable'); } };
  await expect(createSmartupTasks(down).listForClient(1, NOW)).rejects.toBeInstanceOf(BillingUnavailableError);
});

test('порядок: открытые первыми по сроку, без срока в конце, закрытые после', () => {
  const task = (taskId: number, over: Partial<ClientTask>): ClientTask => ({ taskId, taskNo: null, title: `t${taskId}`, statusName: null, priorityName: null, deadlineOn: null, isOverdue: false, isClosed: false, createdOn: '2026-12-01', resolvedOn: null, ...over });
  const result = selectClientTasks([task(1, { isClosed: true, resolvedOn: '2026-12-01' }), task(2, {}), task(3, { deadlineOn: '2026-12-20' }), task(4, { deadlineOn: '2026-12-15', isOverdue: true })], new Set(), true, NOW);
  expect(result.tasks.map((t) => t.taskId)).toEqual([4, 3, 2, 1]);
  expect(result).toMatchObject({ open: 3, overdue: 1, capped: true });
});
