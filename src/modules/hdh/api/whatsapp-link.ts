import 'server-only';
import { eq } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import type { ClientContext } from '@/modules/hdu/api';
import { createWhatsAppLinkCode } from '@/modules/hdu/api/whatsapp';
import { channelAccounts } from '../schema';
import { getWhatsApp } from '../whatsapp';

// Модуль hdh, слой api: привязка WhatsApp из профиля клиента (веха C5; ТЗ 19.8, CH-16; план C5, решение 2). Ссылка
// wa.me на номер поддержки с готовым текстом "SMARTUP <код>": клиент отправляет его со своего WhatsApp.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.whatsapp' };

/** Номер поддержки WhatsApp для ссылки, если канал подключён, включён и настроен. */
export async function whatsappSupportNumber(): Promise<string | null> {
  if (!getWhatsApp().enabled) return null;
  const [account] = await withActor(SYSTEM, (tx) => tx.select({ status: channelAccounts.status, config: channelAccounts.config }).from(channelAccounts).where(eq(channelAccounts.kind, 'whatsapp_number')).limit(1));
  const phone = account?.config.displayPhone;
  return account?.status === 'active' && typeof phone === 'string' && /^[0-9]{8,15}$/.test(phone) ? phone : null;
}

/** Ссылка привязки с новым кодом (10 минут, один раз). Канал не подключён: unavailable; предел кодов: rate_limited. */
export async function startWhatsAppLink(ctx: ClientContext): Promise<{ url: string } | { error: 'unavailable' | 'rate_limited' }> {
  const phone = await whatsappSupportNumber();
  if (!phone) return { error: 'unavailable' };
  const created = await createWhatsAppLinkCode(ctx);
  if ('error' in created) return created;
  return { url: `https://wa.me/${phone}?text=${encodeURIComponent(`SMARTUP ${created.code}`)}` };
}
