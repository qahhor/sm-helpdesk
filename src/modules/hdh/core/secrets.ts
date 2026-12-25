import 'server-only';
import { and, eq } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { writeAudit } from '@/modules/hdc/api';
import { getSecretBox } from '@/security/secret-box';
import type { ChannelAccount } from '../adapter';
import type { AccountSecretName } from '../pref';
import { accountSecrets } from '../schema';
import { deleteUnusedAccountTx } from './accounts';

// Модуль hdh, слой core: секреты аккаунта канала (план EXT1-2, решение 2; решение 0340). Токен бота, секрет вебхука,
// секрет приложения Meta, ключ API АТС хранятся зашифрованными (формат v1., ключ ENCRYPTION_KEY), как токен бота
// дежурных (hdn_channel_secrets) и секреты серверов Smartup. Таблицу читает и пишет только система. Значение в журнал
// аудита, логи и ответы экрана не попадает.
//
// Запасной путь для аккаунтов, подключённых до EXT1-2: у них задан secret_ref, и значение берётся из окружения, как
// раньше. Зашифрованное значение в базе важнее окружения.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.secrets' };

/** Контекст шифрования: строка, перенесённая к другому аккаунту или под другое имя, не расшифруется. */
export const accountSecretContext = (accountId: string, name: AccountSecretName) => `hdh_account_secrets:${accountId}:${name}`;

/** Переменные окружения прежнего подключения (один аккаунт вида на портал). Только этот закрытый список. */
const ENV_TOKEN_REFS = ['TELEGRAM_BOT_TOKEN', 'WHATSAPP_ACCESS_TOKEN', 'ONLINEPBX_API_KEY', 'TEST_CHANNEL_SECRET'] as const;
type EnvTokenRef = (typeof ENV_TOKEN_REFS)[number];
const isEnvTokenRef = (value: string | null): value is EnvTokenRef => value !== null && (ENV_TOKEN_REFS as readonly string[]).includes(value);

function envFallback(account: Pick<ChannelAccount, 'kind' | 'secretRef'>, name: AccountSecretName): string | null {
  if (!isEnvTokenRef(account.secretRef)) return null;
  const env = getEnv();
  switch (name) {
    case 'token':
    case 'api_key':
      return env[account.secretRef] ?? null;
    case 'webhook_secret':
      return account.kind === 'telegram_bot' ? (env.TELEGRAM_WEBHOOK_SECRET ?? null) : null;
    case 'app_secret':
      return account.kind === 'whatsapp_number' ? (env.WHATSAPP_APP_SECRET ?? null) : null;
    case 'verify_token':
      return account.kind === 'whatsapp_number' ? (env.WHATSAPP_VERIFY_TOKEN ?? null) : null;
  }
}

/** Секрет аккаунта: из базы, иначе из окружения по secret_ref. Нет нигде: null. */
export async function accountSecret(account: Pick<ChannelAccount, 'accountId' | 'kind' | 'secretRef'>, name: AccountSecretName): Promise<string | null> {
  const [row] = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) =>
    tx
      .select({ sealed: accountSecrets.sealed })
      .from(accountSecrets)
      .where(and(eq(accountSecrets.accountId, account.accountId), eq(accountSecrets.name, name)))
      .limit(1),
  );
  if (row) return getSecretBox().open(row.sealed, accountSecretContext(account.accountId, name));
  return envFallback(account, name);
}

/** Какие секреты аккаунта сохранены в базе (для экрана: "задан", без значения). */
export async function storedSecretNames(accountIds: string[]): Promise<Map<string, AccountSecretName[]>> {
  const result = new Map<string, AccountSecretName[]>();
  if (accountIds.length === 0) return result;
  const rows = await withActor({ ...SYSTEM, wide: 'portal' }, (tx) => tx.select({ accountId: accountSecrets.accountId, name: accountSecrets.name }).from(accountSecrets));
  for (const row of rows) {
    if (!accountIds.includes(row.accountId)) continue;
    result.set(row.accountId, [...(result.get(row.accountId) ?? []), row.name]);
  }
  return result;
}

/**
 * Сохранение секретов аккаунта (только администратор, проверка прав у вызывающего). Пишет система, запись в журнал
 * аудита в той же транзакции: имена секретов и кто менял, без значений.
 */
export async function saveAccountSecretsTx(staff: StaffActor, accountId: string, values: Partial<Record<AccountSecretName, string>>): Promise<void> {
  const entries = Object.entries(values).filter((e): e is [AccountSecretName, string] => typeof e[1] === 'string' && e[1].length > 0);
  if (entries.length === 0) return;
  const box = getSecretBox();
  await withActor({ ...SYSTEM, wide: 'portal' }, async (tx) => {
    for (const [name, value] of entries) {
      const sealed = box.seal(value, accountSecretContext(accountId, name));
      await tx
        .insert(accountSecrets)
        .values({ accountId, name, sealed })
        .onConflictDoUpdate({ target: [accountSecrets.accountId, accountSecrets.name], set: { sealed } });
    }
    await writeAudit(tx, { action: 'channel.secrets_saved', objectType: 'channel_account', objectId: accountId, diff: { names: entries.map(([name]) => name), by: staff.userId } });
  });
}

/** Перешифровка текущим ключом (команда hub secrets:reseal). Нерасшифрованные строки не трогаются, счёт в итоге. */
export async function resealAccountSecrets(actor: SystemActor): Promise<{ resealed: number; failed: string[] }> {
  const box = getSecretBox();
  return withActor(actor, async (tx) => {
    const rows = await tx.select({ accountId: accountSecrets.accountId, name: accountSecrets.name, sealed: accountSecrets.sealed }).from(accountSecrets);
    let resealed = 0;
    const failed: string[] = [];
    for (const row of rows) {
      const context = accountSecretContext(row.accountId, row.name);
      let next: string | null;
      try {
        next = box.needsReseal(row.sealed, context) ? box.reseal(row.sealed, context) : null;
      } catch {
        failed.push(`${row.accountId}:${row.name}`);
        continue;
      }
      if (next === null) continue;
      await tx
        .update(accountSecrets)
        .set({ sealed: next })
        .where(and(eq(accountSecrets.accountId, row.accountId), eq(accountSecrets.name, row.name)));
      resealed += 1;
    }
    if (resealed > 0 || failed.length > 0) await writeAudit(tx, { action: 'secrets.resealed', objectType: 'channel_account', diff: { resealed, failed: failed.length } });
    return { resealed, failed };
  });
}

/**
 * Секреты нового аккаунта (HDH1, К1; решение 0600). Секреты пишет система, аккаунт создаёт администратор: одной
 * транзакцией их не записать. Сбой записи удаляет только что созданный аккаунт, чтобы не остался канал без секретов,
 * и уходит наружу: администратор видит ошибку и повторяет подключение.
 */
export async function secretsOrRollback(actor: StaffActor, accountId: string, values: Partial<Record<AccountSecretName, string>>): Promise<void> {
  try {
    await saveAccountSecretsTx(actor, accountId, values);
  } catch (error) {
    await deleteUnusedAccountTx(actor, { ...SYSTEM, wide: 'cross' }, accountId, 'secrets_failed').catch(() => 'in_use');
    throw error;
  }
}

