import 'server-only';
import { type McpCaller, McpToolError } from '@/modules/hdc/api/mcp-client';
import { billingDate, flag, positive, rowsOf, text } from './smartup';
import { BillingUnavailableError } from './types';

// Модуль hdu: задачи клиента из таск-менеджера Smartup через сервер MCP Smartup (план INT1, шаг INT1-3, решение 0434).
// Живой запрос при открытии вкладки, в базе портала не хранится. Задачи связаны с клиентом Smartup (объект client,
// идентификатор client_person_id из снимка биллинга). Конфиденциальные задачи не показываются, закрытые только за 180
// дней. Описание, участники и комментарии не читаются: только номер, название, статус, приоритет, срок и просрочка.

const LIST_ROUTE = '/biruni/ms/task_list:table';
const CLOSED_ROUTE = '/biruni/ms/task_object:by_object';
const LIST_EXTRA = ['is_confidential', 'is_overdue', 'deadline_date', 'resolved_date', 'created_date'];
/** Сколько задач берётся за один запрос: больше одной страницы Smartup не читается. */
export const CLIENT_TASKS_LIMIT = 100;
/** Закрытые задачи показываются за последние 180 дней. */
export const CLOSED_TASKS_DAYS = 180;

export type ClientTask = {
  taskId: number;
  taskNo: string | null;
  title: string;
  statusName: string | null;
  priorityName: string | null;
  /** Срок 'ГГГГ-ММ-ДД'. */
  deadlineOn: string | null;
  isOverdue: boolean;
  isClosed: boolean;
  createdOn: string | null;
  resolvedOn: string | null;
};

export type ClientTasks = { tasks: ClientTask[]; open: number; overdue: number; capped: boolean };

export interface TaskDirectory {
  readonly enabled: boolean;
  /** Задачи клиента Smartup: открытые и закрытые за 180 дней, без конфиденциальных. */
  listForClient(clientPersonId: number, now: Date): Promise<ClientTasks>;
}

const DAY_MS = 86_400_000;

/** Отбор и порядок: без конфиденциальных, закрытые не старше 180 дней; открытые первыми, внутри по сроку. */
export function selectClientTasks(rows: ClientTask[], confidential: Set<number>, capped: boolean, now: Date): ClientTasks {
  const since = new Date(now.getTime() - CLOSED_TASKS_DAYS * DAY_MS).toISOString().slice(0, 10);
  const tasks = rows
    .filter((task) => !confidential.has(task.taskId))
    .filter((task) => !task.isClosed || (task.resolvedOn ?? task.createdOn ?? '') >= since)
    .sort((a, b) => Number(a.isClosed) - Number(b.isClosed) || (a.deadlineOn ?? '9999').localeCompare(b.deadlineOn ?? '9999') || b.taskId - a.taskId);
  const open = tasks.filter((task) => !task.isClosed);
  return { tasks, open: open.length, overdue: open.filter((task) => task.isOverdue).length, capped };
}

export function createSmartupTasks(mcp: McpCaller): TaskDirectory {
  const call = async (args: Record<string, unknown>): Promise<unknown> => {
    try {
      return await mcp.callTool('tasks_list', args);
    } catch (error) {
      throw new BillingUnavailableError(error instanceof McpToolError ? 'refused' : 'unavailable');
    }
  };

  return {
    enabled: true,
    async listForClient(clientPersonId, now) {
      const object = { object_type: 'client', object_id: clientPersonId };
      // Архив скрыт без include_archived: завершённые задачи на этом сервере уходят в статус "Архив".
      const listed = rowsOf(await call({ route: LIST_ROUTE, params: { ...object, include_archived: 'Y' }, extra_columns: LIST_EXTRA, sort: ['-created_on'], limit: CLIENT_TASKS_LIMIT }));
      // Закрытые (Закрыто, Отменен, Архив) отдаёт только карточка объекта с closed=Y: признака закрытия в списке нет.
      const closedRows = rowsOf(await call({ route: CLOSED_ROUTE, params: { ...object, closed: 'Y' }, limit: CLIENT_TASKS_LIMIT }));
      const closed = new Set(closedRows.flatMap((row) => positive(row.task_id) ?? []));
      const confidential = new Set<number>();
      const tasks = listed.flatMap((row): ClientTask[] => {
        const taskId = positive(row.task_id);
        const title = text(row.title, 300);
        if (!taskId || !title) return [];
        if (flag(row.is_confidential) !== false) confidential.add(taskId);
        return [
          {
            taskId,
            taskNo: text(row.task_no, 40),
            title,
            statusName: text(row.status_name, 100),
            priorityName: text(row.priority_name, 100),
            deadlineOn: billingDate(row.deadline_date) ?? billingDate(row.deadline),
            isOverdue: flag(row.is_overdue) === true,
            isClosed: closed.has(taskId),
            createdOn: billingDate(row.created_date) ?? billingDate(row.created_on),
            resolvedOn: billingDate(row.resolved_date),
          },
        ];
      });
      return selectClientTasks(tasks, confidential, listed.length >= CLIENT_TASKS_LIMIT, now);
    },
  };
}

/** Заглушка для тестов и стенда: задачи по клиенту, failWith заставляет падать. */
export class MemoryTasks implements TaskDirectory {
  readonly enabled = true;
  readonly byClient = new Map<number, ClientTask[]>();
  readonly confidential = new Set<number>();
  failWith: 'unavailable' | 'refused' | null = null;
  readonly calls: number[] = [];

  async listForClient(clientPersonId: number, now: Date): Promise<ClientTasks> {
    this.calls.push(clientPersonId);
    if (this.failWith) throw new BillingUnavailableError(this.failWith);
    return selectClientTasks(this.byClient.get(clientPersonId) ?? [], this.confidential, false, now);
  }
}
