import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import type { ClientContext } from '@/modules/hdu/api';
import { forgetOwnVoiceTranscripts } from './recordings';
import { releaseWaitingTx } from '@/modules/hdn/api/outbox';
import { createWhatsAppLinkCode, unlinkWhatsApp } from '@/modules/hdu/api/whatsapp';
import { channelAccounts, channelThreads } from '../schema';
import { primaryAccount } from '../core/accounts';
import { whatsappFor } from '../core/whatsapp-clients';

// Модуль hdh, слой api: привязка WhatsApp из профиля клиента (веха C5; ТЗ 19.8, CH-16; план C5, решение 2). Ссылка
// wa.me на номер поддержки с готовым текстом "SMARTUP <код>": клиент отправляет его со своего WhatsApp.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.whatsapp' };

/** Номер поддержки WhatsApp для ссылки, если канал подключён, включён и настроен. */
export async function whatsappSupportNumber(): Promise<string | null> {
  // Основной номер (решение 0340): привязка из профиля идёт на него.
  const account = await primaryAccount({ ...SYSTEM, wide: 'portal' }, 'whatsapp_number');
  if (!account || !(await whatsappFor(account)).enabled) return null;
  const phone = account.config.displayPhone;
  return account.status === 'active' && typeof phone === 'string' && /^[0-9]{8,15}$/.test(phone) ? phone : null;
}

/** Ссылка привязки с новым кодом (10 минут, один раз). Канал не подключён: unavailable; предел кодов: rate_limited. */
export async function startWhatsAppLink(ctx: ClientContext): Promise<{ url: string } | { error: 'unavailable' | 'rate_limited' }> {
  const phone = await whatsappSupportNumber();
  if (!phone) return { error: 'unavailable' };
  const created = await createWhatsAppLinkCode(ctx);
  if ('error' in created) return created;
  return { url: `https://wa.me/${phone}?text=${encodeURIComponent(`SMARTUP ${created.code}`)}` };
}

/**
 * Отвязка WhatsApp из профиля (CH-16): привязка снимается, личный диалог WhatsApp больше не считается диалогом этого
 * клиента, ждущие окна ответы ему не уйдут (их текст есть в портале и в письме). false: привязки не было.
 */
export async function unlinkOwnWhatsAppEverywhere(ctx: ClientContext): Promise<boolean> {
  if (!(await unlinkWhatsApp(ctx))) return false;
  const userId = ctx.actor.userId;
  await withActor({ ...SYSTEM, wide: 'self' }, async (tx) => {
    const accounts = tx.select({ accountId: channelAccounts.accountId }).from(channelAccounts).where(eq(channelAccounts.kind, 'whatsapp_number'));
    const threads = await tx
      .update(channelThreads)
      .set({ userId: null })
      .where(and(eq(channelThreads.userId, userId), eq(channelThreads.kind, 'private'), inArray(channelThreads.accountId, accounts)))
      .returning({ threadId: channelThreads.threadId });
    for (const thread of threads) await releaseWaitingTx(tx, thread.threadId, { max: 0, maxAgeDays: 0 });
  });
  // Расшифровки его голосовых сообщений из WhatsApp удаляются вместе с привязкой (веха C7, решение 0273).
  await forgetOwnVoiceTranscripts(ctx, 'whatsapp');
  return true;
}
