import { beforeEach, expect, test } from 'vitest';
import { telegramLinked } from '@/modules/hdu/api/recipients';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { linkTelegramFixture, memoryBotPerTest } from './helpers/telegram';
import { deliverTelegram, telegramAccountRow, tgMessage } from './helpers/telegram-channel';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDH1, часть Е (разбор hdh-improve.md, Б7; решение 0600): клиент заблокировал бота (Telegram ответил 403), потом
// разблокировал и написал боту. Уведомления в Telegram снова идут без новой привязки, оба перехода в журнале аудита.

channelsPerTest();
memoryBotPerTest();
let f: Fixture;
let nextId = 880_000;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

const auditOf = (userId: string) =>
  pools.root.query(`select action from hdc_audit_log where object_id = $1 and action like 'telegram.bot_%' order by created_on`, [userId]).then((r) => r.rows.map((x) => x.action as string));

test('клиент снова пишет боту после блокировки: отметка снимается, уведомления в Telegram возобновляются (Б7)', async () => {
  const chat = ++nextId;
  await linkTelegramFixture(f.aUser, chat);
  // Отправка уведомления получила 403: так модуль уведомлений отмечает блокировку.
  await pools.root.query(`update hdu_contact_identities set is_blocked = true where kind = 'telegram' and external_id = $1`, [String(chat)]);
  expect(await telegramLinked(f.aUser.userId)).toBe(false);

  const account = await telegramAccountRow();
  await deliverTelegram(account, tgMessage({ id: chat }, 'Здравствуйте, бот снова доступен'));
  expect(await telegramLinked(f.aUser.userId)).toBe(true);
  expect(await auditOf(f.aUser.userId)).toContain('telegram.bot_unblocked');

  // Повторное сообщение журнал не дублирует.
  await deliverTelegram(account, tgMessage({ id: chat }, 'Ещё вопрос'));
  expect((await auditOf(f.aUser.userId)).filter((a) => a === 'telegram.bot_unblocked')).toHaveLength(1);
});

test('чужой Telegram без привязки ничего не снимает', async () => {
  const chat = ++nextId;
  const account = await telegramAccountRow();
  await deliverTelegram(account, tgMessage({ id: chat }, 'Здравствуйте'));
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'telegram.bot_unblocked' and diff ->> 'chat' = $1`, [String(chat)])).rows[0].n).toBe(0);
});
