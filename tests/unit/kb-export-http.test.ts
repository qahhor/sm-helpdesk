import { beforeEach, expect, test, vi } from 'vitest';
import { POST } from '@/app/api/kb/exports/route';
import { HdkError } from '@/modules/hdk/error';

const deps = vi.hoisted(() => ({ currentClient: vi.fn(), currentStaff: vi.fn(), requestKbExport: vi.fn() }));
vi.mock('@/env', () => ({ env: { HUB_URL: 'https://hub.example' } }));
vi.mock('@/modules/hdu/api', () => ({ currentClient: deps.currentClient, currentStaff: deps.currentStaff }));
vi.mock('@/modules/hdk/api/exports', () => ({ requestKbExport: deps.requestKbExport }));

const input = { target: 'article', number: 1, locale: 'ru', format: 'pdf' };
const makeRequest = (body = JSON.stringify(input), origin = 'https://hub.example') =>
  new Request('https://hub.example/api/kb/exports', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body });

beforeEach(() => {
  vi.resetAllMocks();
  deps.currentClient.mockResolvedValue(null);
  deps.currentStaff.mockResolvedValue(null);
});

test('постановка требует сессии и запроса с портала', async () => {
  expect((await POST(makeRequest('{}', 'https://other.example'))).status).toBe(403);
  expect(deps.currentClient).not.toHaveBeenCalled();
  expect((await POST(makeRequest())).status).toBe(401);
  expect(deps.requestKbExport).not.toHaveBeenCalled();
});

test('отвечает 202 после записи и передаёт сервису только актора сессии', async () => {
  const actor = { type: 'staff', userId: 'staff', staffRole: 'care' };
  deps.currentStaff.mockResolvedValue({ actor });
  deps.requestKbExport.mockResolvedValue({ exportId: 'job', status: 'queued' });
  const response = await POST(makeRequest());
  expect(response.status).toBe(202);
  expect(response.headers.get('cache-control')).toMatch(/no-store/);
  expect(await response.json()).toEqual({ exportId: 'job', status: 'queued' });
  expect(deps.requestKbExport).toHaveBeenCalledWith(actor, input);
});

test('неверное тело отклоняется, недоступная цель возвращает 404', async () => {
  deps.currentClient.mockResolvedValue({ actor: { type: 'client' } });
  expect((await POST(makeRequest('{'))).status).toBe(400);
  expect((await POST(makeRequest('x'.repeat(4097)))).status).toBe(413);
  expect(deps.requestKbExport).not.toHaveBeenCalled();
  deps.requestKbExport.mockRejectedValue(new HdkError('not_found'));
  expect((await POST(makeRequest())).status).toBe(404);
  expect(deps.currentStaff).not.toHaveBeenCalled();
});
