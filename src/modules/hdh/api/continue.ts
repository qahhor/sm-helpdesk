import 'server-only';
import { z } from 'zod';
import { ownTicketBriefs } from '@/modules/hdt/api/channel-intake';
import type { ClientContext } from '@/modules/hdu/api';
import { resolveClient } from '@/modules/hdu/api/orgs';
import { readSession, type RequestInfo } from '@/modules/hdu/api/request';
import { startTelegramContinue, telegramEnabled, whatsappLinked } from '@/modules/hdu/api/telegram';
import { createWhatsAppLinkCode } from '@/modules/hdu/api/whatsapp';
import { whatsappSupportNumber } from './whatsapp-link';

// Модуль hdh, слой api: "Продолжить в Telegram или WhatsApp" (CR-12 разбора Crisp, решение 0526). Кнопка на странице
// обращения ведёт в бот или на номер поддержки с номером обращения; диалог связывает с обращением разбор входящего
// сообщения (hdh/core/inbound.ts), только если пишет привязанный аккаунт автора. Здесь только ссылка.

export const CONTINUE_CHANNELS = ['telegram', 'whatsapp'] as const;
export type ContinueChannel = (typeof CONTINUE_CHANNELS)[number];
export type ContinueError = 'not_found' | 'closed' | 'unavailable' | 'rate_limited';

const input = z.object({ number: z.number().int().min(1).max(999_999_999), via: z.enum(CONTINUE_CHANNELS) });

/** Какие кнопки показать на странице обращения: канал включён и настроен. Ссылка и код создаются только по нажатию. */
export async function continueChannels(): Promise<ContinueChannel[]> {
  const out: ContinueChannel[] = [];
  if (telegramEnabled()) out.push('telegram');
  if (await whatsappSupportNumber()) out.push('whatsapp');
  return out;
}

/**
 * Ссылка перехода. Только автор своего незакрытого обращения: чужое и несуществующее отвечают одинаково (not_found).
 * Аккаунт не привязан: в ссылке одноразовый код привязки (10 минут), переход привязывает и продолжает одним шагом.
 */
export async function continueLink(ctx: ClientContext, raw: { number: number; via: string }): Promise<{ url: string } | { error: ContinueError }> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { error: 'not_found' };
  const { number, via } = parsed.data;
  const ticket = (await ownTicketBriefs(ctx.actor, { number, limit: 1 }))[0];
  if (!ticket || ticket.mergedIntoId !== null) return { error: 'not_found' };
  if (ticket.status === 'closed') return { error: 'closed' };
  if (via === 'telegram') {
    const link = await startTelegramContinue(ctx, number);
    return 'url' in link ? link : { error: link.error === 'rate_limited' ? 'rate_limited' : 'unavailable' };
  }
  const phone = await whatsappSupportNumber();
  if (!phone) return { error: 'unavailable' };
  let text = `SMARTUP #${number}`;
  if (!(await whatsappLinked(ctx))) {
    const created = await createWhatsAppLinkCode(ctx);
    if ('error' in created) return { error: 'rate_limited' };
    text = `SMARTUP ${created.code} #${number}`;
  }
  return { url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` };
}

/**
 * То же по кукам запроса: для обработчика ссылки на странице обращения. Без входа no_session, а не перенаправление
 * изнутри: обработчик сам отвечает со своим Cache-Control: no-store (kb-cache).
 */
export async function continueLinkOfRequest(request: Pick<RequestInfo, 'headers'>, raw: { number: number; via: string }): Promise<{ url: string } | { error: ContinueError | 'no_session' }> {
  const client = await resolveClient(await readSession(request));
  if ('denied' in client) return { error: 'no_session' };
  return continueLink(client, raw);
}
