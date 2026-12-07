import { expect, test } from 'vitest';
import { personCard } from '@/modules/hdh/api/history';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { channelAccount, seedCall, seedChannelTicket, seedIdentity } from './helpers/history';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток Б (CH-52; план C7, решения 10 и 13; проверки C7-I6, C7-I7): карточка клиента (человека) у
// сотрудника. Привязки каналов без полного номера и без идентификатора Telegram, обращения по правилам видимости
// сотрудника, звонки только ролям линии. Чужая организация в адресе и негодный идентификатор: "не найдено".

const PHONE = '+998901234567';
const TELEGRAM_ID = '777000111';

async function seed() {
  const f = await seedTwoOrgs();
  await seedIdentity(f.aUser.userId, 'phone', PHONE);
  await seedIdentity(f.aUser.userId, 'telegram', TELEGRAM_ID, 'Alisher TG');
  await seedIdentity(f.aUser.userId, 'whatsapp', '998935550044', 'Alisher WA');
  const pbx = await channelAccount('pbx');
  const mine = await seedCall({ accountId: pbx, number: PHONE, userId: f.aUser.userId, orgId: f.orgA.orgId, ticketId: f.tickets.aOrg.ticketId });
  await seedCall({ accountId: pbx, number: '+998907654321', userId: f.bUser.userId, orgId: f.orgB.orgId, status: 'missed' });
  const fromTelegram = await seedChannelTicket({ orgId: f.orgA.orgId, authorId: f.aUser.userId, source: 'telegram', title: 'Вопрос из Telegram' });
  return { f, pbx, mine, fromTelegram };
}

test('карточка человека: привязки без полного номера и без идентификатора Telegram, его обращения и его звонки (CH-52)', async () => {
  const { f, mine, fromTelegram } = await seed();
  const audit = async () => (await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n as number;
  const before = await audit();
  const card = await personCard(staffCtx(f.l1), { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(card).not.toBeNull();
  expect(card!.org).toMatchObject({ orgId: f.orgA.orgId, name: 'ACME Trade', isService: false });
  expect(card!.person).toMatchObject({ userId: f.aUser.userId, name: 'Алишер', role: 'client_user', state: 'active' });
  // Привязки: номер частично, у Telegram и WhatsApp только то, что можно показать.
  const byKind = new Map(card!.person.identities.map((i) => [i.kind, i]));
  expect(byKind.get('phone')).toMatchObject({ label: '+998 90 *** ** 67', verified: 'linked' });
  expect(byKind.get('telegram')).toMatchObject({ label: 'Alisher TG', verified: 'linked' });
  expect(byKind.get('whatsapp')).toMatchObject({ label: '+998 93 *** ** 44' });
  expect(byKind.get('phone')!.verifiedOn).toBeInstanceOf(Date);
  const text = JSON.stringify(card);
  expect(text).not.toContain(TELEGRAM_ID);
  expect(text).not.toContain('901234567');
  expect(text).not.toContain('935550044');
  // Обращения: автор этот человек, в этой организации; чужие и обращения другой организации не входят.
  const numbers = card!.tickets.map((t) => t.number);
  expect(numbers).toEqual(expect.arrayContaining([f.tickets.aOrg.number, f.tickets.aMine.number, fromTelegram.number]));
  expect(numbers).not.toContain(f.tickets.aPrivate.number);
  expect(numbers).not.toContain(f.tickets.bOrg.number);
  expect(card!.tickets.find((t) => t.number === fromTelegram.number)).toMatchObject({ source: 'telegram', title: 'Вопрос из Telegram' });
  // Свежие сверху.
  expect(card!.tickets[0]!.number).toBe(fromTelegram.number);
  // Звонки: только его, номер частично, обращение звонка номером.
  expect(card!.calls).toEqual([expect.objectContaining({ callId: mine, number: '+998 90 *** ** 67', status: 'ended', direction: 'in', durationS: 65, ticketNumber: f.tickets.aOrg.number })]);
  // Открытие карточки в журнал аудита не пишется (план C7, решение 10).
  expect(await audit()).toBe(before);
});

test('обращение, где человек участник, а не автор, тоже в карточке', async () => {
  const { f } = await seed();
  await pools.root.query(`insert into hdt_ticket_watchers (org_id, ticket_id, user_id, source) values ($1, $2, $3, 'manual')`, [f.orgA.orgId, f.tickets.aPrivate.ticketId, f.aUser.userId]);
  const card = await personCard(staffCtx(f.care), { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(card!.tickets.map((t) => t.number)).toContain(f.tickets.aPrivate.number);
});

test('человек не из этой организации и негодный идентификатор: "не найдено" (C7-I6)', async () => {
  const { f } = await seed();
  const l1 = staffCtx(f.l1);
  expect(await personCard(l1, { orgId: f.orgB.orgId, userId: f.aUser.userId })).toBeNull();
  expect(await personCard(l1, { orgId: f.orgA.orgId, userId: f.bUser.userId })).toBeNull();
  expect(await personCard(l1, { orgId: f.orgA.orgId, userId: 'не-идентификатор' })).toBeNull();
  expect(await personCard(l1, { orgId: "' or 1=1 --", userId: f.aUser.userId })).toBeNull();
  expect(await personCard(l1, { orgId: f.orgA.orgId, userId: '00000000-0000-7000-8000-000000000000' })).toBeNull();
  // Сотрудник Smartup участником организации клиента не является: его карточки нет.
  expect(await personCard(l1, { orgId: f.orgA.orgId, userId: f.care.userId })).toBeNull();
});

test('клиент и AI-сотрудник получают отказ (C7-I7)', async () => {
  const { f } = await seed();
  const input = { orgId: f.orgA.orgId, userId: f.aUser.userId };
  await expect(personCard((await clientCtx(f.aAdmin)) as never, input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(personCard((await clientCtx(f.aUser)) as never, input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(personCard(staffCtx(await staffWithRole('agent_bot')), input)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(personCard(null as never, input)).rejects.toMatchObject({ code: 'forbidden' });
});

test('сотрудник вне ролей линии получает карточку без блока звонков', async () => {
  const { f } = await seed();
  const card = await personCard(staffCtx(await staffWithRole('product')), { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(card).not.toBeNull();
  expect(card!.calls).toBeNull();
  expect(card!.person.identities.length).toBe(3);
  expect(card!.tickets.length).toBeGreaterThan(0);
  for (const role of ['agent_l2', 'care', 'admin'] as const) {
    const seen = await personCard(staffCtx(await staffWithRole(role)), { orgId: f.orgA.orgId, userId: f.aUser.userId });
    expect(seen!.calls, role).toHaveLength(1);
  }
});

test('в карточке не больше 20 обращений и 20 звонков, есть признак "есть ещё"', async () => {
  const { f, pbx } = await seed();
  for (let i = 0; i < 22; i++) {
    await seedChannelTicket({ orgId: f.orgA.orgId, authorId: f.aUser.userId, source: 'chat', title: `Чат ${i}` });
    await seedCall({ accountId: pbx, number: PHONE, userId: f.aUser.userId, orgId: f.orgA.orgId, minutesAgo: 10 + i });
  }
  const card = await personCard(staffCtx(f.l1), { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(card!.tickets).toHaveLength(20);
  expect(card!.ticketsMore).toBe(true);
  expect(card!.calls).toHaveLength(20);
  expect(card!.callsMore).toBe(true);
});

test('ровно 20 звонков: пометки "показаны последние 20" нет (проверка C7, И12)', async () => {
  const { f, pbx } = await seed();
  for (let i = 0; i < 19; i++) await seedCall({ accountId: pbx, number: PHONE, userId: f.aUser.userId, orgId: f.orgA.orgId, minutesAgo: 10 + i });
  const card = await personCard(staffCtx(f.l1), { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(card!.calls).toHaveLength(20);
  expect(card!.callsMore).toBe(false);
});
