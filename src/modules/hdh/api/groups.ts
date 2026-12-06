import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { LOCALES } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { organizationName } from '@/modules/hdu/api/recipients';
import { type GroupRow, listGroupsTx, setGroupLangTx, setGroupOrgTx } from '../core/groups';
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

/** Привязка группы к организации (CH-24): бот объявит организацию в группе, запись в журнал аудита. */
export async function bindGroup(ctx: StaffContext, input: unknown): Promise<void> {
  requireCare(ctx);
  const data = parse(z.object({ threadId: z.uuid(), orgId: z.uuid() }).strict(), input);
  // Служебная организация "Неопознанные" группе не подходит (проверка C2).
  const orgName = data.orgId === SERVICE_ORG_ID ? null : await organizationName(data.orgId);
  if (!orgName) throw new HdhError('group_unavailable');
  if (!(await setGroupOrgTx(ctx.actor, SYSTEM, { threadId: data.threadId, orgId: data.orgId, orgName }))) throw new HdhError('group_unavailable');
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
