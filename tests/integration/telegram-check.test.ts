import { expect, test } from 'vitest';
import { checkTelegram, connectTelegram } from '@/modules/hdh/api/accounts';
import { TelegramError } from '@/modules/hdn/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { channelsPerTest } from './helpers/channels';
import { pools } from './helpers/db';
import { memoryBotPerTest } from './helpers/telegram';

// Кнопка "Проверить" на вкладке Telegram (аудит 06.12.2026, Н7, решение 0318): свежий getMe и getWebhookInfo, только
// чтение, только администратор. Ключ вебхука в ответ не попадает.

channelsPerTest();
const tg = memoryBotPerTest();

const auditCount = async () => Number((await pools.root.query(`select count(*)::int as n from hdc_audit_log`)).rows[0].n);

test('бот отвечает, вебхук стоит на адресе подключённого аккаунта, очередь и последняя ошибка', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await connectTelegram(admin);
  const url = tg.bot.webhooks.at(-1)?.url as string;
  const errorOn = new Date('2026-12-09T10:00:00Z');
  tg.bot.webhookInfo = { url, pendingUpdateCount: 3, lastErrorDate: errorOn };
  const before = await auditCount();
  const result = await checkTelegram(admin);
  expect(result).toEqual({ bot: { ok: true, username: 'hub_test_bot', privacyOff: false }, webhook: 'match', pendingUpdateCount: 3, lastErrorDate: errorOn });
  expect(JSON.stringify(result)).not.toContain(url.split('/').at(-1));
  // Только чтение: журнал не растёт, вебхук не переставлен.
  expect(await auditCount()).toBe(before);
  expect(tg.bot.webhooks.at(-1)?.url).toBe(url);
});

test('вебхук на чужом адресе, без вебхука (опрос), выключенный режим приватности', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await connectTelegram(admin);
  tg.bot.webhookInfo = { url: 'https://other.example/hook', pendingUpdateCount: 0, lastErrorDate: null };
  expect((await checkTelegram(admin)).webhook).toBe('other');
  tg.bot.webhookInfo = { url: '', pendingUpdateCount: 0, lastErrorDate: null };
  expect((await checkTelegram(admin)).webhook).toBe('none');
  tg.bot.canReadAllGroupMessages = true;
  expect((await checkTelegram(admin)).bot).toEqual({ ok: true, username: 'hub_test_bot', privacyOff: true });
});

test('Telegram не ответил: проверка сообщает это, а не падает', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await connectTelegram(admin);
  tg.bot.getMeError = new TelegramError('getMe', null);
  tg.bot.webhookInfoError = new TelegramError('getWebhookInfo', null);
  expect(await checkTelegram(admin)).toEqual({ bot: { ok: false }, webhook: 'unknown', pendingUpdateCount: null, lastErrorDate: null });
});

test('не администратор: отказ; бот не подключён: not_found', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await expect(checkTelegram(admin)).rejects.toMatchObject({ code: 'not_found' });
  await connectTelegram(admin);
  for (const role of ['care', 'agent_l1', 'product'] as const)
    await expect(checkTelegram(staffCtx(await staffWithRole(role)))).rejects.toMatchObject({ code: 'forbidden' });
});
