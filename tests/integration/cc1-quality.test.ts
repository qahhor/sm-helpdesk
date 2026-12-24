import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  acknowledgeReview,
  contactMessages,
  purgeExpiredReviewDrafts,
  reviewContact,
  reviewDraft,
  saveReviewDraft,
} from '@/modules/hdt/api/contact-quality';
import { trainingExample } from '@/modules/hdt/api/contact-quality-training';
import { contactCallChecks } from '@/modules/hdh/api/contact-calls';
import { reviewMedia, reviewRecordingCheck } from '@/modules/hdh/api/contact-qa';
import { MemoryPbx, setPbxForTests } from '@/modules/hdh/testing';
import { qualityQueue } from '@/modules/hdt/api/contact-quality-queue';
import { contactCommand } from '@/modules/hdt/api/contacts';
import { setPilotOrg } from '@/modules/hdt/api/metrics/pilot';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { endedCallWithRecording, pbxAccount, setSetting } from './helpers/recordings';
import { seedTwoOrgs } from './isolation/fixture';

channelsPerTest();

test('П24. Два выключателя и только встроенные примеры', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await setSetting('cc1.enabled', true);
  const sample = { channel: 'phone', language: 'ru' };
  await setSetting('cc1.analysis', false);
  expect(await trainingExample(admin, sample)).toEqual({ status: 'disabled' });
  await setSetting('cc1.analysis', true);
  await setSetting('cc1.transcription', false);
  expect(await trainingExample(admin, sample)).toEqual({ status: 'disabled' });
  expect(await trainingExample(admin, { ...sample, channel: 'chat' })).toMatchObject({ status: 'draft' });
  await setSetting('cc1.transcription', true);
  expect(await trainingExample(admin, sample)).toMatchObject({ status: 'draft' });
  await expect(trainingExample(admin, { ...sample, text: 'Пример' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('П21, П24, П28, П30. При передаче разговор оценивается только по подтверждённому голосу', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const next = staffCtx(await staffWithRole('care'));
  const orgId = f.orgA.orgId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  await setSetting('telephony.recording', true);
  const pbx = new MemoryPbx();
  const uuid = randomUUID();
  pbx.known.add(uuid);
  setPbxForTests(pbx);
  let callId: string;
  try {
    callId = (await endedCallWithRecording(await pbxAccount(), uuid, 'https://smartup.onpbx.ru/records/example.mp3')).call_id;
  } finally {
    setPbxForTests(null);
  }
  await pools.root.query('update hdh_calls set staff_user_id=$2,org_id=$3,user_id=$4 where call_id=$1', [
    callId,
    care.actor.userId,
    orgId,
    f.aUser.userId,
  ]);
  const contact = await contactCommand(
    care,
    { orgId, callId, kind: 'start', goal: 'help', channel: 'phone', commandId: randomUUID() },
    (await contactCallChecks(care)).answered,
  );
  const agentId = next.actor.userId;
  const handed = await contactCommand(care, { ...contact, orgId, kind: 'transfer', ownerId: agentId, commandId: randomUUID() });
  await contactCommand(next, {
    ...handed,
    orgId,
    kind: 'finish',
    outcome: 'refused',
    summary: 'Спасибо',
    reason: 'Отказ',
    commandId: randomUUID(),
  });
  const ref = { id: contact.id, orgId, agentId, version: 0 };
  const check = await reviewRecordingCheck(admin);
  expect(await reviewMedia(care, { orgId, callId })).toBeNull();
  const media = () => reviewMedia(admin, { orgId, callId });
  expect(await media()).toBeTruthy();
  for (const flag of ['telephony.recording', 'cc1.enabled']) {
    await setSetting(flag, false);
    expect(await media()).toBeNull();
    await setSetting(flag, true);
    expect(await media()).toBeTruthy();
  }
  await setSetting('cc1.org_ids', [f.orgB.orgId]);
  expect(await media()).toBeNull();
  await setSetting('cc1.org_ids', [orgId]);
  expect(await media()).toBeTruthy();
  const grade = {
    ...ref,
    from: 12,
    to: 16,
    speaker: 'mixed',
    language: 'ru',
    values: [2, 2, 2, 1, 2],
    critical: false,
    advice: 'Сверить',
    evidence: 'Пример',
  };
  await expect(reviewContact(admin, grade, check)).rejects.toMatchObject({ code: 'invalid_input' });
  await saveReviewDraft(admin, { ...ref, revision: 0, fields: { speaker: 'mixed', from: '12', to: '16' } });
  expect(await reviewDraft(care, ref)).toBeNull();
  await pools.root.query("update hdt_contact_review_drafts set expires_on=now()-interval '1 second' where contact_id=$1", [
    contact.id,
  ]);
  expect(await reviewDraft(admin, ref)).toBeNull();
  await purgeExpiredReviewDrafts({ type: 'system', job: 'care.due' }, new Date());
  expect(
    (await pools.root.query('select draft_id from hdt_contact_review_drafts where contact_id=$1', [contact.id])).rowCount,
  ).toBe(0);
  await expect(
    reviewContact(admin, { ...grade, speaker: 'staff', proofs: { tone: { from: '11', to: '13' } } }, check),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await reviewContact(
    admin,
    { ...grade, speaker: 'staff', proofs: { tone: { from: '13', to: '15', reason: 'Перебил' } } },
    check,
  );
  const previous = { ...grade, agentId: care.actor.userId, speaker: 'staff' };
  await expect(reviewContact(admin, previous, check)).rejects.toMatchObject({ code: 'invalid_input' });
  await reviewContact(admin, { ...previous, from: 0, to: 12 }, check);
});

test('CC1 П21-П23. После передачи выборка содержит двух участников. Фрагмент ведёт на нужную страницу', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const care = staffCtx(f.care);
  const orgId = f.orgA.orgId;
  const ticketId = f.tickets.aOrg.ticketId;
  await setPilotOrg(admin, { orgId, pilot: true });
  await setSetting('cc1.enabled', true);
  const start = { kind: 'start', channel: 'chat', commandId: randomUUID(), orgId, ticketId, goal: 'complaint' };
  const contact = await contactCommand(care, start);
  const { rows } = await pools.root.query(
    `insert into hdt_ticket_messages (org_id,ticket_id,author_id,author_type,body,is_internal,source)
    select $1,$2,$3,'staff','Ответ '||n,n=62,'staff' from generate_series(1,62) n returning message_id`,
    [orgId, ticketId, care.actor.userId],
  );
  const handed = await contactCommand(care, {
    ...contact,
    orgId,
    kind: 'transfer',
    ownerId: admin.actor.userId,
    commandId: randomUUID(),
  });
  await contactCommand(admin, {
    ...handed,
    orgId,
    kind: 'finish',
    outcome: 'refused',
    summary: 'Уточнили',
    reason: 'Отказ',
    commandId: randomUUID(),
  });
  const period = {
    from: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    to: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    orgId,
    channel: 'chat',
    sample: 'risk',
    size: 1,
  };
  const queue = await qualityQueue(admin, period);
  expect(queue.rows).toHaveLength(2);
  expect(queue.rows[0]?.reasons).toContain('complaint');
  const number = queue.rows[0]?.number;
  expect(number).toBeTruthy();
  expect((await qualityQueue(admin, {...period,find:'sup-' + number})).total).toBe(2);
  expect((await qualityQueue(admin, {...period,find:'other-queue-000'})).total).toBe(0);
  expect(queue.rows.find(r=>r.agentId===admin.actor.userId)?.editable).toBe(false);
  expect((await qualityQueue(admin, { ...period, sample: 'random' })).rows).toHaveLength(0);
  expect((await qualityQueue(admin, { ...period, team: 'care' })).rows).toHaveLength(1);
  const agentId = care.actor.userId;
  const id = contact.id;
  const messageId = rows[60].message_id;
  const grade = {
    orgId,
    id,
    agentId,
    version: 0,
    messageId,
    critical: false,
    values: [2, 2, 1, 2, 1],
    evidence: 'Не указал срок',
    advice: 'Согласовать срок',
    strength: 'Уточнил вопрос',
  };
  const ref = { orgId, id, agentId, version: 0 };
  const proofs = { clarity: { messageId: rows[0].message_id, reason: 'Не уточнил вопрос' } };
  const draft = { ...ref, revision: 0, fields: { messageId, proofs, process: '1', evidence: grade.evidence } };
  const late = (
    await pools.root.query(
      "insert into hdt_ticket_messages (org_id,ticket_id,author_id,author_type,body,is_internal,source) values ($1,$2,$3,'staff','Другой разговор',false,'staff') returning message_id",
      [orgId, ticketId, agentId],
    )
  ).rows[0].message_id;
  expect((await contactMessages(admin, id, 50)).messages.map((m) => m.id)).not.toContain(late);
  for (const invalidId of [late, rows[61].message_id]) {
    await expect(saveReviewDraft(admin, { ...draft, fields: { messageId: invalidId } })).rejects.toMatchObject({
      code: 'invalid_input',
    });
  }
  await expect(saveReviewDraft(care, draft)).rejects.toMatchObject({ code: 'forbidden' });
  await saveReviewDraft(admin, draft);
  const mine = await qualityQueue(admin, {...period,drafts:'1'});
  expect(mine.rows).toMatchObject([{agentId,draft:true,editable:true,status:'pending',score:null}]);
  expect(mine.risk).toEqual(queue.risk);
  expect((await qualityQueue(care, {...period,size:undefined,drafts:'1'})).total).toBe(0);
  expect(await reviewDraft(admin, ref)).toMatchObject({ revision: 1, fields: draft.fields });
  await expect(saveReviewDraft(admin, draft)).rejects.toMatchObject({ code: 'changed' });
  await expect(reviewContact(admin, grade)).rejects.toMatchObject({ code: 'changed' });
  expect((await qualityQueue(admin, { ...period, agentId })).risk.reviewed).toBe(0);
  await expect(reviewContact(admin, { ...grade, revision: 1, proofs: { clarity: { messageId: late } } })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await reviewContact(admin, { ...grade, proofs, revision: 1 });
  expect((await contactMessages(admin, id, 50)).positions.get(rows[0].message_id)?.offset).toBe(0);
  expect(await reviewDraft(admin, { ...ref, version: 1 })).toBeNull();
  await expect(acknowledgeReview(admin, { ...ref, version: 1 })).rejects.toMatchObject({ code: 'forbidden' });
  await acknowledgeReview(care, { ...ref, version: 1 });
  await acknowledgeReview(care, { ...ref, version: 1 });
  expect(
    (await pools.root.query("select event_id from hdt_contact_events where event_kind='reviewRead' and object_id=$1", [id]))
      .rowCount,
  ).toBe(1);
  expect((await contactMessages(admin, id)).positions.get(messageId)?.offset).toBe(50);
  expect((await qualityQueue(admin, { ...period, agentId })).risk).toMatchObject({ total: 1, reviewed: 1 });
  expect((await qualityQueue(admin, {...period,drafts:'1'})).total).toBe(0);
  expect((await qualityQueue(admin, {...period,agentId})).rows[0]).toMatchObject({score:80,editable:false});
  const dispute = { orgId, id, agentId, version: 1, dispute: true, evidence: 'Пример' };
  await expect(reviewContact(care, { ...dispute, messageId: rows[61].message_id })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  await reviewContact(care, { ...dispute, messageId: rows[0].message_id });
  const after = await qualityQueue(admin, { ...period, reviewStatus: 'disputed' });
  expect(after.risk).toMatchObject({ total: 2, reviewed: 0 });
  expect(after.rows).toHaveLength(1);
  expect(after.rows[0]?.agentId).toBe(agentId);
});
