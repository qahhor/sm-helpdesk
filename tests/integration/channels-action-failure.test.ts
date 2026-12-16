import { beforeEach, expect, test, vi } from 'vitest';
import { processInbound } from '@/modules/hdh/api/jobs';
import { createWhatsAppLinkCode } from '@/modules/hdu/api/whatsapp';
import { clientCtx } from './helpers/auth';
import { CHANNEL_SYSTEM, channelsPerTest, outboxOf } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { botNotices, postTelegram, telegramAccountRow, tgButton, tgMessage, deliverTelegram } from './helpers/telegram-channel';
import { deliverWhatsApp, memoryWhatsAppPerTest, waText, whatsappAccountRow } from './helpers/whatsapp-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDH1, часть А (разбор hdh-improve.md, Б4; решение 0600): действие, которое отмечается разобранным до вызова, при
// сбое не пропадает молча. Привязка кодом WhatsApp: клиент получает просьбу повторить, код не потрачен. Пересылка
// сотрудником: повтор задачи кнопки создаёт обращение, а не отвечает "выбор устарел".

const fail = vi.hoisted(() => ({ link: false, ticket: false }));

vi.mock('@/modules/hdu/api/whatsapp', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/modules/hdu/api/whatsapp')>();
  return {
    ...real,
    consumeWhatsAppLink: async (...args: Parameters<typeof real.consumeWhatsAppLink>) => {
      if (fail.link) {
        fail.link = false;
        throw new Error('сбой базы');
      }
      return real.consumeWhatsAppLink(...args);
    },
  };
});

vi.mock('@/modules/hdt/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/modules/hdt/api')>();
  return {
    ...real,
    createTicketForClient: async (...args: Parameters<typeof real.createTicketForClient>) => {
      if (fail.ticket) {
        fail.ticket = false;
        throw new Error('сбой базы');
      }
      return real.createTicketForClient(...args);
    },
  };
});

channelsPerTest();
memoryBotPerTest();
memoryWhatsAppPerTest();
let f: Fixture;
let nextId = 771_000;
beforeEach(async () => {
  f = await seedTwoOrgs();
  fail.link = false;
  fail.ticket = false;
});

const linkedWa = (waId: string) => pools.root.query(`select user_id from hdu_contact_identities where kind = 'whatsapp' and external_id = $1 and verified = 'linked'`, [waId]).then((r) => r.rows);

test('привязка кодом WhatsApp при сбое: бот просит повторить, код не потрачен, повтор привязывает (Б4)', async () => {
  const account = await whatsappAccountRow();
  const { code } = (await createWhatsAppLinkCode(await clientCtx(f.aUser))) as { code: string };
  fail.link = true;
  const first = waText({ waId: '998901117001' }, `SMARTUP ${code}`);
  expect(await deliverWhatsApp(account, first.body, [`m:${first.id}`])).toEqual(['command']);
  expect(await linkedWa('998901117001')).toEqual([]);
  expect((await outboxOf(account.accountId, '998901117001')).map((o) => o.payload.notice)).toContain('action_failed');

  const again = waText({ waId: '998901117001' }, `SMARTUP ${code}`);
  await deliverWhatsApp(account, again.body, [`m:${again.id}`]);
  expect(await linkedWa('998901117001')).toEqual([{ user_id: f.aUser.userId }]);
});

test('пересылка сотрудником при сбое создания: повтор задачи кнопки создаёт обращение, а не "выбор устарел" (Б4)', async () => {
  const account = await telegramAccountRow();
  const staff = { id: ++nextId, first_name: 'Менеджер' };
  await linkTelegramFixture(f.care, staff.id);
  const clientTg = ++nextId;
  await linkTelegramFixture(f.aUser, clientTg);
  const fwd = tgMessage(staff, 'Не грузится отчёт по остаткам', { forward_origin: { type: 'user', date: 1, sender_user: { id: clientTg, is_bot: false, first_name: 'Алишер' } } });
  expect((await deliverTelegram(account, fwd)).result).toBe('awaiting_choice');
  const choose = (await botNotices(account.accountId, staff.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload as { anchor: string };

  fail.ticket = true;
  const button = tgButton(staff, `f:0:${choose.anchor}`);
  expect((await postTelegram(account.key, button)).status).toBe(200);
  const inboundId = (await pools.root.query(`select inbound_id from hdh_inbound where account_id = $1 and external_event_id = $2`, [account.accountId, String(button.update_id)])).rows[0].inbound_id as string;
  await expect(processInbound(CHANNEL_SYSTEM, inboundId)).rejects.toThrow('сбой базы');
  // Повтор задачи той же кнопки.
  expect(await processInbound(CHANNEL_SYSTEM, inboundId)).toBe('button');
  const last = (await botNotices(account.accountId, staff.id)).filter((n) => n.template === 'channel_notice').at(-1)?.payload;
  expect(last).toMatchObject({ notice: 'forward_created' });
  expect((await pools.root.query(`select count(*)::int as n from hdt_tickets where description = 'Не грузится отчёт по остаткам'`)).rows[0].n).toBe(1);
});
