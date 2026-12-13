import 'server-only';
import { logEvent } from '@/lib/log';
import { BlockedAddressError, type GuardedPost, guardedPostJson, OutboundTimeoutError } from '@/security/outbound';

// Модуль hdc: клиент MCP портала (план INT1, шаг INT1-2, решение 0432). Портал вызывает закрытый список инструментов
// чужого сервера MCP (Smartup: биллинг и таск-менеджер; позже KotibAI). Экрана "подключить любой MCP" нет: адрес и
// токен задаёт окружение, имена инструментов задаёт код адаптера.
//
// Свой разбор JSON-RPC 2.0 без зависимостей, как у сервера портала (решение 0110). Транспорт Streamable HTTP: POST
// с телом JSON, ответ одним JSON или потоком SSE, номер сеанса из заголовка Mcp-Session-Id. Методы: initialize,
// notifications/initialized, tools/call. Сеть только через защищённый слой src/security/outbound.ts: https, внешние
// адреса, без переадресаций, 10 секунд, предел тела ответа.
//
// Ответ сервера считается недоверенным вводом: адаптер проверяет его своей схемой Zod. В ошибках и журнале нет ни
// токена, ни текста ответа: только код.

export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const MCP_TIMEOUT_MS = 10_000;
/** Ответ инструмента больше этого не читается: строки биллинга и задач короткие, 100 строк укладываются с запасом. */
export const MCP_RESPONSE_MAX_BYTES = 1024 * 1024;

/** Сервер не ответил или ответил не по протоколу. code: timeout, blocked_address, unreachable, http_<код>, rpc_<код>, bad_response. */
export class McpUnavailableError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Сервер MCP недоступен: ${code}`);
    this.name = 'McpUnavailableError';
    this.code = code;
  }
}

/** Инструмент ответил отказом (isError). Текст отказа не переносится: он мог прийти из данных. */
export class McpToolError extends Error {
  readonly code = 'tool_error';

  constructor(readonly tool: string) {
    super(`Инструмент MCP отказал: ${tool}`);
    this.name = 'McpToolError';
  }
}

export interface McpCaller {
  /** Вызов инструмента: structuredContent или JSON из первого текстового блока ответа. */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
}

export type McpClientConfig = {
  url: string;
  token: string;
  /** Портал сам работает на localhost: допускается http на localhost и 127.0.0.1 (ложный сервер в разработке). */
  allowLoopback: boolean;
  timeoutMs?: number;
  /** Подмена сети в тестах. */
  post?: GuardedPost;
  /** Код сервиса для журнала работы. */
  service?: string;
};

type RpcReply = { jsonrpc?: unknown; id?: unknown; result?: unknown; error?: { code?: unknown } };

const failureCode = (error: unknown): string =>
  error instanceof McpUnavailableError
    ? error.code
    : error instanceof OutboundTimeoutError || (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
      ? 'timeout'
      : error instanceof BlockedAddressError
        ? 'blocked_address'
        : 'unreachable';

/** Ответы JSON-RPC из тела: один объект JSON или события SSE с полями data. */
export function parseRpcBody(body: string, contentType: string | undefined): RpcReply[] {
  const parseOne = (text: string): RpcReply[] => {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new McpUnavailableError('bad_response');
    }
    const list = Array.isArray(value) ? value : [value];
    return list.filter((item): item is RpcReply => typeof item === 'object' && item !== null);
  };
  const sse = (contentType ?? '').toLowerCase().startsWith('text/event-stream') || /^(event|data|id|retry):/m.test(body.slice(0, 200));
  if (!sse) return parseOne(body);
  const replies: RpcReply[] = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data.trim()) replies.push(...parseOne(data));
  }
  return replies;
}

/** Содержимое ответа инструмента: structuredContent, иначе JSON первого текстового блока. */
function toolPayload(name: string, result: unknown): unknown {
  if (typeof result !== 'object' || result === null) throw new McpUnavailableError('bad_response');
  const r = result as { isError?: unknown; structuredContent?: unknown; content?: unknown };
  if (r.isError === true) throw new McpToolError(name);
  if (r.structuredContent !== undefined) return r.structuredContent;
  const first = Array.isArray(r.content) ? r.content.find((block) => typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text') : undefined;
  const text = first ? (first as { text?: unknown }).text : undefined;
  if (typeof text !== 'string') throw new McpUnavailableError('bad_response');
  try {
    return JSON.parse(text);
  } catch {
    throw new McpUnavailableError('bad_response');
  }
}

export function createMcpClient(cfg: McpClientConfig): McpCaller {
  const post = cfg.post ?? guardedPostJson;
  const guard = { allowLoopback: cfg.allowLoopback };
  const timeoutMs = cfg.timeoutMs ?? MCP_TIMEOUT_MS;
  const service = cfg.service ?? 'mcp';
  let nextId = 1;
  let session: { id: string | null; version: string } | null = null;

  const send = async (message: Record<string, unknown>, expectReply: boolean): Promise<{ reply: RpcReply | null; headers: Record<string, string> }> => {
    const headers: Record<string, string> = { authorization: `Bearer ${cfg.token}`, accept: 'application/json, text/event-stream' };
    if (session?.id) headers['mcp-session-id'] = session.id;
    if (session) headers['mcp-protocol-version'] = session.version;
    const response = await post(guard, cfg.url, { body: JSON.stringify(message), headers, timeoutMs, maxResponseBytes: MCP_RESPONSE_MAX_BYTES, readBody: true, responseHeaders: ['content-type', 'mcp-session-id'] });
    if (!expectReply) {
      if (response.status >= 200 && response.status < 300) return { reply: null, headers: response.headers ?? {} };
      throw new McpUnavailableError(`http_${response.status}`);
    }
    if (response.status !== 200) throw new McpUnavailableError(`http_${response.status}`);
    if (response.body === undefined) throw new McpUnavailableError('bad_response');
    const replies = parseRpcBody(response.body, response.headers?.['content-type']);
    const reply = replies.find((item) => item.id === message.id);
    if (!reply) throw new McpUnavailableError('bad_response');
    if (reply.error) throw new McpUnavailableError(`rpc_${typeof reply.error.code === 'number' ? reply.error.code : 'unknown'}`);
    return { reply, headers: response.headers ?? {} };
  };

  const initialize = async (): Promise<void> => {
    session = null;
    const { reply, headers } = await send(
      { jsonrpc: '2.0', id: nextId++, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'smartup-hub', version: '1' } } },
      true,
    );
    const version = (reply?.result as { protocolVersion?: unknown } | undefined)?.protocolVersion;
    session = { id: headers['mcp-session-id'] ?? null, version: typeof version === 'string' && version.length <= 20 ? version : MCP_PROTOCOL_VERSION };
    await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
  };

  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const { reply } = await send({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } }, true);
    return toolPayload(name, reply?.result);
  };

  return {
    async callTool(name, args) {
      const started = Date.now();
      try {
        if (!session) await initialize();
        let payload: unknown;
        try {
          payload = await call(name, args);
        } catch (error) {
          // Сеанс истёк на стороне сервера (по спецификации 404 на запрос с номером сеанса): один повтор с новым сеансом.
          if (!(error instanceof McpUnavailableError && error.code === 'http_404' && session?.id)) throw error;
          await initialize();
          payload = await call(name, args);
        }
        logEvent('info', 'mcp.client_call', { service, tool: name, ms: Date.now() - started });
        return payload;
      } catch (error) {
        if (error instanceof McpToolError) {
          logEvent('warn', 'mcp.client_refused', { service, tool: name });
          throw error;
        }
        const code = failureCode(error);
        logEvent('warn', 'mcp.client_failed', { service, tool: name, error: code });
        if (!(error instanceof McpUnavailableError)) session = null;
        throw error instanceof McpUnavailableError ? error : new McpUnavailableError(code);
      }
    },
  };
}
