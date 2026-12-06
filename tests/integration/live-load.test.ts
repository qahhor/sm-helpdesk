import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { liveStreamCount, openEventStream } from '@/modules/hdc/api';
import { setListenFactoryForTests } from '@/modules/hdc/testing';
import { appUrl, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C3, поток Б (ТЗ 19.19 "500 одновременных потоков без ошибок", 19.20 "доставка сообщения в чате не позже
// 2 секунд в 95% случаев при 500 потоках"; план C3, задача 11). Нагрузка на раздачу одного процесса web: 500 потоков,
// настоящая база и NOTIFY. Прокси (Caddy, Cloudflare) здесь не участвуют: их замер на staging (условие запуска чата).

const STREAMS = 500;
const ROUNDS = 10;

beforeEach(() => setListenFactoryForTests(() => new Client({ connectionString: appUrl })));
afterEach(() => setListenFactoryForTests(null));

test('500 потоков: ни одной ошибки, сигнал о сообщении доходит до 95% подписчиков не позже 2 секунд', { timeout: 120_000 }, async () => {
  const f = await seedTwoOrgs();
  const ticketId = f.tickets.aOrg.ticketId;
  const controllers: AbortController[] = [];
  // Время прихода сигнала "changed" по раунду для каждого потока.
  const arrivals: number[][] = Array.from({ length: ROUNDS }, () => []);
  let round = -1;
  let ready = 0;
  const errors: string[] = [];
  for (let i = 0; i < STREAMS; i++) {
    const controller = new AbortController();
    controllers.push(controller);
    // Разные пользователи: предел 3 потока на пользователя не мешает замеру.
    const response = openEventStream({ signal: controller.signal, userId: randomUUID(), staff: true, ticketId, queue: false, resumed: false, recheck: async () => true });
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      const reader = response.body!.getReader();
      for (;;) {
        const chunk = await reader.read().catch((error: unknown) => (errors.push(String(error)), { done: true, value: undefined }));
        if (chunk.done) return;
        buffer += decoder.decode(chunk.value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const kind = /^event: (.+)$/m.exec(buffer.slice(0, cut))?.[1];
          buffer = buffer.slice(cut + 2);
          if (kind === 'ready') ready += 1;
          else if (kind === 'limit') errors.push('limit');
          else if (kind === 'changed' && round >= 0) arrivals[round]!.push(Date.now());
        }
      }
    })();
  }
  const until = async (check: () => boolean, ms: number) => {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  };
  await until(() => ready === STREAMS, 10_000);
  expect(ready).toBe(STREAMS);
  expect(liveStreamCount()).toBeGreaterThanOrEqual(STREAMS);
  await new Promise((r) => setTimeout(r, 500));
  const latencies: number[] = [];
  for (let r = 0; r < ROUNDS; r++) {
    round = r;
    const sent = Date.now();
    await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body) values ($1, $2, $3, 'staff', $4)`, [f.orgA.orgId, ticketId, f.l1.userId, `Нагрузка ${r}`]);
    await until(() => arrivals[r]!.length >= STREAMS, 5_000);
    latencies.push(...arrivals[r]!.map((at) => at - sent), ...Array.from({ length: STREAMS - arrivals[r]!.length }, () => Number.POSITIVE_INFINITY));
  }
  for (const c of controllers) c.abort();
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)]!;
  console.info(`Нагрузка потоков: ${STREAMS} потоков, ${ROUNDS} сообщений, p95 ${p95} мс, максимум ${latencies.at(-1)} мс`);
  expect(errors).toEqual([]);
  expect(p95).toBeLessThanOrEqual(2000);
});
