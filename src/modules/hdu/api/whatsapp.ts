import 'server-only';
import { getEnv } from '@/env';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { queueMail, whatsappLinkedMail } from '@/modules/hdn/api';
import { consumeLinkCode, createLinkCode, findOwnWhatsApp, unlinkOwnWhatsApp } from '../core/telegram';
import { tokenInput } from '../input';
import { hashToken } from '../tokens';
import type { ClientContext } from './orgs';

// Модуль hdu, слой api: привязка WhatsApp кодом из профиля (веха C5; ТЗ 19.8 "полная привязка подтверждением в
// портале", CH-16, C-T3; план C5, решение 2). Код выдаёт только сессия клиента, живёт 10 минут и срабатывает один
// раз; клиент отправляет его со своего WhatsApp. Письмо о новой привязке на подтверждённый адрес.

/** Новый код привязки для своей учётной записи. Предел 5 в час. */
export async function createWhatsAppLinkCode(ctx: ClientContext): Promise<{ code: string } | { error: 'rate_limited' }> {
  const limit = await consumeRateLimit(rateKey('whatsapp-link:user', ctx.actor.userId), RATE_RULES.whatsappLinkPerUser);
  if (!limit.allowed) return { error: 'rate_limited' };
  return { code: await createLinkCode(ctx.actor, 'whatsapp') };
}

export type WhatsAppLinkResult = { status: 'linked'; userName: string; locale: 'ru' | 'uz' | 'en' | null } | { status: 'invalid' | 'taken' };

/**
 * Код пришёл сообщением в WhatsApp (вызывает модуль каналов). Номер отправителя подтверждён самим WhatsApp: строка
 * привязки становится полной, гость объединяется с пользователем. Письмо уходит до ответа бота.
 */
export async function consumeWhatsAppLink(code: string, sender: { externalId: string; displayName: string }): Promise<WhatsAppLinkResult> {
  const parsed = tokenInput.safeParse(code);
  if (!parsed.success) return { status: 'invalid' };
  const result = await consumeLinkCode(hashToken(parsed.data), sender, 'whatsapp');
  if (result === 'invalid' || result === 'taken') return { status: result };
  const locale = result.locale ?? 'ru';
  if (result.email) queueMail({ to: result.email, kind: 'whatsapp-linked', ...whatsappLinkedMail(locale, { number: sender.externalId, url: `${getEnv().HUB_URL}/${locale}/settings#whatsapp` }) });
  return { status: 'linked', userName: result.userName, locale: result.locale };
}

/** Своя привязка WhatsApp для профиля "Каналы связи". */
export function ownWhatsApp(ctx: ClientContext) {
  return findOwnWhatsApp(ctx.actor);
}

/** Отвязать свой WhatsApp (CH-16): одним нажатием. */
export function unlinkWhatsApp(ctx: ClientContext): Promise<boolean> {
  return unlinkOwnWhatsApp(ctx.actor);
}
