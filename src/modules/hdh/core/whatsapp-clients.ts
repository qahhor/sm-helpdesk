import 'server-only';
import { createHash } from 'node:crypto';
import { getEnv } from '@/env';
import type { ChannelAccount } from '../adapter';
import { createWhatsApp, getWhatsApp, type WhatsAppApi, whatsappOverride } from '../whatsapp';
import { accountSecret } from './secrets';

// Модуль hdh, слой core: клиент Cloud API на номер WhatsApp (план EXT1-2, решение 6; решение 0340). Номер,
// подключённый до EXT1-2 (secret_ref WHATSAPP_ACCESS_TOKEN), работает на секретах из окружения, как раньше. Остальные
// номера берут токен, секрет приложения и проверочный код из секретов аккаунта. Подпись вебхука каждого номера
// проверяется его секретом приложения.

const shared = globalThis as typeof globalThis & { __hubWhatsAppClients?: Map<string, { fingerprint: string; api: WhatsAppApi }> };
const cache = (shared.__hubWhatsAppClients ??= new Map());

export async function whatsappFor(account: Pick<ChannelAccount, 'accountId' | 'kind' | 'secretRef'>): Promise<WhatsAppApi> {
  const override = whatsappOverride();
  if (override) return override;
  if (account.secretRef === 'WHATSAPP_ACCESS_TOKEN') return getWhatsApp();
  const [token, appSecret, verifyToken] = await Promise.all([accountSecret(account, 'token'), accountSecret(account, 'app_secret'), accountSecret(account, 'verify_token')]);
  const fingerprint = createHash('sha256').update(`${token}\n${appSecret}\n${verifyToken}`).digest('hex');
  const known = cache.get(account.accountId);
  if (known && known.fingerprint === fingerprint) return known.api;
  const api = createWhatsApp({ token: token ?? undefined, appSecret: appSecret ?? undefined, verifyToken: verifyToken ?? undefined, apiUrl: getEnv().WHATSAPP_API_URL });
  cache.set(account.accountId, { fingerprint, api });
  return api;
}
