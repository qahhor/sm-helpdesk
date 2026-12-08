import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startMockTelegram } from '../../scripts/mock-telegram.mjs';

// Ложный Telegram Bot API браузерных тестов (scripts/mock-telegram.mjs). Ежеминутный обход каналов (веха C7, поток Д)
// спрашивает getWebhookInfo: без этого метода заглушка отвечала 404, и журнал прогона заполняли предупреждения
// channel.telegram_webhook_info_failed (проверка браузерного прогона 08.12.2026).

let server: ReturnType<typeof startMockTelegram>;
let base = '';

beforeAll(async () => {
  server = startMockTelegram(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/botTEST`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const call = async (method: string, body: Record<string, unknown> = {}) =>
  (await fetch(`${base}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

test('getWebhookInfo: адрес из setWebhook, пустая очередь и без ошибок доставки; deleteWebhook очищает адрес', async () => {
  expect(await call('getWebhookInfo')).toEqual({ ok: true, result: { url: '', has_custom_certificate: false, pending_update_count: 0 } });
  expect(await call('setWebhook', { url: 'https://hub.example/api/webhooks/channels/key' })).toEqual({ ok: true, result: true });
  expect((await call('getWebhookInfo')).result).toMatchObject({ url: 'https://hub.example/api/webhooks/channels/key', pending_update_count: 0 });
  await call('deleteWebhook');
  expect((await call('getWebhookInfo')).result.url).toBe('');
});
