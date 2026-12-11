import { createHash } from 'node:crypto';
import { dbRows } from './db';

// Аккаунт АТС браузерных тестов (вехи C7 и CA). Основной аккаунт АТС один (hdh_accounts_u2, решение 0340), тесты calls-c7 и
// calls-c7-sc7 идут параллельно: у них один и тот же ключ вебхука и одни настройки, поэтому подготовка одного теста не
// ломает запросы другого. Обратной проверки звонка у заглушки стенда нет (HUB_TEST_PBX, решение 0312): новый звонок
// принимается только с адреса из настроек аккаунта, запросы тестов идут с localhost.

/** Ключ вебхука АТС браузерных тестов: 43 знака base64url, как у настоящего ключа. */
export const E2E_PBX_KEY = 'e2e-pbx-webhook-key-0123456789abcdefABCDEFG';
const CONFIG = JSON.stringify({ domain: 'smartup.onpbx.ru', allowedIps: ['127.0.0.1', '::1'], originate: true });

/** Аккаунт АТС с известным ключом и звонком из обращения. */
export async function e2ePbxAccount(): Promise<void> {
  const keyHash = createHash('sha256').update(E2E_PBX_KEY, 'utf8').digest('hex');
  await dbRows(`insert into hdh_accounts (kind, name, webhook_key_hash, secret_ref, config, is_primary) values ('pbx', 'АТС поддержки', $1, 'ONLINEPBX_API_KEY', $2::jsonb, true) on conflict do nothing`, [keyHash, CONFIG]);
  await dbRows(`update hdh_accounts set webhook_key_hash = $1, config = $2::jsonb, status = 'active' where kind = 'pbx' and is_primary`, [keyHash, CONFIG]);
}

/** Внутренний номер сотрудника на основной АТС браузерных тестов; номер, оставшийся за другим сотрудником, снимается. */
export async function e2eExtension(userId: string, extension: string): Promise<void> {
  const pbx = `(select account_id from hdh_accounts where kind = 'pbx' and is_primary)`;
  await dbRows(`delete from hdh_staff_extensions where account_id = ${pbx} and extension = $2 and user_id <> $1`, [userId, extension]);
  await dbRows(`insert into hdh_staff_extensions (user_id, account_id, extension) values ($1, ${pbx}, $2) on conflict (user_id, account_id) do update set extension = $2`, [userId, extension]);
}
