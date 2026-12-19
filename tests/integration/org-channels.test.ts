import { expect, test } from 'vitest';
import { orgChannels, personCard } from '@/modules/hdh/api/history';
import { moveGuestCalls } from '@/modules/hdh/api/jobs';
import { applyGuestMerges } from '@/modules/hdt/api';
import { resolveChannelSender } from '@/modules/hdu/api/channel-senders';
import { ensureServiceOrg } from '@/modules/hdu/api/guests';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { rootWithoutTriggers } from './helpers/agent';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { channelAccount, seedCall, seedChannelTicket, seedGroup, seedIdentity } from './helpers/history';
import { seedTwoOrgs } from './isolation/fixture';

// Веха C7, поток Б (CH-07, CH-52; план C7, решения 11 и 12): вкладка "Все каналы" карточки организации и карточка
// гостя из "Неопознанных". Данные второй организации в ленту не просачиваются; у служебной организации вкладки нет;
// после слияния гостя с пользователем его обращения и звонки видны в карточке пользователя.

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;

async function seed() {
  const f = await seedTwoOrgs();
  const pbx = await channelAccount('pbx');
  const bot = await channelAccount('telegram_bot');
  await seedGroup(bot, f.orgA.orgId, 'ACME: проект внедрения');
  await seedGroup(bot, f.orgB.orgId, 'Globex: закрытая группа');
  await seedGroup(bot, null, 'Группа без организации');
  await seedIdentity(f.aUser.userId, 'telegram', '777000201', 'Alisher');
  await seedIdentity(f.aAdmin.userId, 'telegram', '777000202', 'Dilnoza');
  await seedIdentity(f.aAdmin.userId, 'whatsapp', '998935550101');
  await seedIdentity(f.bUser.userId, 'telegram', '777000203', 'Timur');
  await seedIdentity(f.bUser.userId, 'phone', '+998907000203');
  const aTelegram = await seedChannelTicket({ orgId: f.orgA.orgId, authorId: f.aUser.userId, source: 'telegram', title: 'А: вопрос из Telegram' });
  const aOld = await seedChannelTicket({ orgId: f.orgA.orgId, authorId: f.aAdmin.userId, source: 'whatsapp', title: 'А: старое из WhatsApp', daysAgo: 120 });
  const bChat = await seedChannelTicket({ orgId: f.orgB.orgId, authorId: f.bUser.userId, source: 'chat', title: 'Б: чат с сайта' });
  const aCall = await seedCall({ accountId: pbx, number: '+998901110301', userId: f.aAdmin.userId, orgId: f.orgA.orgId, ticketId: f.tickets.aPrivate.ticketId, minutesAgo: 3 });
  const bCall = await seedCall({ accountId: pbx, number: '+998907000203', userId: f.bUser.userId, orgId: f.orgB.orgId, status: 'missed', minutesAgo: 2 });
  return { f, pbx, aTelegram, aOld, bChat, aCall, bCall };
}

test('"Все каналы": группы организации, счётчики привязок, обращения по источникам за 90 дней и общая лента только этой организации (CH-07)', async () => {
  const { f, aTelegram, aOld, bChat, aCall, bCall } = await seed();
  const view = await orgChannels(staffCtx(f.l1), f.orgA.orgId);
  expect(view).not.toBeNull();
  expect(view!.groups.map((g) => g.title)).toEqual(['ACME: проект внедрения']);
  expect(view!.identityCounts).toEqual({ telegram: 2, whatsapp: 1 });
  // Источники за 90 дней: три обращения набора из портала и одно из Telegram; старое из WhatsApp не считается.
  expect(Object.fromEntries(view!.sources.map((s) => [s.source, s.count]))).toEqual({ portal: 3, telegram: 1 });
  // Лента: обращения и звонки организации А одной лентой, свежие сверху, с именем человека.
  const tickets = view!.feed.flatMap((e) => (e.kind === 'ticket' ? [e.ticket.number] : []));
  expect(tickets).toEqual(expect.arrayContaining([f.tickets.aOrg.number, f.tickets.aPrivate.number, f.tickets.aMine.number, aTelegram.number, aOld.number]));
  expect(tickets).not.toContain(bChat.number);
  expect(tickets).not.toContain(f.tickets.bOrg.number);
  const calls = view!.feed.flatMap((e) => (e.kind === 'call' ? [e.call] : []));
  expect(calls).toEqual([expect.objectContaining({ callId: aCall, number: '+998 90 *** ** 01', ticketNumber: f.tickets.aPrivate.number })]);
  expect(calls.map((c) => c.callId)).not.toContain(bCall);
  expect(view!.feed.find((e) => e.kind === 'call')).toMatchObject({ personId: f.aAdmin.userId, personName: 'Дильноза' });
  expect(view!.feed.find((e) => e.kind === 'ticket' && e.ticket.number === aTelegram.number)).toMatchObject({ personId: f.aUser.userId, personName: 'Алишер' });
  const times = view!.feed.map((e) => e.at.getTime());
  expect(times).toEqual([...times].sort((a, b) => b - a));
  // Ничего из организации Б, полных номеров и идентификаторов Telegram в ответе нет.
  const text = JSON.stringify(view);
  for (const leak of ['Globex', 'Секрет Б', 'Б: чат', 'Тимур', '777000', '901110301', '907000203', '935550101']) expect(text, leak).not.toContain(leak);
  // Вторая организация видит своё.
  const other = await orgChannels(staffCtx(f.l1), f.orgB.orgId);
  expect(other!.groups.map((g) => g.title)).toEqual(['Globex: закрытая группа']);
  expect(other!.identityCounts).toEqual({ telegram: 1, phone: 1 });
  expect(other!.feed.flatMap((e) => (e.kind === 'call' ? [e.call.callId] : []))).toEqual([bCall]);
});

test('"Все каналы": у служебной организации вкладки нет; негодный адрес "не найдено"; клиент и AI-сотрудник получают отказ; вне ролей линии лента без звонков', async () => {
  const { f, aCall } = await seed();
  await ensureServiceOrg();
  const l1 = staffCtx(f.l1);
  expect(await orgChannels(l1, SERVICE_ORG_ID)).toBeNull();
  expect(await orgChannels(l1, 'не-идентификатор')).toBeNull();
  expect(await orgChannels(l1, '00000000-0000-7000-8000-000000000000')).toBeNull();
  await expect(orgChannels((await clientCtx(f.aAdmin)) as never, f.orgA.orgId)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(orgChannels(staffCtx(await staffWithRole('agent_bot')), f.orgA.orgId)).rejects.toMatchObject({ code: 'forbidden' });
  const product = await orgChannels(staffCtx(await staffWithRole('product')), f.orgA.orgId);
  expect(product!.callsShown).toBe(false);
  expect(product!.feed.some((e) => e.kind === 'call')).toBe(false);
  expect(JSON.stringify(product)).not.toContain(aCall);
  expect(product!.feed.length).toBeGreaterThan(0);
  expect((await orgChannels(l1, f.orgA.orgId))!.callsShown).toBe(true);
});

async function callGuest(number: string): Promise<string> {
  const sender = await resolveChannelSender({ kind: 'call', externalId: number, displayName: `+998 ** ${number.slice(-2)}` });
  expect(sender.state).toBe('guest');
  return sender.userId;
}

test('гость из "Неопознанных": в карточке только его обращения и звонки; после слияния они видны в карточке пользователя (решение 12)', async () => {
  const { f, pbx } = await seed();
  const l1 = staffCtx(f.l1);
  const guest = await callGuest('+998907770011');
  const stranger = await callGuest('+998907770022');
  const mine = await seedChannelTicket({ orgId: SERVICE_ORG_ID, authorId: guest, source: 'phone', title: 'Пропущенный звонок гостя' });
  const foreign = await seedChannelTicket({ orgId: SERVICE_ORG_ID, authorId: stranger, source: 'phone', title: 'Пропущенный звонок постороннего' });
  const myCall = await seedCall({ accountId: pbx, number: '+998907770011', ticketId: mine.ticketId, status: 'missed', minutesAgo: 8 });
  const foreignCall = await seedCall({ accountId: pbx, number: '+998907770022', ticketId: foreign.ticketId, status: 'missed', minutesAgo: 7 });

  const card = await personCard(l1, { orgId: SERVICE_ORG_ID, userId: guest });
  expect(card).not.toBeNull();
  expect(card!.org.isService).toBe(true);
  expect(card!.person.source).toBe('guest');
  expect(card!.person.identities).toEqual([expect.objectContaining({ kind: 'call', verified: 'none', label: '+998 90 *** ** 11' })]);
  expect(card!.tickets.map((t) => t.number)).toEqual([mine.number]);
  expect(card!.calls!.map((c) => c.callId)).toEqual([myCall]);
  expect(card!.calls![0]).toMatchObject({ number: '+998 90 *** ** 11', ticketNumber: mine.number });
  expect(card!.person.pendingMerge).toBe(false);
  expect(JSON.stringify(card)).not.toContain('907770011');
  expect(JSON.stringify(card)).not.toContain(foreignCall);
  // Гость не участник организации клиента: его карточки там нет.
  expect(await personCard(l1, { orgId: f.orgA.orgId, userId: guest })).toBeNull();

  // Слияние записано и ждёт применения: карточка гостя говорит об этом. Слияние из общего набора данных (Тимур с
  // Алишером) этому тесту не нужно.
  await pools.root.query(`delete from hdu_guest_merges`);
  await pools.root.query(`insert into hdu_guest_merges (guest_user_id, user_id) values ($1, $2)`, [guest, f.aUser.userId]);
  expect((await personCard(l1, { orgId: SERVICE_ORG_ID, userId: guest }))!.person.pendingMerge).toBe(true);
  const before = await personCard(l1, { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(before!.tickets.map((t) => t.number)).not.toContain(mine.number);
  expect(before!.calls).toEqual([]);

  expect(await applyGuestMerges(SYSTEM, (guestUserId, userId) => moveGuestCalls(SYSTEM, guestUserId, userId))).toBeGreaterThanOrEqual(1);
  const after = await personCard(l1, { orgId: f.orgA.orgId, userId: f.aUser.userId });
  expect(after!.tickets.map((t) => t.number)).toContain(mine.number);
  expect(after!.tickets.map((t) => t.number)).not.toContain(foreign.number);
  expect(after!.calls!.map((c) => c.callId)).toEqual([myCall]);
  expect((await pools.root.query(`select user_id, org_id from hdh_calls where call_id = $1`, [myCall])).rows[0]).toEqual({ user_id: f.aUser.userId, org_id: f.orgA.orgId });
  // Звонок постороннего гостя остался ничьим.
  expect((await pools.root.query(`select user_id, org_id from hdh_calls where call_id = $1`, [foreignCall])).rows[0]).toEqual({ user_id: null, org_id: null });
  // И в ленте организации пользователя звонок теперь есть.
  const feed = (await orgChannels(l1, f.orgA.orgId))!.feed;
  expect(feed.flatMap((e) => (e.kind === 'call' ? [e.call.callId] : []))).toContain(myCall);
  // Повтор слияния ничего не ломает.
  await moveGuestCalls(SYSTEM, guest, f.aUser.userId);
  expect((await personCard(l1, { orgId: f.orgA.orgId, userId: f.aUser.userId }))!.calls).toHaveLength(1);
});

test('CC1 П09. Общая лента не теряет звонки и обращения при равном времени',async()=>{
  const {f,pbx}=await seed();
  const orgId=f.orgA.orgId;
  for(let i=0;i<25;i++) {
    await seedChannelTicket({orgId,authorId:f.aUser.userId,source:'chat',title:'Тест '+i});
    await seedCall({accountId:pbx,number:'+998901110301',orgId,userId:f.aUser.userId});
  }
  await pools.root.query("update hdh_calls set started_on=now()-interval '2 days' where org_id=$1",[orgId]);
  const ctx=staffCtx(f.l1);
  let page=await orgChannels(ctx,orgId);
  const seen=new Set<string>();
  let pages=0;
  while(page) {
    expect(++pages).toBeLessThan(6);
    for(const row of page.feed) {
      const key=row.kind==='call'?row.call.callId:String(row.ticket.number);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
    if(!page.next) break;
    page=await orgChannels(ctx,orgId,page.next);
  }
  expect(seen.size).toBe(56);
  expect(pages).toBe(3);
});

test('CC1 П09. Граница страниц внутри одной миллисекунды сохраняет порядок номеров и звонок', async () => {
  const { f, pbx } = await seed();
  const ctx = staffCtx(f.l1);
  const orgId = f.orgA.orgId;
  const numbers: number[] = [];
  for (let i = 0; i < 25; i++) {
    const ticket = await seedChannelTicket({ orgId, authorId: f.aUser.userId, source: 'chat', title: 'Страница ' + i });
    numbers.push(ticket.number);
  }
  // Более поздние номера созданы на несколько микросекунд раньше. В браузере у них одно время.
  const at = new Date(Date.now() + 1).toISOString();
  await rootWithoutTriggers(
    `update hdt_tickets set created_on = $1::timestamptz + ($2::bigint - number) * interval '1 microsecond'
      where org_id = $3 and number = any($4::bigint[])`,
    [at, numbers.at(-1), orgId, numbers],
  );
  const callId = await seedCall({ accountId: pbx, number: '+998901110301', orgId, userId: f.aUser.userId });
  await pools.root.query('update hdh_calls set started_on = $1, answered_on = $1, ended_on = $1 where call_id = $2', [at, callId]);
  const first = await orgChannels(ctx, orgId);
  expect(first!.next).toBeDefined();
  const second = await orgChannels(ctx, orgId, first!.next);
  const keys = [...first!.feed, ...second!.feed].map((row) => row.kind === 'ticket' ? row.ticket.number : row.call.callId);
  expect(keys.slice(0, 26)).toEqual([...numbers.reverse(), callId]);
});
