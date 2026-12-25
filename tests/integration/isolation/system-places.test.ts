import { afterEach, beforeEach, expect, test } from 'vitest';
import { setTxOpenHookForTests } from '@/db/with-actor';
import { assistantAnswersFirst } from '@/modules/hda/api/eligibility';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { ticketSignatureRecorder } from '@/modules/hdk/api/signatures';
import { assistantOnClientReply, startAssistant, startTriage } from '@/modules/hdt/api/ai';
import { thanksOnClientReply } from '@/modules/hdt/api/ai-messages';
import { refreshSlaAfterClient } from '@/modules/hdt/api/jobs';
import { appPushLinkedManyTx } from '@/modules/hdu/core/app-push';
import { embedMembership } from '@/modules/hdu/core/embed';
import { addGuestMembershipTx, ensureServiceOrgTx } from '@/modules/hdu/core/guests';
import { createGuestInvitation } from '@/modules/hdu/core/invitations';
import { organizationNameTx, replyRolesTx, replyRoleTx } from '@/modules/hdu/core/recipients';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { pools } from '../helpers/db';
import { type Fixture, seedTwoOrgs } from './fixture';

// Запрет системы без организации (план HDC2-system-ban, шаг 2): места, где организация известна, передают её базе.
// Первая часть проверяет, что область передана, вторая, что с чужой организацией строка другой организации не меняется.

let f: Fixture;
let jobs: MemoryJobQueue;

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb)`);
  await pools.root.query(`delete from hda_org_cutoffs`);
});
afterEach(() => {
  setTxOpenHookForTests(null);
  setJobQueueForTests(null);
  setAiClientForTests();
});

/** Данные портала, в которых организаций нет: настройки и утверждённые шаблоны ошибок из кода. */
const PORTAL_JOBS = ['settings.read', 'code.match'];
/** Организации, с которыми система открывала транзакции за вызов. */
async function scopesOf(run: () => Promise<unknown>): Promise<(string | null)[]> {
  const seen = new Set<string | null>();
  setTxOpenHookForTests((_pool, actor) => {
    if (actor.type === 'system' && !PORTAL_JOBS.includes(actor.job)) seen.add(actor.orgId ?? null);
  });
  try {
    await run();
  } finally {
    setTxOpenHookForTests(null);
  }
  return [...seen];
}

const guestOf = async () =>
  (await pools.root.query(`insert into auth."user" (name, email, "emailVerified") values ('Гость', 'guest-' || gen_random_uuid() || '@users.invalid', false) returning id`)).rows[0].id as string;
const serverOf = async (orgId: string) => (await pools.root.query(`select server_id from hdu_organizations where org_id = $1`, [orgId])).rows[0].server_id as string;

test('организация известна: каждое место передаёт базе её, а не широкий доступ', async () => {
  const orgId = f.orgA.orgId;
  const { ticketId } = f.tickets.aOrg;
  const guest = await guestOf();
  const serverId = await serverOf(orgId);
  const places: [string, () => Promise<unknown>][] = [
    ['assistantAnswersFirst', () => assistantAnswersFirst(f.aUser)],
    ['startAssistant', () => startAssistant({ ticketId, orgId })],
    ['startTriage', () => startTriage({ ticketId, orgId })],
    ['assistantOnClientReply', () => assistantOnClientReply({ ticketId, orgId })],
    ['thanksOnClientReply', () => thanksOnClientReply({ ticketId, orgId })],
    ['refreshSlaAfterClient', () => refreshSlaAfterClient({ ticketId, orgId })],
    ['ticketSignatureRecorder', () => ticketSignatureRecorder.recordTicket({ ticketId, orgId, authorId: f.aUser.userId, description: 'ORA-01403: no data found', context: null, moduleId: null })],
    ['appPushLinkedManyTx', () => appPushLinkedManyTx([f.aUser.userId], orgId)],
    ['embedMembership', () => embedMembership(f.aUser.userId, orgId, serverId)],
    ['addGuestMembershipTx', () => addGuestMembershipTx(guest, orgId)],
    ['createGuestInvitation', () => createGuestInvitation(f.l1.userId, { orgId, email: 'guest-a@acme.test', guestUserId: guest })],
    ['organizationNameTx', () => organizationNameTx(orgId)],
    ['replyRolesTx', () => replyRolesTx([f.aUser.userId], orgId)],
    ['replyRoleTx', () => replyRoleTx(f.aUser.userId, orgId)],
  ];
  for (const [name, run] of places) expect(await scopesOf(run), name).toEqual([orgId]);
  expect(await scopesOf(ensureServiceOrgTx), 'ensureServiceOrgTx').toEqual([SERVICE_ORG_ID]);
  // Сами действия выполнены, а не отклонены базой.
  expect((await pools.root.query(`select ai_state from hdt_tickets where ticket_id = $1`, [ticketId])).rows[0].ai_state).toBe('active');
  expect((await pools.root.query(`select error_signature is not null as ok from hdt_tickets where ticket_id = $1`, [ticketId])).rows[0].ok).toBe(true);
  expect((await pools.root.query(`select 1 from hdu_memberships where org_id = $1 and user_id = $2`, [orgId, guest])).rowCount).toBe(1);
  expect((await pools.root.query(`select 1 from hdu_invitations where org_id = $1 and email = 'guest-a@acme.test'`, [orgId])).rowCount).toBe(1);
  expect(await organizationNameTx(orgId)).toBe('ACME Trade');
  expect(await replyRoleTx(f.aUser.userId, orgId)).toBe('client_user');
});

test('обращение другой организации с чужой областью не меняется и заданий не ставит', async () => {
  const foreign = { ticketId: f.tickets.bOrg.ticketId, orgId: f.orgA.orgId };
  await pools.root.query(`update hdt_tickets set ai_state = 'active' where ticket_id = $1`, [f.tickets.bPrivate.ticketId]);
  const row = async () => (await pools.root.query(`select to_jsonb(t) as t from hdt_tickets t where ticket_id = $1`, [foreign.ticketId])).rows[0].t;
  const before = await row();
  expect(before.first_response_due_on).toBeNull();
  expect(await startAssistant(foreign)).toBe(false);
  await refreshSlaAfterClient(foreign);
  await assistantOnClientReply({ ticketId: f.tickets.bPrivate.ticketId, orgId: f.orgA.orgId });
  await thanksOnClientReply(foreign);
  await ticketSignatureRecorder.recordTicket({ ...foreign, authorId: null, description: 'ORA-01403: no data found', context: null, moduleId: null }).catch(() => null);
  expect(await row()).toEqual(before);
  expect(jobs.sent.filter((job) => job.name.startsWith('ai.'))).toEqual([]);
  // Со своей организацией те же вызовы работают: проверка выше не пустая.
  await refreshSlaAfterClient({ ticketId: foreign.ticketId, orgId: f.orgB.orgId });
  expect((await row()).first_response_due_on).not.toBeNull();
  await assistantOnClientReply({ ticketId: f.tickets.bPrivate.ticketId, orgId: f.orgB.orgId });
  expect(jobs.sent.some((job) => job.name === 'ai.first_line')).toBe(true);
});
