import 'server-only';
import { z } from 'zod';
import { RATE_RULES } from '@/modules/hdc/pref';
import { consumeRateLimit, rateKey, type StaffContext } from '@/modules/hdc/api';
import { botText, getTelegramBot, TelegramError } from '@/modules/hdn/api';
import { clientsOfTelegramTx, createStaffLinkCodeTx, type ForwardOption, searchClientMembersTx, staffOfTelegramTx, staffTelegramTx, unlinkStaffTelegramTx } from '../core/forward';
import { readSession, type RequestInfo } from './request';
import { requireHumanStaff } from './scope';
import { resolveStaff } from './session';

// Модуль hdu, слой api: пересылка сообщения клиента сотрудником (веха C1, CH-29; план C1, решение 12).

export type { ForwardOption };

/** Ссылка на бота с одноразовым кодом для сотрудника: кнопка "Привязать Telegram" в учётной записи сотрудника. */
export async function startStaffTelegramLink(ctx: StaffContext): Promise<{ url: string } | { error: 'disabled' | 'rate_limited' | 'unavailable' }> {
  requireHumanStaff(ctx);
  const bot = getTelegramBot();
  if (!bot.enabled) return { error: 'disabled' };
  let username: string;
  try {
    ({ username } = await bot.getMe());
  } catch (error) {
    if (error instanceof TelegramError) return { error: 'unavailable' };
    throw error;
  }
  const limit = await consumeRateLimit(rateKey('telegram-link:user', ctx.actor.userId), RATE_RULES.telegramLinkPerUser);
  if (!limit.allowed) return { error: 'rate_limited' };
  return { url: `https://t.me/${username}?start=${await createStaffLinkCodeTx(ctx.actor.userId)}` };
}

const externalId = z.string().regex(/^[0-9]{1,20}$/);

/**
 * Контекст сотрудника по привязанному аккаунту Telegram: бот действует от его имени, как рабочее место, с его ролью.
 * Свежего входа нет: действия администратора из бота недоступны. Не сотрудник: null.
 */
export async function staffContextOfTelegram(value: string): Promise<StaffContext | null> {
  const parsed = externalId.safeParse(value);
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

/** Клиент по аккаунту Telegram автора пересланного сообщения. */
export async function forwardOptionsOfTelegram(ctx: StaffContext, value: string): Promise<ForwardOption[]> {
  requireHumanStaff(ctx);
  const parsed = externalId.safeParse(value);
  return parsed.success ? clientsOfTelegramTx(parsed.data) : [];
}

/** Поиск клиента для пересланного сообщения: от 2 до 100 знаков. */
export async function searchForwardOptions(ctx: StaffContext, query: string): Promise<ForwardOption[]> {
  requireHumanStaff(ctx);
  const q = query.replace(/\s+/gu, ' ').trim();
  if (q.length < 2 || q.length > 100) return [];
  return searchClientMembersTx(q);
}

/** То же по кукам запроса: маршрут кнопки "Привязать Telegram" в учётной записи сотрудника. */
export async function startStaffTelegramLinkOfRequest(
  request: Pick<RequestInfo, 'headers'>,
): Promise<{ url: string } | { error: 'disabled' | 'rate_limited' | 'unavailable' | 'no_session' }> {
  const staff = await resolveStaff(await readSession(request), new Date());
  if ('denied' in staff) return { error: 'no_session' };
  return startStaffTelegramLink(staff);
}

/** Привязан ли Telegram сотрудника для пересылки (учётная запись сотрудника). */
export async function staffTelegramLink(ctx: StaffContext): Promise<{ displayName: string; linkedOn: Date } | null> {
  requireHumanStaff(ctx);
  const found = await staffTelegramTx(ctx.actor.userId);
  return found ? { displayName: found.displayName ?? 'Telegram', linkedOn: found.linkedOn } : null;
}

/** "Отвязать" в карточке "Telegram для пересылки": бот подтверждает отвязку в диалоге. */
export async function unlinkStaffTelegram(ctx: StaffContext, locale: 'ru' | 'uz' | 'en'): Promise<void> {
  requireHumanStaff(ctx);
  const externalId = await unlinkStaffTelegramTx(ctx.actor.userId);
  const bot = getTelegramBot();
  if (!externalId || !bot.enabled) return;
  await bot.sendMessage(externalId, botText(locale, 'unlinked')).catch(() => {
    // Сообщение в бот не дошло: отвязка уже сделана, страница об этом сказала.
  });
}
