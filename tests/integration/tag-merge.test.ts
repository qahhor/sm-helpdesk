import { beforeEach, expect, test } from 'vitest';
import { createTag, listTags, newTagIds, updateTag } from '@/modules/hdr/api';
import { addTicketTag, getAgentTicket } from '@/modules/hdt/api';
import { saveMacro } from '@/modules/hdw/api/macros';
import { saveRule } from '@/modules/hdw/api/rules';
import { mergeTags, tagReferences } from '@/modules/hdw/api/tags';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Слияние, описание и обзор новых тегов (FR-AUTO-13; план HDR2, 1.5, решение 0668). Идёт под действующими политиками:
// администратор снимает исходный тег и ставит целевой от своего имени.

let f: Fixture;
let admin: ReturnType<typeof staffCtx>;
beforeEach(async () => {
  f = await seedTwoOrgs();
  admin = staffCtx(f.adminStaff);
});
const tag = (name: string) => createTag(admin, { name, color: 'gray' }).then((row) => row.tagId);
const linked = (tagId: string) => pools.root.query(`select ticket_id from hdt_ticket_tags where tag_id = $1 order by ticket_id`, [tagId]).then((r) => r.rows.map((row) => row.ticket_id as string));

test('обращения получают целевой тег без повторов, исходного нет, журнал записан', async () => {
  const [from, to] = [await tag('оплаты'), await tag('Оплата')];
  const l1 = staffCtx(f.l1);
  await addTicketTag(l1, { number: f.tickets.aOrg.number, name: 'оплаты' });
  await addTicketTag(l1, { number: f.tickets.bOrg.number, name: 'оплаты' });
  await addTicketTag(l1, { number: f.tickets.bOrg.number, name: 'Оплата' });
  expect(await mergeTags(admin, { from, to })).toEqual({ ok: true, tickets: 2 });
  expect(await linked(to)).toEqual([f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId].sort());
  expect(await linked(from)).toEqual([]);
  expect((await listTags(admin)).map((row) => row.name)).toEqual(['Оплата']);
  expect((await getAgentTicket(l1, f.tickets.aOrg.number))?.tags.map((row) => row.name)).toEqual(['Оплата']);
  const log = await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'tag.merged' and object_id = $1`, [to]);
  expect(log.rows).toEqual([{ actor_id: f.adminStaff.userId, diff: { from: 'оплаты', to: 'Оплата', fromId: from, tickets: 2 } }]);
});

test('на обращении с двадцатью тегами слияние не упирается в предел', async () => {
  const [from, to] = [await tag('исходный'), await tag('целевой')];
  await addTicketTag(staffCtx(f.l1), { number: f.tickets.aOrg.number, name: 'исходный' });
  for (let i = 0; i < 19; i++) await addTicketTag(staffCtx(f.l1), { number: f.tickets.aOrg.number, name: `тег ${i}` });
  expect(await mergeTags(admin, { from, to })).toEqual({ ok: true, tickets: 1 });
  expect(await linked(to)).toEqual([f.tickets.aOrg.ticketId]);
});

test('тег в условии или действии правила и в макросе слияние останавливает и называет их', async () => {
  const [from, to] = [await tag('возврат'), await tag('Возвраты')];
  const rule = { event: 'ticket_created', isStop: false };
  await saveRule(admin, { ...rule, name: 'Ставит возврат', conditions: { match: 'all', items: [] }, actions: [{ action: 'add_tag', tagId: from }] });
  await saveRule(admin, { ...rule, name: 'Ищет возврат', conditions: { match: 'all', items: [{ field: 'tags', op: 'has_any', values: [from] }] }, actions: [{ action: 'add_note', text: 'x' }] });
  await saveMacro(admin, { name: 'Возврат денег', actions: [{ action: 'remove_tag', tagId: from }] });
  await addTicketTag(staffCtx(f.l1), { number: f.tickets.aOrg.number, name: 'возврат' });
  const used = [
    { kind: 'rule', id: expect.any(String), name: 'Ставит возврат' },
    { kind: 'rule', id: expect.any(String), name: 'Ищет возврат' },
    { kind: 'macro', id: expect.any(String), name: 'Возврат денег' },
  ];
  expect(await tagReferences(admin, from)).toEqual(used);
  expect(await mergeTags(admin, { from, to })).toEqual({ ok: false, used });
  expect(await linked(from)).toEqual([f.tickets.aOrg.ticketId]);
  expect(await tagReferences(admin, to)).toEqual([]);
});

test('сам с собой, исчезнувший тег, чужая роль и давний вход: отказ', async () => {
  const from = await tag('один');
  await expect(mergeTags(admin, { from, to: from })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(mergeTags(admin, { from, to: '019a1111-1111-7111-8111-111111111111' })).rejects.toMatchObject({ code: 'not_found' });
  const to = await tag('другой');
  await expect(mergeTags(staffCtx(f.care), { from, to })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(tagReferences(staffCtx(f.care), from)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(mergeTags({ ...admin, freshAuthAt: new Date(Date.now() - 901e3) }, { from, to })).rejects.toMatchObject({ code: 'stale_session' });
});

test('описание тега: сохраняется, пустое убирается, без поля не меняется; журнал говорит, что было', async () => {
  const { tagId } = await createTag(admin, { name: 'VIP', color: 'red', description: '  Клиент с личным менеджером  ' });
  const read = async () => (await listTags(staffCtx(f.l1))).find((row) => row.tagId === tagId)?.description;
  expect(await read()).toBe('Клиент с личным менеджером');
  await updateTag(admin, { tagId, name: 'VIP', color: 'blue' });
  expect(await read()).toBe('Клиент с личным менеджером');
  await updateTag(admin, { tagId, name: 'VIP', color: 'blue', description: '' });
  expect(await read()).toBeNull();
  const [last] = (await pools.root.query(`select diff from hdc_audit_log where action = 'tag.updated' and object_id = $1 order by created_on desc, audit_id desc limit 1`, [tagId])).rows;
  expect(last.diff).toMatchObject({ description: { from: 'Клиент с личным менеджером', to: null } });
  await expect(updateTag(admin, { tagId, name: 'VIP', color: 'blue', description: 'я'.repeat(201) })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('новые за семь дней: по времени создания, только администратору', async () => {
  const [old, fresh] = [await tag('давний'), await tag('свежий')];
  const now = new Date(Date.now() + 8 * 86_400_000);
  expect([...(await newTagIds(admin))].sort()).toEqual([old, fresh].sort());
  expect([...(await newTagIds(admin, now))]).toEqual([]);
  await expect(newTagIds(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
});
