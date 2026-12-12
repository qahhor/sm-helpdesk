import 'server-only';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import type { Queue } from '@/modules/hdt/pref';
import type { AccountPurpose } from '../pref';
import { HdhError } from '../error';
import { accountOrigins, accountProfiles, channelAccounts } from '../schema';

// Модуль hdh, слой core: профиль аккаунта канала и виджеты сайтов (план EXT1-3; решения 0331, 0341, 0342).
// Профиль только задаёт параметры общих модулей: очередь нового обращения, ответ AI, назначение для приветствия и
// подписи сотруднику. Своих правил ответов, сроков и прав у канала нет. Нет строки профиля: значения по умолчанию.
// Адреса сайтов виджета и профиль меняет администратор под своим актором (политика базы пускает только его), запись
// в журнал аудита в той же транзакции.

/** helpSiteId: справка чата сайта (EXT1-4d, решение 0347): поиск и ответ справки только в ней; null: общая справка. */
export type AccountProfile = { purpose: AccountPurpose; queue: Queue; aiEnabled: boolean; helpSiteId: string | null };

export const DEFAULT_PROFILE: AccountProfile = { purpose: 'support', queue: 'l1', aiEnabled: true, helpSiteId: null };

const PROFILE = { accountId: accountProfiles.accountId, purpose: accountProfiles.purpose, queue: accountProfiles.queue, aiEnabled: accountProfiles.aiEnabled, helpSiteId: accountProfiles.helpSiteId };

/** Профиль аккаунта. Нет аккаунта или строки профиля: значения по умолчанию. */
export async function profileOf(actor: SystemActor | StaffActor, accountId: string | null): Promise<AccountProfile> {
  if (!accountId) return { ...DEFAULT_PROFILE };
  const rows = await withActor(actor, (tx) => tx.select(PROFILE).from(accountProfiles).where(eq(accountProfiles.accountId, accountId)).limit(1));
  const row = rows[0];
  return row ? { purpose: row.purpose, queue: row.queue, aiEnabled: row.aiEnabled, helpSiteId: row.helpSiteId } : { ...DEFAULT_PROFILE };
}

/** Профили нескольких аккаунтов для экрана "Каналы". Аккаунт без строки получает значения по умолчанию. */
export async function profilesOf(actor: StaffActor, accountIds: string[]): Promise<Map<string, AccountProfile>> {
  const out = new Map(accountIds.map((id) => [id, { ...DEFAULT_PROFILE }]));
  if (accountIds.length === 0) return out;
  const rows = await withActor(actor, (tx) => tx.select(PROFILE).from(accountProfiles).where(inArray(accountProfiles.accountId, accountIds)));
  for (const row of rows) out.set(row.accountId, { purpose: row.purpose, queue: row.queue, aiEnabled: row.aiEnabled, helpSiteId: row.helpSiteId });
  return out;
}

/**
 * Профиль при смене назначения на "Продажи" (EXT1-5, решение 0348): обращения идут в линию продаж, а не на первую
 * линию поддержки, и AI их не ведёт (статьи справки поддержки не отвечают на вопрос о цене). Очередь, выбранная
 * не первой линией, и повторное включение AI потом остаются как выбрал администратор.
 */
export function salesSwitch(before: AccountProfile, next: AccountProfile): AccountProfile {
  if (next.purpose !== 'sales' || before.purpose === 'sales') return next;
  return { ...next, queue: next.queue === 'l1' ? 'sales' : next.queue, aiEnabled: false };
}

/** Сохранить профиль. Аккаунта нет или это заглушка: false. Без изменений: true без записи в журнал. */
export async function saveProfileTx(actor: StaffActor, accountId: string, wanted: AccountProfile): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const [account] = await tx.select({ kind: channelAccounts.kind }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1);
    if (!account || account.kind === 'test') return false;
    const [row] = await tx.select(PROFILE).from(accountProfiles).where(eq(accountProfiles.accountId, accountId)).limit(1).for('update');
    const before: AccountProfile = row ? { purpose: row.purpose, queue: row.queue, aiEnabled: row.aiEnabled, helpSiteId: row.helpSiteId } : { ...DEFAULT_PROFILE };
    const next = salesSwitch(before, wanted);
    if (before.purpose === next.purpose && before.queue === next.queue && before.aiEnabled === next.aiEnabled && before.helpSiteId === next.helpSiteId) return true;
    await tx
      .insert(accountProfiles)
      .values({ accountId, ...next })
      .onConflictDoUpdate({ target: accountProfiles.accountId, set: { purpose: next.purpose, queue: next.queue, aiEnabled: next.aiEnabled, helpSiteId: next.helpSiteId } });
    await writeAudit(tx, { action: 'channel.profile_saved', objectType: 'channel_account', objectId: accountId, diff: { kind: account.kind, before, after: next } });
    return true;
  });
}

/**
 * Начало адреса сайта по правилам виджета: схема, узел и порт, без пути, учётных данных и запроса. Внешний сайт только
 * по https; http только для localhost и 127.0.0.1 на стенде разработчика (allowLoopback). Неверный адрес: null.
 */
export function widgetOrigin(raw: string, allowLoopback: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) return null;
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (loopback && !allowLoopback) return null;
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  // Узел из букв, цифр, точек и дефисов; внешний сайт с доменом (не одно слово и не адрес IPv6).
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || (!loopback && !url.hostname.includes('.'))) return null;
  const origin = url.origin.toLowerCase();
  return origin.length <= 200 ? origin : null;
}

/** Адреса сайтов виджета, по алфавиту. */
export async function originsOf(actor: SystemActor | StaffActor, accountId: string): Promise<string[]> {
  const rows = await withActor(actor, (tx) => tx.select({ origin: accountOrigins.origin }).from(accountOrigins).where(eq(accountOrigins.accountId, accountId)).orderBy(asc(accountOrigins.origin)));
  return rows.map((r) => r.origin);
}

const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  return typeof code === 'string' ? code : undefined;
};

/**
 * Заменить адреса сайтов виджета (чат сайта). Адрес уже у другого виджета: origin_taken, ничего не меняется.
 * Аккаунт не чат сайта: false. Журнал: добавленные и снятые адреса.
 */
export async function saveOriginsTx(actor: StaffActor, accountId: string, origins: string[]): Promise<boolean> {
  const next = [...new Set(origins)].sort();
  try {
    return await withActor(actor, async (tx) => {
      const [account] = await tx.select({ kind: channelAccounts.kind }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1).for('update');
      if (account?.kind !== 'webchat_site') return false;
      if (next.length > 0) {
        const taken = await tx
          .select({ accountId: accountOrigins.accountId })
          .from(accountOrigins)
          .where(inArray(accountOrigins.origin, next))
          .then((rows) => rows.some((r) => r.accountId !== accountId));
        if (taken) throw new HdhError('origin_taken');
      }
      const before = (await tx.select({ origin: accountOrigins.origin }).from(accountOrigins).where(eq(accountOrigins.accountId, accountId))).map((r) => r.origin);
      const added = next.filter((o) => !before.includes(o));
      const removed = before.filter((o) => !next.includes(o)).sort();
      if (added.length === 0 && removed.length === 0) return true;
      if (removed.length > 0) await tx.delete(accountOrigins).where(and(eq(accountOrigins.accountId, accountId), inArray(accountOrigins.origin, removed)));
      if (added.length > 0) await tx.insert(accountOrigins).values(added.map((origin) => ({ accountId, origin })));
      await writeAudit(tx, { action: 'channel.origins_saved', objectType: 'channel_account', objectId: accountId, diff: { added, removed } });
      return true;
    });
  } catch (error) {
    // Два администратора одновременно отдали один адрес разным виджетам: второй получает тот же отказ.
    if (pgCode(error) === '23505') throw new HdhError('origin_taken');
    throw error;
  }
}

export type SiteWidget = { accountId: string; status: string; embedKey: string };

/** Чат сайта по ключу встраивания. Неверный вид ключа или чужой: null. */
export async function siteWidgetByKey(actor: SystemActor, key: string): Promise<SiteWidget | null> {
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId, status: channelAccounts.status, embedKey: channelAccounts.embedKey })
      .from(channelAccounts)
      .where(and(eq(channelAccounts.kind, 'webchat_site'), eq(channelAccounts.embedKey, key)))
      .limit(1),
  );
  const row = rows[0];
  return row?.embedKey ? { accountId: row.accountId, status: row.status, embedKey: row.embedKey } : null;
}

/** Адреса встраивания по ключу действующих чатов сайта: загрузчик для прокси (src/wiring.ts). */
export async function siteWidgetOriginsByKey(actor: SystemActor): Promise<Map<string, string[]>> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ embedKey: channelAccounts.embedKey, origin: accountOrigins.origin })
      .from(channelAccounts)
      .innerJoin(accountOrigins, eq(accountOrigins.accountId, channelAccounts.accountId))
      .where(and(eq(channelAccounts.kind, 'webchat_site'), eq(channelAccounts.status, 'active'), isNotNull(channelAccounts.embedKey)))
      .orderBy(asc(accountOrigins.origin)),
  );
  const out = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.embedKey) continue;
    out.set(row.embedKey, [...(out.get(row.embedKey) ?? []), row.origin]);
  }
  return out;
}
