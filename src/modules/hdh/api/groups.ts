import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { organizationName } from '@/modules/hdu/api/recipients';
import { logEvent } from '@/lib/log';
import { TelegramError } from '@/modules/hdn/api';
import { telegramBotFor } from '../core/telegram-bots';
import { telegramAccount, telegramCheckMarkOf } from '../core/accounts';
import { type GroupRow, groupForBindTx, listGroupsTx, refuseGroupBindTx, setGroupBotAdminTx, setGroupLangTx, setGroupOrgTx } from '../core/groups';
import { HdhError } from '../error';

// Модуль hdh, слой api: группы проектов на экране "Настройки > Каналы" (веха C2; CH-24, C-T5, C-I9; ТЗ 19.14).
// Список видят care и admin; привязывают, отвязывают и меняют язык бота только они (C-I9: первая линия не может).
// Организация группы выбирается сотрудником и сверяется с её существованием; политика базы проверяет роль ещё раз.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.groups' };

export type GroupView = GroupRow & { orgName: string | null };

function requireCare(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || (ctx.actor.staffRole !== 'care' && ctx.actor.staffRole !== 'admin')) throw new HdhError('forbidden');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

export async function channelGroups(ctx: StaffContext): Promise<GroupView[]> {
  requireCare(ctx);
  const rows = await listGroupsTx(ctx.actor, new Date());
  const names = new Map<string, string | null>();
  for (const orgId of new Set(rows.map((r) => r.orgId).filter((id): id is string => id !== null))) names.set(orgId, await organizationName(orgId));
  return rows.map((r) => ({ ...r, orgName: r.orgId ? (names.get(r.orgId) ?? null) : null }));
}

/**
 * Права администратора у бота в группе (веха CA, CH-55). Если Telegram можно спросить (getChatMember), решает только
 * его ответ: сохранённая пометка botAdmin могла устареть (права сняли без события участия), устаревшая пометка
 * снимается (проверка 08.12.2026). Telegram не ответил: привязка не идёт вслепую (telegram_unavailable). Бот без токена
 * или без метода (заглушка канала): пометка по последнему событию участия как запасной вариант.
 */
async function botIsAdmin(group: { threadId: string; externalId: string; accountId: string; accountKind: string; secretRef: string | null; botAdmin: boolean }): Promise<boolean> {
  // Бот этой группы (решение 0340: ботов может быть несколько).
  const bot = group.accountKind === 'telegram_bot' ? await telegramBotFor({ accountId: group.accountId, kind: 'telegram_bot', secretRef: group.secretRef }) : null;
  if (!bot || !bot.enabled || !bot.getChatMember) return group.botAdmin;
  try {
    const me = await bot.getMe();
    if (me.id === undefined) return group.botAdmin;
    const { status } = await bot.getChatMember(group.externalId, me.id);
    const admin = status === 'administrator' || status === 'creator';
    if (!admin && group.botAdmin) await setGroupBotAdminTx(SYSTEM, [{ threadId: group.threadId, botAdmin: false }]);
    return admin;
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error;
    logEvent('warn', 'channel.group_member_check_failed', { status: error.status });
    throw new HdhError('telegram_unavailable');
  }
}

/**
 * Привязка группы к организации (CH-24): бот объявит организацию в группе, запись в журнал аудита. Группа, где у бота
 * права администратора, не привязывается (веха CA, CH-55): отказ с записью аудита.
 */
export async function bindGroup(ctx: StaffContext, input: unknown): Promise<void> {
  requireCare(ctx);
  const data = parse(z.object({ threadId: z.uuid(), orgId: z.uuid() }).strict(), input);
  // Служебная организация "Неопознанные" группе не подходит (проверка C2).
  const orgName = data.orgId === SERVICE_ORG_ID ? null : await organizationName(data.orgId);
  if (!orgName) throw new HdhError('group_unavailable');
  const group = await groupForBindTx(ctx.actor, data.threadId);
  if (!group || group.status !== 'active') throw new HdhError('group_unavailable');
  if (await botIsAdmin({ ...group, threadId: data.threadId })) {
    await refuseGroupBindTx(ctx.actor, { threadId: data.threadId, orgId: data.orgId });
    throw new HdhError('group_bot_admin');
  }
  if (!(await setGroupOrgTx(ctx.actor, SYSTEM, { threadId: data.threadId, orgId: data.orgId, orgName }))) throw new HdhError('group_unavailable');
}

/**
 * Пометка ежедневной проверки бота на экране каналов (веха CA, CH-55; решение 0310, ответ 3): режим приватности
 * выключен, в скольких действующих группах у бота права администратора, когда проверено. Видят care и admin.
 */
export async function telegramPrivacyState(ctx: StaffContext): Promise<{ privacyOff: boolean; adminGroups: number; checkedOn: Date | null }> {
  requireCare(ctx);
  // Аккаунт бота читается под актором сотрудника (политика hdh_accounts_staff_select), а не системой.
  const account = await telegramAccount(ctx.actor);
  if (!account) return { privacyOff: false, adminGroups: 0, checkedOn: null };
  const mark = telegramCheckMarkOf(account.config);
  const groups = await listGroupsTx(ctx.actor, new Date());
  return { ...mark, adminGroups: groups.filter((g) => g.status === 'active' && g.botAdmin).length };
}

export async function unbindGroup(ctx: StaffContext, input: unknown): Promise<void> {
  requireCare(ctx);
  const data = parse(z.object({ threadId: z.uuid() }).strict(), input);
  if (!(await setGroupOrgTx(ctx.actor, SYSTEM, { threadId: data.threadId, orgId: null, orgName: null }))) throw new HdhError('group_unavailable');
}

export async function setGroupLang(ctx: StaffContext, input: unknown): Promise<void> {
  requireCare(ctx);
  const data = parse(z.object({ threadId: z.uuid(), lang: z.enum(LOCALES) }).strict(), input);
  if (!(await setGroupLangTx(ctx.actor, data))) throw new HdhError('group_unavailable');
}
