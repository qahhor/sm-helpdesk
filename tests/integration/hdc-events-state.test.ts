import { expect, test } from 'vitest';
import { droppedEventsSince, EVENT_MAX_ATTEMPTS, eventsState } from '@/modules/hdc/api';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Наблюдение за очередью событий (план HDC1, шаг 7; разбор hdc К6): прямые тесты состояния очереди и счёта брошенных
// событий. Раньше их проверяли только косвенно через сигнал дежурным.

const SYSTEM = { type: 'system', job: 'ops.watch' } as const;
const NOW = new Date('2026-12-15T10:00:00Z');

test('eventsState: ждущие разбора и возраст самого старого; разобранные не считаются', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_domain_events`);
  expect(await eventsState(SYSTEM, NOW)).toEqual({ pending: 0, lagSec: 0 });
  const t = f.tickets.aOrg.ticketId;
  await pools.root.query(
    `insert into hdc_domain_events (org_id, ticket_id, kind, created_on, processed_on) values
       ($1, $2, 'status_changed', $3::timestamptz - interval '90 seconds', null),
       ($1, $2, 'status_changed', $3::timestamptz - interval '10 seconds', null),
       ($1, $2, 'status_changed', $3::timestamptz - interval '1 hour', $3::timestamptz)`,
    [f.orgA.orgId, t, NOW.toISOString()],
  );
  expect(await eventsState(SYSTEM, NOW)).toEqual({ pending: 2, lagSec: 90 });
});

test('droppedEventsSince: только брошенные после последней попытки и разобранные позже отметки', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_domain_events`);
  const t = f.tickets.aOrg.ticketId;
  const since = new Date(NOW.getTime() - 3600_000);
  await pools.root.query(
    `insert into hdc_domain_events (org_id, ticket_id, kind, attempts, processed_on) values
       ($1, $2, 'status_changed', $3, $4::timestamptz - interval '10 minutes'),
       ($1, $2, 'status_changed', $3, $4::timestamptz - interval '2 hours'),
       ($1, $2, 'status_changed', 1, $4::timestamptz - interval '10 minutes'),
       ($1, $2, 'status_changed', $3, null)`,
    [f.orgA.orgId, t, EVENT_MAX_ATTEMPTS, NOW.toISOString()],
  );
  expect(await droppedEventsSince(SYSTEM, since)).toBe(1);
});
