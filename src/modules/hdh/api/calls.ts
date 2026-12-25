import 'server-only';
import * as z from 'zod';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { callTarget, openTicketsOfUser, ticketForOutgoingCall, ticketNumbers } from '@/modules/hdt/api/calls';
import { getOrganization, listStaff, memberForStaff } from '@/modules/hdu/api';
import { memberPhoneForCall } from '@/modules/hdu/api/phones';
import { and, eq, sql } from 'drizzle-orm';
import type { TicketStatus } from '@/modules/hdt/pref';
import { accountsOfKind, createPbxAccountTx, pbxAccount, savePbxConfigTx } from '../core/accounts';
import { pbxApiFor } from '../core/pbx-client';
import { saveAccountSecretsTx, secretsOrRollback, storedSecretNames } from '../core/secrets';
import { bindCallTx, callById, type CallFilter, currentCallOf, extensionOf, extensionTargetOf, failOriginated, lastCallNumberOf, listCallsOf, maskedNumber, startOriginated } from '../core/calls';
import { receivePbxWebhook as receive } from '../core/pbx-webhook';
import { LINE_ROLES, parse, requireFreshAdmin, requireLine } from './guards';
import { HdhError } from '../error';
import { CALL_SUMMARY_MAX, CALLS_LIST_DAYS, PBX_PROVIDERS, type CallDirection, type CallOutcome, type CallStatus } from '../pref';
import { calls, staffExtensions } from '../schema';
import { requireAdmin } from './guards';

// Модуль hdh, слой api: телефония для сотрудника (веха C6; ТЗ 19.11, 19.14, CH-46, CH-47, CH-48, CH-51; план C6,
// решения 4-9; решение 0271). Карточка звонка на внутреннем номере сотрудника, разбор после разговора, раздел
// "Звонки", звонок из обращения. Подключение АТС и внутренние номера - администратор со свежим входом. Номер клиента
// в карточке показывается не целиком; подсказка по номеру помечена "личность не подтверждена" (C-T4).

export { isHdhError } from '../error';
export type { CallFilter };

const SYSTEM: SystemActor = { type: 'system', job: 'channel.calls' };
/** Роли линии: кому виден блок звонков в карточках (план C7, решение 10). */
export { LINE_ROLES };

export { maskedNumber };

/** Вебхук АТС (ТЗ 19.16). */
export function receivePbxWebhook(request: Request, key: string): Promise<Response> {
  return receive(request, key);
}

export type CallCard = {
  callId: string;
  status: CallStatus;
  direction: CallDirection;
  number: string | null;
  startedOn: Date;
  answeredOn: Date | null;
  durationS: number | null;
  /** Подсказка по номеру: пользователь и организация, личность не подтверждена (C-T4). */
  hint: { userId: string; name: string; orgId: string; orgName: string } | null;
  tickets: { number: number; title: string; status: TicketStatus }[];
  /** Обращение, к которому звонок уже относится (пропущенный, из обращения). */
  ticketNumber: number | null;
  /** Разбор: ticket (привязан), not_client или нет; ждёт ли привязанный звонок итога. */
  outcome: CallOutcome | null;
  needsSummary: boolean;
};

/** Карточка звонка сотрудника (CH-46): звонок на его внутреннем номере или завершённый и не разобранный. */
export async function myCallCard(ctx: StaffContext): Promise<CallCard | null> {
  const actor = requireLine(ctx);
  const call = await currentCallOf(actor);
  if (!call) return null;
  let hint: CallCard['hint'] = null;
  let tickets: CallCard['tickets'] = [];
  if (call.userId && call.orgId) {
    const [member, org] = await Promise.all([memberForStaff(ctx, call.orgId, call.userId), getOrganization(ctx, call.orgId)]);
    if (member && org) {
      hint = { userId: call.userId, name: member.name, orgId: call.orgId, orgName: org.name };
      tickets = await openTicketsOfUser(actor, call.userId);
    }
  }
  const numbers = call.ticketId ? await ticketNumbers(actor, [call.ticketId]) : new Map<string, number>();
  return {
    callId: call.callId,
    status: call.status,
    direction: call.direction,
    number: maskedNumber(call.clientNumber),
    startedOn: call.startedOn,
    answeredOn: call.answeredOn,
    durationS: call.durationS,
    hint,
    tickets,
    ticketNumber: call.ticketId ? (numbers.get(call.ticketId) ?? null) : null,
    outcome: call.outcome,
    needsSummary: call.outcome === 'ticket' && call.summary === null,
  };
}

const bindInput = z
  .object({
    callId: z.uuid(),
    ticketNumber: z.coerce.number().int().min(1).max(2_147_483_647).nullable().default(null),
    notClient: z.boolean().default(false),
    summary: z
      .string()
      .max(CALL_SUMMARY_MAX)
      .transform((v) => v.trim() || null)
      .nullable()
      .default(null),
  })
  .strict();

/** Разбор звонка после разговора (CH-47): к обращению с итогом или "не клиент". Один раз. */
export async function bindCall(ctx: StaffContext, input: unknown): Promise<{ number: number | null }> {
  const actor = requireLine(ctx);
  const data = parse(bindInput, input);
  return bindCallTx(actor, data);
}

/** Звонок по идентификатору (переход "Новое обращение" из карточки). */
export async function callForNewTicket(ctx: StaffContext, callId: unknown): Promise<{ callId: string; orgId: string | null; userId: string | null } | null> {
  const actor = requireLine(ctx);
  const id = z.uuid().safeParse(callId);
  if (!id.success) return null;
  const call = await callById(actor, id.data);
  return call && call.outcome === null && call.ticketId === null ? { callId: call.callId, orgId: call.orgId, userId: call.userId } : null;
}

export type CallRowView = {
  callId: string;
  direction: CallDirection;
  number: string | null;
  status: CallStatus;
  outcome: CallOutcome | null;
  startedOn: Date;
  durationS: number | null;
  extension: string | null;
  ticketNumber: number | null;
  mine: boolean;
  linked: boolean;
  needsSummary: boolean;
  callback: 'pending' | 'responded' | null;
  dueOn: Date | null;
};

/** Проверить видимое обращение до записи события звонка. */
export function previewCallTarget(ctx: StaffContext, number: unknown) {
  return callTarget(requireLine(ctx), parse(z.number().int().min(1).max(2_147_483_647), number));
}

/** Звонков на странице раздела "Звонки": по нему страница считает строку "Показано" (план U2, шаг U2-12а). */
export const CALLS_PAGE_SIZE = 50;

/** Раздел "Звонки" (план C6, решение 9): за 30 дней, отборы "пропущенные", "не разобраны", "мои". */
export async function listCalls(ctx: StaffContext, input: unknown): Promise<{ rows: CallRowView[]; hasMore: boolean; counts: Record<CallFilter, number> }> {
  const actor = requireLine(ctx);
  const data = parse(z.object({
    filter: z.enum(['all', 'missed', 'unbound', 'mine', 'callback']).default('all'),
    page: z.coerce.number().int().min(1).max(100).default(1),
    direction: z.enum(['in', 'out', 'all']).default('all'),
    days: z.union([z.literal(1), z.literal(7), z.literal(CALLS_LIST_DAYS)]).default(CALLS_LIST_DAYS),
    q: z.string().trim().max(14).regex(/^(?:(?:SUP-|#)?[0-9]{1,10})?$/i).default(''),
  }).strict(), input);
  const size = CALLS_PAGE_SIZE;
  const { rows, counts } = await listCallsOf(actor, { ...data, size });
  const page = rows.slice(0, size);
  return {
    counts,
    hasMore: rows.length > size && data.page < 100,
    rows: page.map((r) => ({
      callId: r.callId,
      direction: r.direction,
      // Номер частично, как в карточке (план C6, решение 9). Перезвонить: номер целиком в обращении звонка.
      number: maskedNumber(r.clientNumber),
      status: r.status,
      outcome: r.outcome,
      startedOn: r.startedOn,
      durationS: r.durationS,
      extension: r.extension,
      ticketNumber: r.ticketNumber,
      linked: r.linked,
      needsSummary: Boolean(r.needsSummary && r.ticketNumber),
      callback: r.direction === 'in' && r.status === 'missed' ? r.waiting ? 'pending' : r.responded ? 'responded' : null : null,
      dueOn: r.direction === 'in' && r.status === 'missed' && r.waiting ? r.dueOn : null,
      mine: r.staffUserId === actor.userId,
    })),
  };
}

// --- Настройки: АТС и внутренние номера (администратор) ---

const ipList = z
  .string()
  .max(2000)
  .transform((v) =>
    v
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.union([z.ipv4(), z.ipv6()])).max(20));

const apiKeyInput = z.string().trim().min(8).max(500);

const pbxInput = z
  .object({
    name: z.string().trim().min(1).max(100),
    provider: z.enum(PBX_PROVIDERS).default('onlinepbx'),
    // Ключ API этой АТС. Не задан: ключ из окружения (ONLINEPBX_API_KEY), как у АТС до EXT1-2 (решение 0340).
    apiKey: apiKeyInput.optional(),
    // Домен АТС OnlinePBX вида company.onpbx.ru.
    domain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/),
    allowedIps: ipList,
    originate: z.boolean().default(false),
  })
  .strict();

/**
 * Подключение АТС (C6; решение 0340: АТС может быть несколько). Адрес вебхука с ключом показывается один раз. Ключ
 * API из формы сохраняется зашифрованным и на экран не возвращается.
 */
export async function connectPbx(ctx: StaffContext, input: unknown): Promise<{ accountId: string; webhookPath: string }> {
  const actor = requireFreshAdmin(ctx);
  const { apiKey, ...data } = parse(pbxInput, input);
  const created = await createPbxAccountTx(actor, { ...data, envSecrets: apiKey === undefined });
  if (!created) throw new HdhError('invalid_input');
  if (apiKey !== undefined) await secretsOrRollback(actor, created.accountId, { api_key: apiKey });
  return { accountId: created.accountId, webhookPath: `/api/webhooks/telephony/${created.webhookKey}` };
}

/** Настройки АТС: адреса событий, звонок из обращения, новый ключ API. Без accountId: основная АТС. */
export async function savePbxSettings(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid().optional(), allowedIps: ipList, originate: z.boolean().default(false), apiKey: apiKeyInput.optional() }).strict(), input);
  const account = await pbxAccount(actor, data.accountId);
  if (!account || !(await savePbxConfigTx(actor, account.accountId, data))) throw new HdhError('pbx_off');
  if (data.apiKey !== undefined) await saveAccountSecretsTx(actor, account.accountId, { api_key: data.apiKey });
}

export type PbxAccountView = {
  accountId: string;
  name: string;
  provider: string;
  domain: string;
  allowedIps: string[];
  originate: boolean;
  status: string;
  isPrimary: boolean;
  /** Ключ API задан: в секретах аккаунта или, у АТС до EXT1-2, в окружении. Сам ключ не возвращается. */
  apiKey: boolean;
  /** Реализация умеет звонок из портала (сверено на тестовом номере). */
  canOriginate: boolean;
};

export type PbxOverview = {
  connected: boolean;
  /** Основная АТС (прежний вид экрана): ключ API задан. */
  apiKey: boolean;
  canOriginate: boolean;
  /** Основная АТС. */
  account: PbxAccountView | null;
  /** Все АТС, основная первой (решение 0340). */
  accounts: PbxAccountView[];
  extensions: { userId: string; accountId: string; extension: string }[];
};

export async function pbxOverview(ctx: StaffContext): Promise<PbxOverview> {
  requireAdmin(ctx);
  const actor = ctx.actor;
  const rows = await accountsOfKind(actor, 'pbx');
  const stored = await storedSecretNames(rows.map((r) => r.accountId));
  const accounts: PbxAccountView[] = [];
  for (const account of rows) {
    const api = await pbxApiFor(account);
    accounts.push({
      accountId: account.accountId,
      name: account.name,
      provider: typeof account.config.provider === 'string' ? account.config.provider : 'onlinepbx',
      domain: typeof account.config.domain === 'string' ? account.config.domain : '',
      allowedIps: Array.isArray(account.config.allowedIps) ? account.config.allowedIps.filter((v): v is string => typeof v === 'string') : [],
      originate: account.config.originate === true,
      status: account.status,
      isPrimary: account.isPrimary === true,
      apiKey: api.enabled || (stored.get(account.accountId) ?? []).includes('api_key'),
      canOriginate: api.canOriginate,
    });
  }
  const extensions = await withActor(actor, (tx) =>
    tx.select({ userId: staffExtensions.userId, accountId: staffExtensions.accountId, extension: staffExtensions.extension }).from(staffExtensions),
  );
  const primary = accounts[0] ?? null;
  return { connected: primary !== null, apiKey: primary?.apiKey ?? false, canOriginate: primary?.canOriginate ?? false, account: primary, accounts, extensions };
}

/**
 * Внутренний номер сотрудника (план C6, решение 4): задать, сменить или снять (пустая строка). Задать можно только
 * действующему сотруднику линии; снять у любого, в том числе отключённого. Номер, который остался у отключённого
 * сотрудника, при назначении другому переходит к нему: старая строка удаляется с записью в журнале.
 */
export async function setStaffExtension(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = requireFreshAdmin(ctx);
  const data = parse(
    z.object({ userId: z.uuid(), accountId: z.uuid().optional(), extension: z.union([z.literal(''), z.string().trim().regex(/^[0-9]{1,6}$/)]) }).strict(),
    input,
  );
  // Номер принадлежит АТС (решение 0340): без accountId основная АТС, как на экране до EXT1-2.
  const account = await pbxAccount(actor, data.accountId);
  if (!account) throw new HdhError('pbx_off');
  const accountId = account.accountId;
  const people = await listStaff(ctx);
  const person = people.find((p) => p.userId === data.userId);
  if (data.extension !== '' && (!person || person.state !== 'active' || !LINE_ROLES.includes(person.role as StaffActor['staffRole']))) throw new HdhError('invalid_input');
  const ofThisPbx = and(eq(staffExtensions.userId, data.userId), eq(staffExtensions.accountId, accountId));
  await withActor(actor, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('hdh.staff_extensions', 0))`);
    if (data.extension === '') {
      const removed = await tx.delete(staffExtensions).where(ofThisPbx).returning({ userId: staffExtensions.userId });
      if (removed.length > 0) await writeAudit(tx, { action: 'channel.extension_set', objectType: 'user', objectId: data.userId, diff: { extension: null, accountId } });
      return;
    }
    const [taken] = await tx
      .select({ userId: staffExtensions.userId })
      .from(staffExtensions)
      .where(and(eq(staffExtensions.accountId, accountId), eq(staffExtensions.extension, data.extension)))
      .limit(1);
    if (taken && taken.userId !== data.userId) {
      if (people.some((p) => p.userId === taken.userId && p.state === 'active')) throw new HdhError('extension_taken');
      await tx.delete(staffExtensions).where(and(eq(staffExtensions.userId, taken.userId), eq(staffExtensions.accountId, accountId)));
      await writeAudit(tx, { action: 'channel.extension_set', objectType: 'user', objectId: taken.userId, diff: { extension: null, accountId } });
    }
    await tx
      .insert(staffExtensions)
      .values({ userId: data.userId, accountId, extension: data.extension })
      .onConflictDoUpdate({ target: [staffExtensions.userId, staffExtensions.accountId], set: { extension: data.extension } });
    await writeAudit(tx, { action: 'channel.extension_set', objectType: 'user', objectId: data.userId, diff: { extension: data.extension, accountId } });
  });
}

// --- Звонок из обращения (CH-51) ---

/**
 * АТС для звонка из обращения (решение 0340): включённая, со звонком из портала и внутренним номером сотрудника;
 * основная первой. Клиент API этой АТС умеет звонок из портала.
 */
async function originateTarget(actor: StaffActor) {
  const target = await extensionTargetOf(actor, actor.userId, { originate: true });
  if (!target) return null;
  const account = await pbxAccount(actor, target.accountId);
  if (!account) return null;
  const api = await pbxApiFor(account);
  return { account, api, extension: target.extension };
}

/** Кнопка "Позвонить" у обращения: АТС подключена и включена, звонок из портала разрешён, у сотрудника внутренний номер. */
export async function canCallFromTicket(ctx: StaffContext): Promise<boolean> {
  if (ctx?.actor?.type !== 'staff' || !LINE_ROLES.includes(ctx.actor.staffRole)) return false;
  const target = await originateTarget(ctx.actor);
  return target !== null && target.api.enabled && target.api.canOriginate;
}

/**
 * Звонок клиенту из обращения одним нажатием (CH-51, SC7 шаг 3): АТС звонит на внутренний номер сотрудника, затем
 * клиенту; звонок сразу привязан к обращению. Номер клиента: последний звонок этого обращения, иначе номер автора.
 */
export async function callFromTicket(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = requireLine(ctx);
  const number = parse(z.coerce.number().int().min(1).max(2_147_483_647), input);
  const target = await originateTarget(actor);
  if (!target) {
    // Причина для сотрудника: АТС нет или выключена, звонок из портала не разрешён, нет внутреннего номера.
    const primary = await pbxAccount(actor);
    if (!primary || primary.status !== 'active') throw new HdhError('pbx_off');
    if (primary.config.originate !== true) throw new HdhError('call_unavailable');
    throw new HdhError('no_extension');
  }
  const { account, api, extension } = target;
  if (!api.enabled) throw new HdhError('pbx_off');
  if (!api.canOriginate) throw new HdhError('call_unavailable');
  const ticket = await ticketForOutgoingCall(actor, number);
  if (!ticket) throw new HdhError('not_found');
  const clientNumber = (await lastCallNumberOf(actor, ticket.ticketId)) ?? (await memberPhoneForCall(ctx, ticket.authorId));
  if (!clientNumber) throw new HdhError('no_number');
  const callId = await startOriginated({ ...SYSTEM, wide: 'cross' }, { accountId: account.accountId, staffUserId: actor.userId, extension, number: clientNumber, ticketId: ticket.ticketId });
  if (!callId) throw new HdhError('call_in_progress');
  await withActor(actor, (tx) => writeAudit(tx, { action: 'call.originated', objectType: 'call', objectId: callId, diff: { ticketId: ticket.ticketId } }));
  let result: Awaited<ReturnType<typeof api.originate>>;
  try {
    result = await api.originate(typeof account.config.domain === 'string' ? account.config.domain : '', { extension, number: clientNumber });
  } catch {
    result = { ok: false, reason: 'failed' };
  }
  if (!result.ok) {
    await failOriginated({ ...SYSTEM, wide: 'cross' }, callId);
    throw new HdhError(result.reason === 'unsupported' ? 'call_unavailable' : 'call_failed');
  }
}

/** Есть ли у сотрудника внутренний номер (страница профиля, подсказка). */
export async function myExtension(ctx: StaffContext): Promise<string | null> {
  const actor = requireLine(ctx);
  return extensionOf(actor, actor.userId);
}

/**
 * Номер клиента для перезвона у обращения (CH-48, SC7): последний звонок этого обращения, целиком, только сотруднику
 * линии. Пока звонок из обращения не подключён у АТС, сотрудник набирает его сам.
 */
export async function callbackNumberOf(ctx: StaffContext, ticketNumber: number): Promise<string | null> {
  if (ctx?.actor?.type !== 'staff' || !LINE_ROLES.includes(ctx.actor.staffRole)) return null;
  const ticket = await ticketForOutgoingCall(ctx.actor, ticketNumber);
  return ticket ? lastCallNumberOf(ctx.actor, ticket.ticketId) : null;
}

/** Сохраняем номер и внутреннюю линию только внутри сервера. Повторная проверка перед обращением к АТС. */
export function taskCallAdapter(ctx: StaffContext) {
  return {
    async lookup(requestId: string, orgId: string) {
      if (
        !z.uuid().safeParse(requestId).success ||
        !z.uuid().safeParse(orgId).success ||
        !LINE_ROLES.includes(ctx.actor.staffRole)
      )
        return null;
      const target = await originateTarget(ctx.actor);
      if (!target?.api.enabled || !target.api.callForOrder) return null;
      const { account, extension, api } = target;
      const external = await api.callForOrder!(
        typeof account.config.domain === 'string' ? account.config.domain : '',
        requestId,
        extension,
      );
      if (!external) return null;
      const matches = await withActor(ctx.actor, (tx) =>
        tx
          .select({ id: calls.callId })
          .from(calls)
          .where(
            and(
              eq(calls.accountId, account.accountId),
              eq(calls.externalCallId, external),
              eq(calls.orgId, orgId),
              eq(calls.staffUserId, ctx.actor.userId),
              eq(calls.direction, 'out'),
            ),
          )
          .limit(2),
      );
      return matches.length === 1 ? matches[0]!.id : null;
    },
    async prepare(order: { userId: string; personId?: string; orgId: string; commandId: string }) {
      const { personId, orgId, userId } = order;
      if (userId !== ctx.actor.userId || !personId || !LINE_ROLES.includes(ctx.actor.staffRole)) return null;
      const person = await memberForStaff(ctx, orgId, personId);
      if (person?.state !== 'active') return null;
      const target = await originateTarget(ctx.actor);
      if (!target?.api.canOriginate || !target.api.enabled) return null;
      const number = await memberPhoneForCall(ctx, personId);
      if (!number) return null;
      return async () => {
        const member = await memberForStaff(ctx, orgId, personId);
        if (member?.state !== 'active' || (await memberPhoneForCall(ctx, personId)) !== number) return { ok: false };
        const { api, account, extension } = target;
        return api.originate(typeof account.config.domain === 'string' ? account.config.domain : '', {
          extension,
          number,
          requestId: order.commandId,
        });
      };
    },
  };
}
