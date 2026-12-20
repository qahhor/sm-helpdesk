import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  compatibleCampaignScriptTx,
  defaultChecklist,
  editScript,
  flowFor,
  listScripts,
  scriptOptionsTx,
  scriptTx,
} from '@/modules/hdr/api/contact-scripts';
import { contactScripts } from '@/modules/hdr/schema';
import { withActor } from '@/db/with-actor';
import { staffCtx } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

test('СК-03, СК-04. Проверка владельцем, независимая публикация и замена только своей области', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  await setSetting('cc1.enabled', true);
  const goal = 'risk';
  for (const checklist of [{ hello: 'required' }, { ...defaultChecklist, identity: 'recommended' }]) {
    await expect(editScript(care, { kind: 'draft', goal, steps: flowFor(goal), checklist })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  }
  const fixed = flowFor(goal);
  const commandId = randomUUID();
  for (const language of ['ru', 'uz', 'en'] as const) {
    const steps = structuredClone(fixed);
    steps[1]!.prompt[language] = ' ';
    await expect(editScript(care, { kind: 'draft', goal, steps, commandId })).rejects.toMatchObject({
      code: 'invalid_input',
      fields: ['translation', steps[1]!.key],
    });
  }
  const paths = [
    ['yes', 'done'],
    ['yes', 'problem', 'later'],
    ['yes', 'problem', 'assign'],
    ['yes', 'problem', 'stop'],
    ['yes', 'assign'],
    ['later'],
    ['stop'],
  ];
  async function submit(scope: object, checklist = defaultChecklist) {
    const draft = { kind: 'draft', goal, strictEvidence:true, steps: flowFor(goal), commandId: Object.keys(scope).length ? randomUUID() : commandId, scope, checklist };
    const scriptId = await editScript(care, draft);
    expect(await editScript(care, draft)).toBe(scriptId);
    expect((await listScripts(care,goal)).find(s=>s.scriptId===scriptId)?.strictEvidence).toBe(true);
    await expect(editScript(care,{...draft,strictEvidence:false})).rejects.toMatchObject({code:'invalid_input'});
    await expect(editScript(care, { ...draft, checklist: { ...checklist, survey: 'required' } })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    const publish = { kind: 'publish', scriptId, goal };
    await expect(editScript(admin, publish)).rejects.toMatchObject({ code: 'invalid_input' });
    const review = { ...publish, kind: 'submit', paths };
    await expect(editScript(admin, review)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(editScript(care, { ...review, paths: paths.slice(1) })).rejects.toMatchObject({ code: 'invalid_input' });
    await editScript(care, review);
    return publish;
  }

  const general = await editScript(admin, await submit({}));
  const scope = { channel: 'chat', direction: 'in', priority: 1 };
  const first = await editScript(admin, await submit(scope));
  const overlap = await submit({ ...scope, line: 'care' });
  await expect(editScript(admin, overlap)).rejects.toMatchObject({ code: 'invalid_input' });
  const next = await editScript(admin, await submit(scope, { ...defaultChecklist, hello: 'recommended' }));
  const outbound = await editScript(
    admin,
    await submit({ channel: 'phone', direction: 'out', line: 'care', category: 'A', until: '2099-01-01' }),
  );
  const rows = await listScripts(admin, goal);
  expect(rows.find((r) => r.scriptId === first)?.status).toBe('archived');
  await withActor(care.actor, async (tx) => {
    const context = { channel: 'chat', direction: 'in', line: 'care' };
    const picked = await scriptTx(tx, goal, context);
    expect(picked.scriptId).toBe(next);
    expect(picked.checklist.hello).toBe('recommended');
    expect((await scriptOptionsTx(tx, goal, context)).map((s) => s.scriptId)).toEqual([next, general]);
    expect(await scriptTx(tx, goal, { ...context, manualScriptId: general })).toMatchObject({
      scriptId: general,
      reason: 'manual',
      checklist: defaultChecklist,
    });
    for (const id of [first, outbound, randomUUID()]) {
      await expect(scriptTx(tx, goal, { ...context, manualScriptId: id })).rejects.toMatchObject({ code: 'invalid_input' });
    }
    const compatible = (line: string, category: string | null) =>
      compatibleCampaignScriptTx(tx, outbound, goal, { line, category });
    expect(await compatible('care', 'A')).toBe(true);
    expect(await compatible('admin', 'A')).toBe(false);
    expect(await compatible('care', null)).toBe(false);
    const call = { line: 'care', category: 'A' };
    expect(await compatibleCampaignScriptTx(tx, outbound, goal, [call, { ...call, line: 'admin' }])).toBe(false);
    expect(await compatibleCampaignScriptTx(tx, outbound, goal, [call, { ...call, due: new Date('2099-01-02') }])).toBe(false);
    expect(await compatibleCampaignScriptTx(tx, outbound, goal, [call, { ...call, due: new Date('2099-01-01') }])).toBe(true);
    expect(await compatibleCampaignScriptTx(tx, next, goal, { line: 'care', category: 'A' })).toBe(false);
    expect((await scriptTx(tx, goal, { ...context, channel: 'phone' })).scriptId).toBe(general);
    expect((await scriptTx(tx, goal, { ...context, campaignScriptId: general })).scriptId).toBe(general);
  });
});

test('СК-04. Конфликт старых правил сообщает владельцу один раз и оставляет ручной выбор', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  await setSetting('cc1.enabled', true);
  await withActor(care.actor, async (tx) => {
    const goal = 'help';
    const owner = care.actor.userId;
    const [first] = await tx
      .insert(contactScripts)
      .values(
        [{ line: 'care' }, { direction: 'in' }].map((scope, i) => ({
          goal,
          revision: i + 1,
          status: 'published',
          steps: { scope, owner, flow: flowFor(goal) },
        })),
      )
      .returning();
    const notices: string[][] = [];
    const context = {
      line: 'care',
      direction: 'in',
      onConflict: async (ids: string[]) => {
        notices.push(ids);
      },
    };
    const result = await scriptTx(tx, goal, context);
    expect(result).toMatchObject({ reason: 'ambiguous', scriptId: null, checklist: defaultChecklist });
    expect(result.options).toHaveLength(2);
    const manual = await scriptTx(tx, goal, { ...context, manualScriptId: first.scriptId });
    expect(manual.scriptId).toBe(first.scriptId);
    expect(notices).toEqual([[owner]]);
  });
});

test('СК-04. При утрате перевода владелец получает сигнал, для замены остаётся только полная версия', async () => {
  const f = await seedTwoOrgs();
  const care = staffCtx(f.care);
  await setSetting('cc1.enabled', true);
  await withActor(care.actor, async (tx) => {
    const goal = 'renew';
    const owner = care.actor.userId;
    const incomplete = flowFor(goal);
    incomplete[0].prompt.uz = '';
    const [broken, alternative] = await tx
      .insert(contactScripts)
      .values([
        { goal, revision: 1, status: 'published', steps: { scope: { line: 'care' }, owner, flow: incomplete } },
        { goal, revision: 2, status: 'published', steps: { scope: {}, owner, flow: flowFor(goal) } },
      ])
      .returning();
    const notices: string[][] = [];
    const context = {
      line: 'care',
      onConflict: async (ids: string[]) => {
        notices.push(ids);
      },
    };
    const result = await scriptTx(tx, goal, context);
    expect(result.scriptId).toBeNull();
    expect(result.reason).toBe('untranslated');
    expect(result.options).toEqual([{ scriptId: alternative.scriptId, revision: 2 }]);
    expect(result.steps[0].prompt.uz).toBeTruthy();
    expect(notices).toEqual([[owner]]);
    await expect(scriptTx(tx, goal, { ...context, manualScriptId: broken.scriptId })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  });
});
