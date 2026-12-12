import 'server-only';
import { getEnv } from '@/env';
import { createMcpClient, type McpCaller } from '@/modules/hdc/api/mcp-client';
import { LOOPBACK_HOSTS } from '@/security/outbound';
import { createSmartupBilling } from './smartup';
import { createSmartupTasks, type TaskDirectory } from './tasks';
import { type BillingDirectory, BillingUnavailableError } from './types';

// Модуль hdu: выбор биллинга Smartup по окружению (план INT1, шаг INT1-2, решения 0432, 0433). Пара SMARTUP_MCP_URL и
// SMARTUP_MCP_TOKEN включает настоящую реализацию через сервер MCP Smartup; без пары биллинг выключен и не делает ни
// одного сетевого запроса. Клиент MCP один на процесс: его же берут задачи клиента (INT1-3).

const disabled: BillingDirectory = {
  enabled: false,
  async search() {
    throw new BillingUnavailableError('not_connected');
  },
  async read() {
    throw new BillingUnavailableError('not_connected');
  },
};

const shared = globalThis as typeof globalThis & { __hubSmartupMcp?: { key: string; mcp: McpCaller }; __hubTestBilling?: BillingDirectory | null; __hubTestSmartupMcp?: McpCaller | null; __hubTestTasks?: TaskDirectory | null };

/** Клиент сервера MCP Smartup или null, если адрес и токен не заданы. */
export function smartupMcp(): McpCaller | null {
  if (shared.__hubTestSmartupMcp) return shared.__hubTestSmartupMcp;
  const env = getEnv();
  if (!env.SMARTUP_MCP_URL || !env.SMARTUP_MCP_TOKEN) return null;
  const key = `${env.SMARTUP_MCP_URL}\n${env.SMARTUP_MCP_TOKEN}`;
  if (shared.__hubSmartupMcp?.key !== key)
    shared.__hubSmartupMcp = {
      key,
      mcp: createMcpClient({ url: env.SMARTUP_MCP_URL, token: env.SMARTUP_MCP_TOKEN, allowLoopback: LOOPBACK_HOSTS.has(new URL(env.HUB_URL).hostname), service: 'smartup' }),
    };
  return shared.__hubSmartupMcp.mcp;
}

export function getBilling(): BillingDirectory {
  if (shared.__hubTestBilling) return shared.__hubTestBilling;
  const mcp = smartupMcp();
  return mcp ? createSmartupBilling(mcp) : disabled;
}

const tasksDisabled: TaskDirectory = {
  enabled: false,
  async listForClient() {
    throw new BillingUnavailableError('not_connected');
  },
};

/** Задачи клиента из таск-менеджера Smartup (INT1-3, решение 0434): тот же клиент MCP, без пары переменных выключены. */
export function getTasks(): TaskDirectory {
  if (shared.__hubTestTasks) return shared.__hubTestTasks;
  const mcp = smartupMcp();
  return mcp ? createSmartupTasks(mcp) : tasksDisabled;
}

/** Подменяет задачи клиента в тестах. null возвращает настоящую реализацию. */
export function setTasksForTests(tasks: TaskDirectory | null): void {
  shared.__hubTestTasks = tasks;
}

/** Подменяет биллинг в тестах. null возвращает настоящую реализацию. */
export function setBillingForTests(billing: BillingDirectory | null): void {
  shared.__hubTestBilling = billing;
}

/** Подменяет клиент MCP Smartup в тестах (биллинг и задачи поверх него). null возвращает настоящий. */
export function setSmartupMcpForTests(mcp: McpCaller | null): void {
  shared.__hubTestSmartupMcp = mcp;
}

export { MemoryBilling } from './memory';
export { type BillingDirectory, type BillingFailure, type BillingInstance, type BillingInstanceSummary, type BillingLicence, BillingUnavailableError } from './types';
export { type ClientTask, type ClientTasks, MemoryTasks, type TaskDirectory } from './tasks';
