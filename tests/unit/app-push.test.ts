import { createHmac } from 'node:crypto';
import { expect, test } from 'vitest';
import { type AppPushEvent, appPushOutcome, appPushSignature, createHttpAppPushSender } from '@/modules/hdn/app-push';

// Событие push в приложении Smartup через сервер Smartup (план MOB1, решение 0410): подпись, разбор ответа и запрос.

const event: AppPushEvent = {
  id: '0193a1b2-0000-7000-8000-000000000001',
  event: 'ticket.notice',
  server: 'main',
  subject: 'smartup-user-7',
  kind: 'ticket_reply',
  ticket: { number: 1042, title: 'Не печатается накладная' },
  text: { title: 'SUP-1042 · Не печатается накладная', body: 'Новый ответ поддержки' },
  locale: 'ru',
  unread: 3,
  url: 'https://hub.example/ru/m/report?mode=ticket&n=1042',
  sentAt: '2026-12-12T10:00:00.000Z',
};

test('подпись: HMAC-SHA256 от "время.тело" секретом сервера, время в заголовке', () => {
  const body = JSON.stringify(event);
  const expected = createHmac('sha256', 's3cret').update(`1765533600.${body}`).digest('hex');
  expect(appPushSignature('s3cret', 1765533600, body)).toBe(`t=1765533600,v1=${expected}`);
  // Другое время или другой секрет: другая подпись.
  expect(appPushSignature('s3cret', 1765533601, body)).not.toBe(appPushSignature('s3cret', 1765533600, body));
  expect(appPushSignature('other', 1765533600, body)).not.toBe(appPushSignature('s3cret', 1765533600, body));
});

test('ответ сервера Smartup: 2xx принято, 404 и 410 нет устройства, 408, 429 и 5xx повтор, прочее отказ', () => {
  expect(appPushOutcome(200)).toEqual({ kind: 'sent' });
  expect(appPushOutcome(202)).toEqual({ kind: 'sent' });
  expect(appPushOutcome(404)).toEqual({ kind: 'no_device' });
  expect(appPushOutcome(410)).toEqual({ kind: 'no_device' });
  for (const status of [408, 429, 500, 503]) expect(appPushOutcome(status)).toEqual({ kind: 'retry', status });
  for (const status of [301, 400, 401, 403, 422]) expect(appPushOutcome(status)).toEqual({ kind: 'rejected', status });
});

test('запрос: POST JSON защищённым слоем с подписью и ключом повтора; нет ответа: повтор', async () => {
  const calls: { url: string; body: string; headers: Record<string, string> | undefined; allowLoopback: boolean }[] = [];
  const sender = createHttpAppPushSender('https://hub.example', async (cfg, url, opts) => {
    calls.push({ url: String(url), body: opts.body, headers: opts.headers, allowLoopback: cfg.allowLoopback });
    return { status: 204 };
  });
  const now = new Date('2026-12-12T10:00:00Z');
  expect(await sender.send({ url: 'https://smartup.example/hub/push', secret: 's3cret', event, now })).toEqual({ kind: 'sent' });
  expect(calls).toHaveLength(1);
  const call = calls[0]!;
  expect(call.allowLoopback).toBe(false);
  expect(JSON.parse(call.body)).toEqual(event);
  expect(call.headers?.['x-hub-signature']).toBe(appPushSignature('s3cret', now.getTime() / 1000, call.body));
  expect(call.headers?.['idempotency-key']).toBe(event.id);
  // Текста ответа сотрудника в событии нет по устройству типа: только номер, тема и строка о событии.
  const failing = createHttpAppPushSender('https://hub.example', async () => {
    throw new Error('ECONNRESET');
  });
  expect(await failing.send({ url: 'https://smartup.example/hub/push', secret: 's', event, now })).toEqual({ kind: 'retry', status: null });
});
