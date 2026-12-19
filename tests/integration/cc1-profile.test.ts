import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { stageImport, runContactJobs, finishImport } from '@/modules/hdt/api/contact-jobs';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelAccount } from './helpers/history';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

// Опциональный замер локальных API. Без ожидания таймера очереди, HTTP, браузера и внешней АТС.
test.skipIf(process.env.CC1_PROFILE !== '1')(
  'П29. 50 сотрудников, 100 000 звонков и 10 000 входных строк',
  async () => {
    const f = await seedTwoOrgs();
    const orgId = f.orgA.orgId;
    const admin = staffCtx(f.adminStaff);
    const account = await channelAccount('pbx');
    await setSetting('cc1.enabled', true);
    await setSetting('cc1.org_ids', [orgId]);
    const calls = await pools.root.query(
      `insert into hdh_calls
    (account_id,external_call_id,direction,org_id,status,started_on,answered_on,ended_on,duration_s)
    select $1,'sample-'||n,'in',$2,'ended',stamp,stamp,stamp+interval '1 second',1
    from (select n, now()-n*interval '1 minute' stamp from generate_series(1,100000) n) history`,
      [account, orgId],
    );
    expect(calls.rowCount).toBe(100000);
    const people = [];
    for (let i = 0; i < 50; i++) {
      const ctx = staffCtx(await staffWithRole('care'));
      const ref = await contactCommand(ctx, { kind: 'start', orgId, commandId: randomUUID(), channel: 'phone', goal: 'check' });
      people.push({ ctx, ref });
    }
    const times = { timeline: [] as number[], save: [] as number[], board: [] as number[] };
    const id = randomUUID();
    const due = new Date(Date.now() + 86400000).toISOString();
    const csv = ['organization,contact,goal,due', ...Array(500).fill([orgId, f.aUser.userId, 'check', due].join(','))].join('\n');
    const plan = { name: 'Проверка повторов', goal: 'check', mode: 'manual', ids: [], limit: 1, team: [f.care.userId], due };
    async function prepare() {
      const start = performance.now();
      for (let part = 0; part < 20; part++) await stageImport(admin, { plan, id, part, total: 10000, csv });
      await runContactJobs({ type: 'system', job: 'contact.process' });
      expect(await finishImport(admin, id)).toBeTruthy();
      return Math.round(performance.now() - start);
    }
    const [importMs] = await Promise.all([
      prepare(),
      Promise.all(
        people.map(async ({ ctx, ref }) => {
          let start = performance.now();
          const timeline = await orgTimeline(ctx, orgId, {});
          times.timeline.push(performance.now() - start);
          expect(timeline?.rows).toHaveLength(20);
          start = performance.now();
          const saved = await contactCommand(ctx, {
            kind: 'save',
            orgId,
            ...ref,
            commandId: randomUUID(),
            checked: ['hello'],
            path: [],
          });
          times.save.push(performance.now() - start);
          start = performance.now();
          const board = await contactBoard(ctx, { id: ref.id });
          times.board.push(performance.now() - start);
          expect(board.contacts[0]?.version).toBe(saved.version);
        }),
      ),
    ]);
    const p95 = (ms: number[]) => Math.ceil(ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1]!);
    console.info(
      'CC1 P95 ms',
      JSON.stringify({ timeline: p95(times.timeline), save: p95(times.save), board: p95(times.board), importMs }),
    );
  },
  150000,
);
