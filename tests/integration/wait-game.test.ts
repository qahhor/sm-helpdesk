import { beforeEach, expect, test } from 'vitest';
import { getAgentTicket, postStaffMessage } from '@/modules/hdt/api';
import { readLineTimings, saveLineTimings } from '@/modules/hdt/api/timings';
import { chatView, sendChatMessage } from '@/modules/hdt/api/chat';
import { clientCtx, staffCtx } from './helpers/auth';
import { enableChat, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460): полоса чата получает время ожидания и
// порог настройки; настройку меняет только администратор, с записью в журнал. Приглашение "Сотрудник скоро ответит"
// только когда сотрудник в чате или на линии (решение 0462): иначе полоса обещает срок, и игру не предлагаем.

const saveWaitGame = (ctx: ReturnType<typeof staffCtx>, waitGame: { enabled: boolean; seconds: number }) =>
  saveLineTimings(ctx, { pickup: { p1: '', p2: '', p3: '', p4: '' }, sales: 15, live: 3, callback: 30, unidentified: 4, waitGame });
const readWaitGame = async (ctx: ReturnType<typeof staffCtx>) => (await readLineTimings(ctx)).waitGame;

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  await enableChat(f.orgA.orgId, f.orgB.orgId);
  await pools.root.query(`delete from hdc_settings where code = 'chat.wait_game'`);
  // Никого на линии: другие тесты оставляют сотрудников "на линии".
  await pools.root.query(`delete from hdt_agent_availability`);
});

test('полоса чата: ожидание от сообщения клиента, порог только при включённой игре, ответ сотрудника снимает ожидание', async () => {
  const ctx = await clientCtx(f.aUser);
  const { number, ticketId } = await sendChatMessage(ctx, { body: 'Вопрос' });
  await pools.root.query(`update hdt_tickets set ai_state = 'handed_off' where ticket_id = $1`, [ticketId]);
  const first = (await chatView(ctx, { state: '1' })).ticket!;
  expect(first.awaitingSince).not.toBeNull();
  // Игра по умолчанию выключена.
  expect(first.waitGameAfter).toBeNull();

  await saveWaitGame(staffCtx(f.adminStaff), { enabled: true, seconds: 15 });
  // Сотрудника в чате нет и на линии никого: полоса показывает срок ответа, "скоро ответит" было бы неправдой.
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ assigned: false, staffOnline: false, waitGameAfter: null });
  // Сотрудник взял чат: ответ правда скоро, игру предлагаем.
  await pools.root.query(`update hdt_tickets set assignee_id = $2 where ticket_id = $1`, [ticketId, f.l1.userId]);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ assigned: true, waitGameAfter: 15 });

  // Пока Тез готовит ответ, игру не предлагаем: у него своё состояние.
  await pools.root.query(`update hdt_tickets set ai_state = 'active' where ticket_id = $1`, [ticketId]);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ aiAnswering: true, waitGameAfter: null });
  await pools.root.query(`update hdt_tickets set ai_state = 'handed_off' where ticket_id = $1`, [ticketId]);

  // Ответ сотрудника снимает ожидание, новое сообщение клиента начинает его заново.
  const care = staffCtx(f.care);
  await postStaffMessage(care, { number, body: 'Внутренняя заметка', internal: true, seenVersion: (await getAgentTicket(care, number))!.version });
  expect((await chatView(ctx, { state: '1' })).ticket!.awaitingSince).not.toBeNull();
  await postStaffMessage(care, { number, body: 'Ответ поддержки', internal: false, seenVersion: (await getAgentTicket(care, number))!.version });
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ awaitingSince: null, waitGameAfter: null });
  await sendChatMessage(ctx, { body: 'Уточнение' });
  await pools.root.query(`update hdt_tickets set ai_state = 'handed_off' where ticket_id = $1`, [ticketId]);
  const again = (await chatView(ctx, { state: '1' })).ticket!;
  expect(again.awaitingSince).not.toBeNull();
  expect(Date.parse(again.awaitingSince!)).toBeGreaterThan(Date.parse(first.awaitingSince!));

  // Обычный режим: игра не к месту.
  await pools.root.query(`update hdt_tickets set mode = 'async' where ticket_id = $1`, [ticketId]);
  expect((await chatView(ctx, { state: '1' })).ticket).toMatchObject({ mode: 'async', waitGameAfter: null });
});

test('настройка: читает и меняет только администратор, значения проверяются, изменение в журнале', async () => {
  const admin = staffCtx(f.adminStaff);
  expect(await readWaitGame(admin)).toEqual({ enabled: false, seconds: 10 });
  await expect(readWaitGame(staffCtx(f.care))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveWaitGame(staffCtx(f.care), { enabled: true, seconds: 10 })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveWaitGame(admin, { enabled: true, seconds: 5 })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveWaitGame(admin, { enabled: true, seconds: 121 })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveWaitGame(admin, { enabled: true, seconds: 30 });
  expect(await readWaitGame(admin)).toEqual({ enabled: true, seconds: 30 });
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and object_id = 'chat.wait_game' order by created_on desc limit 1`);
  expect(audit.rows[0]?.diff).toMatchObject({ code: 'chat.wait_game', to: { enabled: true, seconds: 30 } });
  // Испорченная строка игру не включает.
  await pools.root.query(`update hdc_settings set value = '{"enabled": "да"}'::jsonb where code = 'chat.wait_game'`);
  expect(await readWaitGame(admin)).toEqual({ enabled: false, seconds: 10 });
});
