import { expect, test } from 'vitest';
import type { Tx } from '@/db/client';
import { writeSettingTx } from '@/modules/hdc/settings';

// Разбор hdc (MR11, решение 0506): в настройках секретов нет (ТЗ 11.11), а значение настройки целиком уходит в журнал
// аудита на 3 года. Настройку с кодом секрета (ключ, токен, пароль) запись отклоняет до обращения к базе.

const noDb = new Proxy({}, { get: () => { throw new Error('обращение к базе'); } }) as unknown as Tx;

test('код настройки со словом секрета отклоняется до записи', async () => {
  for (const code of ['resend.api_key', 'telegram.bot_token', 'mail.smtp_password', 'pbx.webhook_secret', 'smartup.apiKey']) {
    await expect(writeSettingTx(noDb, code, 'x'), code).rejects.toThrow('секрет');
  }
});

test('обычные коды настроек проходят проверку', async () => {
  for (const code of ['telephony.keep_days', 'mail.inbound_tests', 'notify.oncall_emails', 'agent.team_chat_id']) {
    await expect(writeSettingTx(noDb, code, 1), code).rejects.toThrow('обращение к базе');
  }
});
