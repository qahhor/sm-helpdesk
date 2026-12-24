import { expect, test } from 'vitest';
import { getAgentTicket, loadDraft, postStaffMessage, saveDraft } from '@/modules/hdt/api';
import { staffCtx, staffWithRole } from '../helpers/auth';
import { asActor, pools } from '../helpers/db';
import { seedTwoOrgs } from './fixture';

test('привязки упоминаний доступны только автору черновика и стираются при смене режима', async () => {
  const f = await seedTwoOrgs();
  const { number } = f.tickets.aOrg;
  const draft = { number, internal: true, body: '@Камила', mentionPicks: [{ index: 0, userId: f.care.userId, length: 6 }] };
  await saveDraft(staffCtx(f.l1), draft);
  expect(await loadDraft(staffCtx(f.l1), number)).toMatchObject({ body: draft.body, internal: true, mentionPicks: draft.mentionPicks });
  for (const actor of [f.care.actor, f.aUser.actor, f.bUser.actor, { type: 'public' } as const]) {
    await asActor(pools.app, actor, async (db) => {
      expect((await db.query('select mention_picks from hdt_reply_drafts')).rows).toEqual([]);
    });
  }
  await expect(saveDraft(staffCtx(f.l1), { ...draft, internal: false })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveDraft(staffCtx(f.l1), { number, body: 'Ответ', internal: false });
  expect(await loadDraft(staffCtx(f.l1), number)).toMatchObject({ body: 'Ответ', internal: false, mentionPicks: [] });
});

test('после восстановления черновика выбранный тёзка отключён: обе попытки отклонены, черновик и очередь прежние', async () => {
  const f = await seedTwoOrgs();
  const author = staffCtx(f.l1);
  const { number, ticketId } = f.tickets.aOrg;
  const twin = await staffWithRole('product');
  await pools.root.query('update auth."user" set name = $1 where id = $2', [f.care.name, twin.userId]);
  const mentionPicks = [{ index: 1, userId: twin.userId, length: f.care.name.length }];
  const body = 'a@b.invalid, @' + f.care.name + ', проверьте';
  await saveDraft(author, { number, internal: true, body, mentionPicks });
  const draft = await loadDraft(author, number);
  expect(draft).toMatchObject({ body, internal: true, mentionPicks });
  const seenVersion = (await getAgentTicket(author, number))!.version;
  const counts = async () => (await pools.root.query(
    `select (select count(*) from hdt_ticket_messages where ticket_id = $1) as messages,
            (select count(*) from hdt_mentions join hdt_ticket_messages using (message_id) where ticket_id = $1) as mentions,
            (select count(*) from hdn_notifications where ticket_id = $1) as notices,
            (select count(*) from hdn_outbox where ticket_id = $1) as deliveries`,
    [ticketId],
  )).rows[0];
  const before = await counts();
  await pools.root.query("update hdu_staff set state = 'passive' where user_id = $1", [twin.userId]);
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(postStaffMessage(author, { ...draft, number, seenVersion })).rejects.toMatchObject({
      code: 'invalid_input', fields: ['mentionPicks'],
    });
    expect(await counts()).toEqual(before);
    expect(await loadDraft(author, number)).toEqual(draft);
  }
});
