import 'server-only';
import { helpSiteChoices } from '@/modules/hdk/api/help-sites';
import * as z from 'zod';
import { asc, eq, inArray } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { QUEUES } from '@/modules/hdt/pref';
import { refreshEmbedOrigins } from '@/security/embed-frame';
import { type AccountProfile, originsOf, profilesOf, saveOriginsTx, saveProfileTx, siteWidgetOriginsByKey, widgetOrigin } from '../core/widgets';
import { HdhError } from '../error';
import { ACCOUNT_PURPOSES, WIDGET_ORIGINS_MAX } from '../pref';
import { channelAccounts } from '../schema';

// Модуль hdh, слой api: профиль аккаунта канала и виджеты сайтов на экране "Настройки > Каналы" (план EXT1-3; решения
// 0341, 0342). Только администратор; правка с недавним входом, как у остальных настроек каналов.

export type { AccountProfile };
/** Списки для формы профиля на экране "Каналы": назначения и очереди (те же, что у обращений). */
export { ACCOUNT_PURPOSES };
export const PROFILE_QUEUES = QUEUES;

const SYSTEM: SystemActor = { type: 'system', job: 'channel.widgets' };

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
}

function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

/** Портал на стенде разработчика: сайт виджета может быть http://localhost. */
function allowLoopback(): boolean {
  try {
    return ['localhost', '127.0.0.1'].includes(new URL(getEnv().HUB_URL).hostname);
  } catch {
    return false;
  }
}

/** Адреса встраивания по ключу действующих чатов сайта: загрузчик для прокси (src/wiring.ts). */
export function siteWidgetOrigins(): Promise<Map<string, string[]>> {
  return siteWidgetOriginsByKey(SYSTEM);
}

export type SiteWidgetView = { accountId: string; name: string; status: string; isPrimary: boolean; embedKey: string | null; origins: string[] };

/** Чаты сайта с ключом встраивания и адресами сайтов: раздел "Чат на сайте" экрана "Каналы". */
export async function siteWidgets(ctx: StaffContext): Promise<SiteWidgetView[]> {
  requireAdmin(ctx);
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId, name: channelAccounts.name, status: channelAccounts.status, isPrimary: channelAccounts.isPrimary, embedKey: channelAccounts.embedKey })
      .from(channelAccounts)
      .where(eq(channelAccounts.kind, 'webchat_site'))
      .orderBy(asc(channelAccounts.createdOn)),
  );
  return Promise.all(rows.map(async (row) => ({ ...row, origins: await originsOf(ctx.actor, row.accountId) })));
}

/** Профили аккаунтов для экрана "Каналы". Чужие и несуществующие аккаунты дают значения по умолчанию. */
export async function channelProfiles(ctx: StaffContext, accountIds: string[]): Promise<Map<string, AccountProfile>> {
  requireAdmin(ctx);
  const ids = parse(z.array(z.uuid()).max(200), accountIds);
  const known = ids.length === 0 ? [] : (await withActor(ctx.actor, (tx) => tx.select({ id: channelAccounts.accountId }).from(channelAccounts).where(inArray(channelAccounts.accountId, ids)))).map((r) => r.id);
  return profilesOf(ctx.actor, known);
}

const profileInput = z.strictObject({
  accountId: z.uuid(),
  purpose: z.enum(ACCOUNT_PURPOSES),
  queue: z.enum(QUEUES),
  aiEnabled: z.boolean(),
  // Справка чата сайта (EXT1-4d, решение 0347): не передана или null, общая справка.
  helpSiteId: z.uuid().nullable().optional(),
});

/** Сохранить профиль аккаунта: назначение, очередь новых обращений, ответ AI. Аккаунта нет: not_found. */
export async function saveChannelProfile(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parse(profileInput, input);
  // Справка должна существовать: иначе ограничение базы ответило бы ошибкой без понятного текста.
  if (data.helpSiteId && !(await helpSiteChoices()).some((site) => site.siteId === data.helpSiteId)) throw new HdhError('invalid_input');
  if (!(await saveProfileTx(ctx.actor, data.accountId, { purpose: data.purpose, queue: data.queue, aiEnabled: data.aiEnabled, helpSiteId: data.helpSiteId ?? null }))) throw new HdhError('not_found');
}

const originsInput = z.strictObject({
  accountId: z.uuid(),
  origins: z.array(z.string().max(300)).max(WIDGET_ORIGINS_MAX),
});

/**
 * Заменить адреса сайтов чата сайта. Каждый адрес приводится к началу адреса (схема, узел, порт); неверный адрес:
 * invalid_input; адрес уже у другого виджета: origin_taken. После сохранения прокси этого процесса сразу получает
 * новый список, остальные процессы не позже чем через минуту.
 */
export async function saveWidgetOrigins(ctx: StaffContext, input: unknown): Promise<string[]> {
  requireFreshAdmin(ctx);
  const data = parse(originsInput, input);
  const loopback = allowLoopback();
  const origins: string[] = [];
  for (const raw of data.origins) {
    if (raw.trim() === '') continue;
    const origin = widgetOrigin(raw, loopback);
    if (!origin) throw new HdhError('invalid_input');
    origins.push(origin);
  }
  if (!(await saveOriginsTx(ctx.actor, data.accountId, origins))) throw new HdhError('not_found');
  void refreshEmbedOrigins().catch(() => {});
  return [...new Set(origins)].sort();
}
