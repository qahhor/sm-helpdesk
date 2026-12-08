import 'server-only';
import { and, eq, like } from 'drizzle-orm';
import { withIdentity } from '@/db/with-identity';
import { getEnv } from '@/env';
import { writeAudit } from '@/modules/hdc/api';
import { findOrCreateSmartupUser } from '../core/embed';
import { signEmbedToken } from '../core/embed-token';
import { provisionFromSmartup } from '../core/provision';
import { memberships, organizations, servers } from '../schema';

// Модуль hdu, слой api: клиенты для замера 500 потоков чата (веха CA, поток Б, задача Б5; план CA, решение 16; строка
// CA-S5). Команда hub load:prepare создаёт на сервере Smartup организацию с пометкой "нагрузка" (идентификатор компании
// load-<запуск>) и клиентов тем же путём, что первый вход из виджета, и выдаёт им токены виджета. hub load:cleanup
// переводит организации нагрузки и их членства в passive: токены сразу перестают действовать. Обращения и сообщения
// замера не удаляются: удаление обращений требует отдельного согласования политик RLS (решение 0296, ответ 7). Обе
// команды работают только на staging и на локальном стенде.

/** Пометка организаций нагрузки: идентификатор компании на сервере Smartup (в очистке тот же префикс шаблоном 'load-%'). */
export const LOAD_COMPANY_PREFIX = 'load-';
export const LOAD_STREAMS_MAX = 1000;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Окружение, где можно создавать данные нагрузки, решается только по адресу портала HUB_URL: портал на этой машине или
 * адрес staging (метка staging в имени узла: staging.hub..., hub-staging...). NODE_ENV не учитывается: development на
 * машине с адресом production не открывает команды (проверка 08.12.2026). Иначе отказ.
 */
export function loadStandAllowed(env: { HUB_URL?: string | undefined }): boolean {
  let host: string;
  try {
    host = new URL(env.HUB_URL ?? '').hostname;
  } catch {
    return false;
  }
  if (LOCAL_HOSTS.has(host) || host.endsWith('.localhost')) return true;
  return host.split('.').some((label) => label === 'staging' || label.startsWith('staging-') || label.endsWith('-staging'));
}

export type LoadClients = { orgId: string; clients: { userId: string; token: string }[] };

/**
 * Организация нагрузки и streams клиентов с токенами виджета. Сервер должен быть включён и с включённым виджетом.
 * Токен живёт 15 минут (срок токена виджета): замер запускается сразу после подготовки.
 */
export async function prepareLoadClients(input: { serverCode: string; streams: number; runId: string }): Promise<LoadClients | { error: 'server' | 'widget_off' }> {
  const env = getEnv();
  if (!env.EMBED_TOKEN_SECRET) return { error: 'widget_off' };
  const server = await withIdentity({ type: 'system', job: 'load.prepare' }, async (tx) =>
    (await tx.select({ serverId: servers.serverId, state: servers.state, keyMode: servers.contextKeyMode }).from(servers).where(eq(servers.code, input.serverCode)).limit(1))[0],
  );
  if (!server || server.state !== 'active') return { error: 'server' };
  if (!server.keyMode) return { error: 'widget_off' };
  const companyId = `${LOAD_COMPANY_PREFIX}${input.runId}`;
  const clients: { userId: string; token: string }[] = [];
  let orgId = '';
  for (let i = 1; i <= input.streams; i++) {
    const name = `Нагрузка ${i}`;
    const user = await findOrCreateSmartupUser(input.serverCode, `${companyId}-${i}`, name);
    if (user.isStaff) return { error: 'server' };
    const provisioned = await provisionFromSmartup(user.userId, input.serverCode, { id: `${companyId}-${i}`, name, companyId, companyName: `Нагрузка ${input.runId}` });
    if ('failed' in provisioned) return { error: 'server' };
    orgId = provisioned.orgId;
    clients.push({ userId: user.userId, token: await signEmbedToken({ userId: user.userId, orgId, serverId: server.serverId, platform: 'web' }, { secret: env.EMBED_TOKEN_SECRET, issuer: env.HUB_URL }) });
  }
  // Замер идёт по чату (решение 0304: у новой организации чат выключен), поэтому организации нагрузки чат включается
  // здесь же, с записью org.chat_changed в той же транзакции.
  if (orgId) {
    await withIdentity({ type: 'system', job: 'load.prepare' }, async (tx) => {
      const changed = await tx
        .update(organizations)
        .set({ isChatEnabled: true })
        .where(and(eq(organizations.orgId, orgId), eq(organizations.isChatEnabled, false)))
        .returning({ orgId: organizations.orgId });
      if (changed.length > 0) {
        await writeAudit(tx, { action: 'org.chat_changed', objectType: 'organization', objectId: orgId, orgId, diff: { isEnabled: { from: false, to: true }, reason: 'load_prepare' } });
      }
    });
  }
  return { orgId, clients };
}

/** Организации нагрузки сервера и их членства в passive, запись в журнал аудита. Итог: сколько организаций выключено. */
export async function cleanupLoadClients(serverCode: string): Promise<number> {
  return withIdentity({ type: 'system', job: 'load.cleanup' }, async (tx) => {
    const server = (await tx.select({ serverId: servers.serverId }).from(servers).where(eq(servers.code, serverCode)).limit(1))[0];
    if (!server) return 0;
    const orgs = await tx
      .select({ orgId: organizations.orgId })
      .from(organizations)
      .where(and(eq(organizations.serverId, server.serverId), like(organizations.externalCompanyId, 'load-%'), eq(organizations.state, 'active')));
    for (const org of orgs) {
      await tx.update(memberships).set({ state: 'passive' }).where(and(eq(memberships.orgId, org.orgId), eq(memberships.state, 'active')));
      await tx.update(organizations).set({ state: 'passive' }).where(eq(organizations.orgId, org.orgId));
      await writeAudit(tx, { action: 'org.updated', objectType: 'organization', objectId: org.orgId, orgId: org.orgId, diff: { state: 'passive', reason: 'load_cleanup' } });
    }
    return orgs.length;
  });
}
