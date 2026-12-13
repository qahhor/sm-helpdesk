import { expect, test } from 'vitest';
import { createMcpClient, McpToolError, McpUnavailableError } from '@/modules/hdc/api/mcp-client';
import type { GuardedPost, GuardedPostOptions } from '@/security/outbound';

// Клиент MCP портала (план INT1, шаг INT1-2, решение 0432): свой разбор JSON-RPC без зависимостей, только через
// защищённый сетевой слой. Сеть подменяется: проверяется порядок запросов, заголовки, разбор JSON и потока SSE, ошибки.

type Sent = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

function fakePost(replies: ((body: Record<string, unknown>) => { status: number; body?: string; headers?: Record<string, string> })[]): { post: GuardedPost; sent: Sent[] } {
  const sent: Sent[] = [];
  const post: GuardedPost = async (_cfg, input, opts: GuardedPostOptions) => {
    const body = JSON.parse(opts.body) as Record<string, unknown>;
    sent.push({ url: String(input), body, headers: opts.headers ?? {} });
    const reply = replies.shift();
    if (!reply) throw new Error('лишний запрос');
    return reply(body);
  };
  return { post, sent };
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({ status: 200, body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });
const initOk = (id: unknown) => ({ jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'smartup', version: '1' } } });

test('вызов инструмента: initialize, уведомление, tools/call с номером сеанса и версией протокола; ответ structuredContent', async () => {
  const { post, sent } = fakePost([
    (b) => json(initOk(b.id), { 'mcp-session-id': 'sess-1' }),
    () => ({ status: 202, body: '', headers: {} }),
    (b) => json({ jsonrpc: '2.0', id: b.id, result: { structuredContent: { rows: [[1]] }, content: [{ type: 'text', text: '{"rows":[[2]]}' }] } }),
  ]);
  const client = createMcpClient({ url: 'https://mcp.smartup.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post });
  await expect(client.callTool('billing_list', { route: '/billing/bln/instance_list:table' })).resolves.toEqual({ rows: [[1]] });
  expect(sent.map((s) => s.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
  expect(sent[0]!.headers.authorization).toBe('Bearer secret-token-1234567890');
  expect(sent[0]!.headers.accept).toBe('application/json, text/event-stream');
  expect(sent[0]!.body.params).toMatchObject({ protocolVersion: '2025-06-18', clientInfo: { name: 'smartup-hub' } });
  expect(sent[1]!.body.id).toBeUndefined();
  expect(sent[2]!.headers['mcp-session-id']).toBe('sess-1');
  expect(sent[2]!.headers['mcp-protocol-version']).toBe('2025-06-18');
  expect(sent[2]!.body.params).toEqual({ name: 'billing_list', arguments: { route: '/billing/bln/instance_list:table' } });
});

test('второй вызов идёт без повторного initialize; ответ потоком SSE и текстом JSON в content', async () => {
  const { post, sent } = fakePost([
    (b) => json(initOk(b.id)),
    () => ({ status: 202 }),
    (b) => ({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: b.id, result: { content: [{ type: 'text', text: '{"total":3}' }] } })}\n\n` }),
    (b) => json({ jsonrpc: '2.0', id: b.id, result: { structuredContent: { total: 4 } } }),
  ]);
  const client = createMcpClient({ url: 'https://mcp.smartup.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post });
  await expect(client.callTool('billing_read', {})).resolves.toEqual({ total: 3 });
  await expect(client.callTool('billing_read', {})).resolves.toEqual({ total: 4 });
  expect(sent.map((s) => s.body.method)).toEqual(['initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
});

test('ошибки: отказ инструмента, ошибка JSON-RPC, HTTP 401, ответ не по договору', async () => {
  const refused = fakePost([(b) => json(initOk(b.id)), () => ({ status: 202 }), (b) => json({ jsonrpc: '2.0', id: b.id, result: { isError: true, content: [{ type: 'text', text: 'нет прав на экран' }] } })]);
  await expect(createMcpClient({ url: 'https://m.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post: refused.post }).callTool('billing_list', {})).rejects.toBeInstanceOf(McpToolError);

  const rpc = fakePost([(b) => json({ jsonrpc: '2.0', id: b.id, error: { code: -32601, message: 'нет метода' } })]);
  await expect(createMcpClient({ url: 'https://m.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post: rpc.post }).callTool('x', {})).rejects.toMatchObject({ code: 'rpc_-32601' });

  const denied = fakePost([() => ({ status: 401, body: '' })]);
  const error = await createMcpClient({ url: 'https://m.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post: denied.post })
    .callTool('x', {})
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(McpUnavailableError);
  expect(error).toMatchObject({ code: 'http_401' });
  // Токена в тексте ошибки нет.
  expect(String((error as Error).message)).not.toContain('secret-token');

  const garbage = fakePost([() => ({ status: 200, body: 'не JSON', headers: { 'content-type': 'application/json' } })]);
  await expect(createMcpClient({ url: 'https://m.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post: garbage.post }).callTool('x', {})).rejects.toMatchObject({ code: 'bad_response' });
});

test('сеанс истёк (404 на вызов с номером сеанса): один повтор с новым initialize', async () => {
  const { post, sent } = fakePost([
    (b) => json(initOk(b.id), { 'mcp-session-id': 'old' }),
    () => ({ status: 202 }),
    () => ({ status: 404, body: '' }),
    (b) => json(initOk(b.id), { 'mcp-session-id': 'new' }),
    () => ({ status: 202 }),
    (b) => json({ jsonrpc: '2.0', id: b.id, result: { structuredContent: { ok: true } } }),
  ]);
  const client = createMcpClient({ url: 'https://m.example/mcp', token: 'secret-token-1234567890', allowLoopback: false, post });
  await expect(client.callTool('x', {})).resolves.toEqual({ ok: true });
  expect(sent.at(-1)!.headers['mcp-session-id']).toBe('new');
});
