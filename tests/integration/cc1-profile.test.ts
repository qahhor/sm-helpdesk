import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { orgTimeline } from '@/modules/hdh/api/timeline';
import { contactBoard, contactCommand } from '@/modules/hdt/api/contacts';
import { stageImport, runContactJobs, finishImport } from '@/modules/hdt/api/contact-jobs';
import { staffCtx, staffWithRole } from './helpers/auth';
import { myCallCard, setStaffExtension } from '@/modules/hdh/api/calls';
import { processInbound } from '@/modules/hdh/api/jobs';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { CHANNEL_SYSTEM, channelsPerTest } from './helpers/channels';
import { captureQueries, scansOf } from './helpers/bulk';
import { pools } from './helpers/db';
import { nowS, pbxAccount, postPbx, setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

// Опциональный замер локальных API. Без ожидания таймера очереди, HTTP, браузера и внешней АТС.
test.skipIf(process.env.CC1_PROFILE !== '1')(
  'П29. 50 сотрудников, 100 000 звонков и 10 000 входных строк',
  async ({ onTestFinished }) => {
    const f = await seedTwoOrgs();
    const orgId = f.orgA.orgId;
    const admin = staffCtx(f.adminStaff);
    const { accountId: account, key } = await pbxAccount();
    const pbx = new MemoryPbx();
    setPbxForTests(pbx);
    onTestFinished(() => setPbxForTests(null));
    await pools.root.query(
      `insert into hdu_contact_identities (user_id,kind,external_id,display_name,verified,verified_on,source)
       values ($1,'phone','+998901110301','','linked',now(),'staff')`,
      [f.aUser.userId],
    );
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
    // После массовой загрузки не зависим от момента запуска автоанализа PostgreSQL.
    await pools.root.query('analyze hdh_calls');
    const people = [];
    for (let i = 0; i < 50; i++) {
      const ctx = staffCtx(await staffWithRole('care'));
      const ref = await contactCommand(ctx, { kind: 'start', orgId, commandId: randomUUID(), channel: 'phone', goal: 'check' });
      const extension = String(200 + i);
      const uuid = randomUUID();
      pbx.known.add(uuid);
      await setStaffExtension(admin, { userId: ctx.actor.userId, extension });
      people.push({ ctx, ref, extension, uuid });
    }
    const times = { card: [] as number[], timeline: [] as number[], save: [] as number[], board: [] as number[] };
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
    // Отдельная волна из 50 входящих. Разбираем только своё событие, без ожидания опроса в браузере.
    await Promise.all(
      people.map(async ({ ctx, extension, uuid }) => {
        const event = { uuid, direction: 'inbound', event: 'call-answered', date: nowS(), caller: '998901110301', callee: extension };
        const start = performance.now();
        expect((await postPbx(key, event)).status).toBe(200);
        const result = await pools.root.query<{ inbound_id: string }>(
          "select inbound_id from hdh_inbound where account_id=$1 and raw->>'callId'=$2",
          [account, uuid],
        );
        expect(result.rows).toHaveLength(1);
        await processInbound(CHANNEL_SYSTEM, result.rows[0]!.inbound_id);
        const card = await myCallCard(ctx);
        times.card.push(performance.now() - start);
        expect(card).toMatchObject({ status: 'answered', hint: { orgId, userId: f.aUser.userId } });
        return card!.callId;
      }),
    ).then((ids) => expect(new Set(ids).size).toBe(50));
    // План читаем отдельно от замеров, под тем же сотрудником, на заполненной истории.
    const ctx = people[0]!.ctx;
    const { queries } = await captureQueries(() => orgTimeline(ctx, orgId, {}));
    const page = queries.find((q) => /\bfrom\s+hdh_calls\b/i.test(q.text))!;
    const reads = (await scansOf(ctx.actor, page, 'hdh_calls')).filter((r) => r.loops > 0);
    expect(reads.length).toBeGreaterThan(0);
    console.info('CC1 hdh_calls', JSON.stringify(reads));
    const p95 = (ms: number[]) => Math.ceil(ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1]!);
    console.info(
      'CC1 P95 ms',
      JSON.stringify({ card: p95(times.card), timeline: p95(times.timeline), save: p95(times.save), board: p95(times.board), importMs }),
    );
  },
  150000,
);
