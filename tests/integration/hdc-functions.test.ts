import { afterEach, beforeEach, expect, test } from 'vitest';
import { runCli } from '@/cli/commands';
import { readFunction, setFunction, type SwitchDef } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/jobs';
import { npsPrompt, postponeNps } from '@/modules/hdt/api/nps';
import { listOrgFunctions, setOrgSurvey } from '@/modules/hdu/api/orgs';
import { FUNCTIONS } from '@/settings-registry';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Экран "Функции" и команда hub settings:set (план HDC2, 1.2; решение 0658).

let f: Fixture;
let queue: MemoryJobQueue;
beforeEach(async () => {
  f = await seedTwoOrgs();
  queue = new MemoryJobQueue();
  setJobQueueForTests(queue);
});
afterEach(() => setJobQueueForTests(null));

const def = (key: string) => FUNCTIONS.find((item) => item.key === key) as SwitchDef;
const stored = async (code: string) => (await pools.root.query(`select value from hdc_settings where code = $1`, [code])).rows[0]?.value;
const changes = async () => (await pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = 'settings.changed' order by created_on`)).rows;
const signals = () => queue.sent.filter((job) => job.name === 'ops.admin_action').map((job) => job.data.objectId);

test('обычная функция: администратор со свежим входом, журнал без сигнала; повтор ничего не пишет', async () => {
  const admin = staffCtx(f.adminStaff);
  await setFunction(admin, def('npsSurvey'), { value: true, confirmed: false });
  expect(await readFunction(def('npsSurvey'))).toBe(true);
  await setFunction(admin, def('npsSurvey'), { value: true, confirmed: false });
  // Функция и так выключена по умолчанию: строка настройки не появляется.
  await setFunction(admin, def('kbClarify'), { value: false, confirmed: false });
  expect(await stored('kb.answer_clarify_enabled')).toBeUndefined();
  expect(await changes()).toEqual([{ actor_id: f.adminStaff.userId, object_id: 'nps.survey_enabled', diff: { code: 'nps.survey_enabled', to: true } }]);
  expect(signals()).toEqual([]);
});

test('чувствительная функция: без подтверждения отказ, с подтверждением журнал и сигнал', async () => {
  const admin = staffCtx(f.adminStaff);
  await expect(setFunction(admin, def('aiFirstLine'), { value: true, confirmed: false })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await stored('ai.enabled')).toBeUndefined();
  await setFunction(admin, def('aiFirstLine'), { value: true, confirmed: true });
  expect(await stored('ai.enabled')).toBe(true);
  expect(signals()).toEqual(['ai.enabled']);
});

test('отказы: не администратор, вход не свежий, чужое значение, функция с другим местом правки', async () => {
  const admin = staffCtx(f.adminStaff);
  const on = { value: true, confirmed: true };
  await expect(setFunction(staffCtx(f.care), def('npsSurvey'), on)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setFunction({ ...admin, freshAuthAt: null }, def('npsSurvey'), on)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(setFunction(admin, def('npsSurvey'), { value: 'on', confirmed: true })).rejects.toMatchObject({ code: 'invalid_input' });
  for (const key of ['staffSecondFactor', 'callRecording', 'retentionTickets', 'contactsDial']) await expect(setFunction(admin, def(key), on), key).rejects.toMatchObject({ code: 'forbidden' });
  await setFunction(admin, def('ideaVotes'), { value: 'per_org', confirmed: false });
  expect(await stored('ideas.vote_mode')).toBe('per_org');
  await expect(setFunction(admin, def('ideaVotes'), { value: 'all', confirmed: false })).rejects.toMatchObject({ code: 'invalid_input' });
});

async function hub(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, { env: process.env, out: (line) => void out.push(line), err: (line) => void err.push(line), readSecret: async () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('консоль: меняет только закрытые для экрана функции, от имени администратора и с основанием', async () => {
  const email = (await pools.root.query(`select email from auth."user" where id = $1`, [f.adminStaff.userId])).rows[0].email as string;
  const care = (await pools.root.query(`select email from auth."user" where id = $1`, [f.care.userId])).rows[0].email as string;
  const set = (code: string, value: string, extra: string[] = ['--admin', email, '--reason', 'решение владельца от 25.12']) => hub('settings:set', '--code', code, '--value', value, ...extra);
  expect(await set('retention.tickets_enabled', 'on')).toMatchObject({ code: 0 });
  expect(await stored('retention.tickets_enabled')).toBe(true);
  expect(await changes()).toEqual([
    { actor_id: f.adminStaff.userId, object_id: 'retention.tickets_enabled', diff: { code: 'retention.tickets_enabled', from: false, to: true, reason: 'решение владельца от 25.12', via: 'console' } },
  ]);
  expect(signals()).toEqual(['retention.tickets_enabled']);
  // Экранная функция, неизвестный код, короткое основание, не администратор, непонятное значение.
  expect((await set('ai.enabled', 'on')).code).toBe(1);
  expect((await set('no.such_code', 'on')).code).toBe(1);
  expect((await set('cc1.dial', 'on', ['--admin', email, '--reason', 'да'])).code).toBe(1);
  expect((await set('cc1.dial', 'on', ['--admin', care, '--reason', 'решение владельца'])).code).toBe(1);
  expect((await set('cc1.dial', 'может быть')).code).toBe(1);
  expect(await stored('cc1.dial')).toBeUndefined();
  const list = await hub('settings:list');
  expect(list.out).toMatch(/retention\.tickets_enabled\s+включено/);
  expect(list.out).toMatch(/cc1\.dial\s+выключено/);
});

test('опрос по организациям: организация только сужает включённое для портала', async () => {
  const admin = staffCtx(f.adminStaff);
  // Дату вступления меняет только реплика: служебные колонки ставит триггер.
  await pools.root.query(`set session_replication_role = replica; update hdu_memberships set created_on = now() - interval '100 days'; set session_replication_role = origin;`);
  const asked = () => npsPrompt({ actor: f.aUser.actor });
  // Для портала выключено: у организации включено, но опроса нет.
  expect(await asked()).toBe(false);
  await setFunction(admin, def('npsSurvey'), { value: true, confirmed: false });
  expect(await asked()).toBe(true);
  await setOrgSurvey(staffCtx(f.care), { orgId: f.orgA.orgId, enabled: false });
  expect(await asked()).toBe(false);
  await expect(postponeNps({ actor: f.aUser.actor })).rejects.toMatchObject({ code: 'forbidden' });
  // Другая организация не затронута.
  expect(await npsPrompt({ actor: f.bUser.actor })).toBe(true);
  await setOrgSurvey(staffCtx(f.care), { orgId: f.orgA.orgId, enabled: false });
  expect((await pools.root.query(`select actor_id, org_id, diff from hdc_audit_log where action = 'org.survey_changed'`)).rows).toEqual([
    { actor_id: f.care.userId, org_id: f.orgA.orgId, diff: { isEnabled: { from: true, to: false } } },
  ]);
  await expect(setOrgSurvey(staffCtx(f.l1), { orgId: f.orgA.orgId, enabled: true })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setOrgSurvey({ ...staffCtx(f.care), freshAuthAt: null }, { orgId: f.orgA.orgId, enabled: true })).rejects.toMatchObject({ code: 'stale_session' });
});

test('вид по организациям: только администратору, действующие клиенты со своими выключателями', async () => {
  await setOrgSurvey(staffCtx(f.adminStaff), { orgId: f.orgB.orgId, enabled: false });
  const { items, hasMore } = await listOrgFunctions(staffCtx(f.adminStaff), {});
  expect(hasMore).toBe(false);
  expect(items.find((org) => org.orgId === f.orgA.orgId)).toMatchObject({ chat: false, survey: true });
  expect(items.find((org) => org.orgId === f.orgB.orgId)).toMatchObject({ chat: false, survey: false });
  expect(typeof items[0]!.ai).toBe('boolean');
  await expect(listOrgFunctions(staffCtx(f.care), {})).rejects.toMatchObject({ code: 'forbidden' });
});
