import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { replyToTicket } from '@/modules/hdt/api';
import { clientCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха CA, поток А (ТЗ 14.5, решение 0311): ответы клиента в обращениях, не больше 60 в час на пользователя
// (RATE_RULES.ticketReplyPerUser). 61-й ответ получает rate_limited со временем повтора и не записывается. Повтор уже
// записанного ответа с тем же ключом клиента предел не тратит (решение 0277, пункт 3). Предел свой у каждого клиента.

let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setAiClientForTests(new StubAiClient());
  setJobQueueForTests(new MemoryJobQueue());
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const replies = (ticketId: string, authorId: string) =>
  pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and author_id = $2 and author_type = 'client'`, [ticketId, authorId]).then((r) => r.rows[0].n as number);

test('14.5: 60 replies an hour pass, the 61st is rate_limited with retryAfterSec, a keyed retry and another client are not affected', async () => {
  const ctx = await clientCtx(f.aUser);
  const ticket = f.tickets.aOrg;
  const before = await replies(ticket.ticketId, f.aUser.userId);
  const keyed = randomUUID();
  for (let i = 1; i <= 60; i++) await replyToTicket(ctx, { number: ticket.number, body: `Ответ ${i}`, ...(i === 30 ? { clientKey: keyed } : {}) });
  expect(await replies(ticket.ticketId, f.aUser.userId)).toBe(before + 60);

  const refused = await replyToTicket(ctx, { number: ticket.number, body: 'Ответ 61' }).then(
    () => null,
    (error: unknown) => error as { code?: string; retryAfterSec?: number },
  );
  expect(refused?.code).toBe('rate_limited');
  expect(refused?.retryAfterSec).toBeGreaterThan(0);
  expect(refused?.retryAfterSec).toBeLessThanOrEqual(3600);
  expect(await replies(ticket.ticketId, f.aUser.userId)).toBe(before + 60);

  // Повтор записанного ответа с тем же ключом (виджет после сбоя сети): успех без второго сообщения и без расхода предела.
  await expect(replyToTicket(ctx, { number: ticket.number, body: 'Ответ 30', clientKey: keyed })).resolves.toBeUndefined();
  expect(await replies(ticket.ticketId, f.aUser.userId)).toBe(before + 60);
  // Новый ключ уже не проходит: предел исчерпан.
  await expect(replyToTicket(ctx, { number: ticket.number, body: 'Ответ 62', clientKey: randomUUID() })).rejects.toMatchObject({ code: 'rate_limited' });

  // Другой клиент той же организации отвечает в то же обращение: его предел свой.
  const admin = await clientCtx(f.aAdmin);
  await replyToTicket(admin, { number: ticket.number, body: 'Ответ администратора клиента' });
  expect(await replies(ticket.ticketId, f.aAdmin.userId)).toBe(1);
});
