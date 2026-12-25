import 'server-only';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { withIdentity } from '@/db/with-identity';
import { logEvent } from '@/lib/log';
import type { AppPushTarget } from '@/modules/hdc/api';
import { getSecretBox } from '@/security/secret-box';
import { authAccount } from '../auth-schema';
import { organizations, servers } from '../schema';
import { pushSecretContext } from './servers';

// Модуль hdu, слой core: кому и куда отправить событие push в приложении Smartup (план MOB1, решение 0410). Событие
// идёт на сервер Smartup организации, у которого заданы адрес событий и секрет, и называет человека его учётной
// записью на этом сервере (sub, как при входе через Smartup). Нет учётной записи или сервер без push: события нет.
// Таблицы идентичности читаются под ролью hub_auth (withIdentity), секрет расшифровывается только в момент отправки.

const SYSTEM = { type: 'system', job: 'identity.app-push' } as const;

/** Действующий сервер организации с настроенным push. */
const pushServerOf = (orgId: string) =>
  and(eq(organizations.orgId, orgId), eq(servers.state, 'active'), isNotNull(servers.pushUrl), isNotNull(servers.pushSecret));

/** У кого из пользователей есть учётная запись на сервере организации с настроенным push: одним запросом на всех. */
export async function appPushLinkedManyTx(userIds: string[], orgId: string): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await withIdentity({ ...SYSTEM, orgId }, (tx) =>
    tx
      .select({ userId: authAccount.userId })
      .from(organizations)
      .innerJoin(servers, eq(servers.serverId, organizations.serverId))
      .innerJoin(authAccount, eq(authAccount.providerId, servers.code))
      .where(and(pushServerOf(orgId), inArray(authAccount.userId, userIds))),
  );
  return new Set(rows.map((row) => row.userId));
}

/** Адрес, секрет и sub для события push человеку из этой организации. Нет или секрет не открывается: null. */
export async function appPushTargetTx(userId: string, orgId: string): Promise<AppPushTarget | null> {
  const rows = await withIdentity(SYSTEM, (tx) =>
    tx
      .select({ serverCode: servers.code, pushUrl: servers.pushUrl, sealed: servers.pushSecret, subject: authAccount.accountId })
      .from(organizations)
      .innerJoin(servers, eq(servers.serverId, organizations.serverId))
      .innerJoin(authAccount, eq(authAccount.providerId, servers.code))
      .where(and(pushServerOf(orgId), eq(authAccount.userId, userId)))
      .limit(1),
  );
  const row = rows[0];
  if (!row?.pushUrl || !row.sealed) return null;
  try {
    return { serverCode: row.serverCode, pushUrl: row.pushUrl, secret: getSecretBox().open(row.sealed, pushSecretContext(row.serverCode)), subject: row.subject };
  } catch {
    // Секрет не открывается (сменили ключ без перешифровки): событие не уходит, в журнал работы только код сервера.
    logEvent('warn', 'app_push.secret_unreadable', { server: row.serverCode });
    return null;
  }
}
