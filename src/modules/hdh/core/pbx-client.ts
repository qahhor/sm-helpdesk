import 'server-only';
import type { ChannelAccount } from '../adapter';
import { getEnv } from '@/env';
import { createOnlinePbx, type PbxApi, pbxOverride } from '../pbx';
import { pbxProviderOf } from '../pbx-providers';
import { accountSecret } from './secrets';

// Модуль hdh, слой core: клиент API АТС на аккаунт (план EXT1-2, решение 4; решение 0340). Провайдер из настроек
// аккаунта, ключ API из секретов аккаунта или, у АТС, подключённой до EXT1-2, из окружения (secret_ref). Заглушка
// тестов и стенда одна на процесс и подменяет клиента всех АТС.

/** Выключенный клиент (неизвестный провайдер): без ключа сетевых запросов нет. */
const off = (): PbxApi => createOnlinePbx({ apiKey: undefined, apiUrl: getEnv().ONLINEPBX_API_URL });

export async function pbxApiFor(account: Pick<ChannelAccount, 'accountId' | 'kind' | 'secretRef' | 'config'>): Promise<PbxApi> {
  const override = pbxOverride();
  if (override) return override;
  const provider = pbxProviderOf(account.config);
  if (!provider) return off();
  return provider.createApi({ apiKey: await accountSecret(account, 'api_key') });
}
