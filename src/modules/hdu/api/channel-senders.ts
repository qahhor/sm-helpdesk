import 'server-only';
import * as z from 'zod';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { StaffContext } from '@/modules/hdc/api';
import { staffOfTelegramTx } from '../core/forward';
import { type ChannelSender, channelVerifiedTx, groupAuthorTx, resolveChannelSenderTx } from '../core/channel-senders';
import { contactIdentities } from '../schema';
import { matchPhoneTx, phoneOwnerTx, saveMessengerPhoneTx } from '../core/phones';

// Модуль hdu, слой api: опознание отправителя сообщения из канала (ТЗ 19.6; веха C0). Узкий файл для разбора
// событий каналов в фоновом процессе.

export type { ChannelSender };

export const telegramExternalId = z.string().regex(/^[0-9]{1,20}$/);

/** Сотрудник по привязанному аккаунту Telegram. У бота нет свежего входа и доступа к действиям администратора. */
export async function staffContextOfTelegram(value: string): Promise<StaffContext | null> {
  const parsed = telegramExternalId.safeParse(value);
  if (!parsed.success) return null;
  const staff = await staffOfTelegramTx(parsed.data);
  if (!staff) return null;
  return {
    actor: { type: 'staff', userId: staff.userId, staffRole: staff.role as StaffContext['actor']['staffRole'] },
    user: { id: staff.userId, name: staff.name, email: staff.email },
    isLead: staff.isLead,
    freshAuthAt: null,
  };
}

const input = z.object({
  kind: z.enum(['telegram', 'whatsapp', 'phone', 'webchat', 'call', 'test']),
  externalId: z.string().min(1).max(100),
  displayName: z.string().max(200).optional(),
});

export async function resolveChannelSender(value: { kind: 'telegram' | 'whatsapp' | 'phone' | 'webchat' | 'call' | 'test'; externalId: string; displayName?: string }): Promise<ChannelSender> {
  const parsed = input.parse(value);
  return resolveChannelSenderTx({ kind: parsed.kind, externalId: parsed.externalId, ...(parsed.displayName !== undefined ? { displayName: parsed.displayName } : {}) });
}

const phone = z.string().regex(/^\+[0-9]{5,20}$/);

/** Привязанный пользователь поделился своим номером в мессенджере (веха C1, CH-08). */
export async function saveMessengerPhone(userId: string, value: string): Promise<'saved' | 'same' | 'taken'> {
  return saveMessengerPhoneTx(z.uuid().parse(userId), phone.parse(value));
}

/** Неопознанный отправитель поделился своим номером: совпадение с клиентом даёт phone_match (CH-15, C-T4). */
export async function matchChannelPhone(value: { kind: 'telegram' | 'whatsapp' | 'webchat' | 'test'; externalId: string; displayName?: string; phone: string }): Promise<{ state: 'matched'; userId: string } | { state: 'unknown' }> {
  return matchPhoneTx({ kind: input.shape.kind.parse(value.kind), externalId: input.shape.externalId.parse(value.externalId), displayName: (value.displayName ?? '').slice(0, 100), phone: phone.parse(value.phone) });
}

/**
 * Владелец аккаунта канала и вид привязки (веха C1: ответ AI уходит только в диалог автора). Читает в транзакции
 * вызывающего от имени сотрудника или системы (политика hdu_contact_identities_internal_select): вызов идёт внутри
 * транзакции уведомления, вложенная транзакция не открывается.
 */
export async function channelOwnerInTx(tx: Tx, kind: 'telegram' | 'whatsapp' | 'phone' | 'webchat' | 'test', externalId: string): Promise<{ userId: string; verified: 'linked' | 'phone_match' | 'none' } | null> {
  const rows = await tx
    .select({ userId: contactIdentities.userId, verified: contactIdentities.verified })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.kind, input.shape.kind.parse(kind)), eq(contactIdentities.externalId, input.shape.externalId.parse(externalId))))
    .limit(1);
  return rows[0] ?? null;
}

/** Привязка аккаунта канала без создания гостя (веха C1: меню после привязки кодом). */
export async function channelVerified(kind: 'telegram' | 'whatsapp' | 'phone' | 'webchat' | 'test', externalId: string): Promise<'linked' | 'phone_match' | 'none' | null> {
  return channelVerifiedTx(input.shape.kind.parse(kind), input.shape.externalId.parse(externalId));
}

/** Автор обращения из группы проекта (веха C2): пользователь или гость организации группы. Сотрудник: staff. */
export async function groupAuthor(value: { orgId: string; externalId: string; displayName?: string }): Promise<{ userId: string; unconfirmed?: true } | 'staff' | 'unconfirmed'> {
  const parsed = z.object({ orgId: z.uuid(), externalId: z.string().regex(/^[0-9]{1,20}$/), displayName: z.string().max(200).optional() }).parse(value);
  return groupAuthorTx({ orgId: parsed.orgId, externalId: parsed.externalId, ...(parsed.displayName !== undefined ? { displayName: parsed.displayName } : {}) });
}

/** Владелец номера для подсказки сотруднику в "Неопознанных" (веха C4, C-T4): только подсказка, прав не даёт. */
export async function phoneOwner(value: string): Promise<{ userId: string; name: string; orgId: string } | null> {
  const parsed = phone.safeParse(value);
  return parsed.success ? phoneOwnerTx(parsed.data) : null;
}

/**
 * У кого из пользователей есть привязка WhatsApp, полная или по номеру (веха C5, CH-35). В транзакции вызывающего от
 * имени сотрудника или системы (политика hdu_contact_identities_internal_select): без вложенной транзакции.
 */
export async function whatsappLinkedManyInTx(tx: Tx, userIds: string[]): Promise<Set<string>> {
  const ids = userIds.filter((id) => z.uuid().safeParse(id).success).slice(0, 500);
  if (ids.length === 0) return new Set();
  const rows = await tx
    .select({ userId: contactIdentities.userId })
    .from(contactIdentities)
    .where(and(inArray(contactIdentities.userId, ids), eq(contactIdentities.kind, 'whatsapp'), inArray(contactIdentities.verified, ['linked', 'phone_match']), eq(contactIdentities.isBlocked, false)));
  return new Set(rows.map((row) => row.userId));
}

/**
 * Номер WhatsApp действующей привязки пользователя, полной или по номеру (проверка 07.12.2026): по нему выбирается
 * диалог для шаблона "есть ответ". У диалога прежнего номера после перепривязки остаётся user_id, привязка одна.
 */
export async function whatsappAccountInTx(tx: Tx, userId: string): Promise<string | null> {
  const rows = await tx
    .select({ externalId: contactIdentities.externalId })
    .from(contactIdentities)
    .where(and(eq(contactIdentities.userId, z.uuid().parse(userId)), eq(contactIdentities.kind, 'whatsapp'), inArray(contactIdentities.verified, ['linked', 'phone_match']), eq(contactIdentities.isBlocked, false)))
    .limit(1);
  return rows[0]?.externalId ?? null;
}
