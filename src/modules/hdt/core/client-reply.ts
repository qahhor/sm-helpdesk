import 'server-only';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { emitEventTx, writeAudit } from '@/modules/hdc/api';
import type { TicketSource } from '../pref';
import { ticketEvents, ticketMessages, tickets } from '../schema';
import { aiReopenedTx } from './ai';
import { notifyTicketTx } from './notify';
import { refreshSla } from './sla';
import { isThanks } from './thanks';

// Модуль hdt, слой core: сообщение клиента, пришедшее письмом или из канала, как ответ в портале (FR-TK-08):
// благодарность на решённое, повторное открытие, события правил, сроки, уведомление исполнителю. Общая часть разбора
// почты (email-intake.ts) и каналов (channel-intake.ts, веха C0, CH-10): канал не получает своей логики.

export type ClientReplyInput = {
  orgId: string;
  ticketId: string;
  authorId: string;
  body: string;
  source: TicketSource;
  /** Есть ли файлы: благодарностью считается только сообщение без файлов. */
  hasFiles: boolean;
  emailMessageId?: string | null;
  /** Ключ сообщения с устройства клиента (C7, поток Д): уникален в пределах автора (hdt_ticket_messages_u3). */
  clientKey?: string;
};

/** Пишет сообщение и всё, что за ним следует. Строка обращения блокируется. Возвращает сообщение. */
export async function clientReplyTx(tx: Tx, input: ClientReplyInput): Promise<{ messageId: string }> {
  const current = (await tx.select({ status: tickets.status }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1).for('update'))[0];
  if (!current) throw new Error('hdt: обращение не найдено');
  // Благодарность на решённое (FR-TK-14): сообщение сохраняется, обращение остаётся решённым.
  const thanks = current.status === 'resolved' && !input.hasFiles && isThanks(input.body);
  const [message] = await tx
    .insert(ticketMessages)
    .values({
      orgId: input.orgId,
      ticketId: input.ticketId,
      authorId: input.authorId,
      authorType: 'client',
      body: input.body,
      source: input.source,
      ...(input.emailMessageId !== undefined ? { emailMessageId: input.emailMessageId } : {}),
      ...(input.clientKey ? { clientKey: input.clientKey } : {}),
      isThanks: thanks,
    })
    .returning({ messageId: ticketMessages.messageId });
  if (!message) throw new Error('hdt: сообщение не создано');
  if (!thanks) {
    const waiting = { lastClientMessageOn: sql`now()`, clientWaitingSince: sql`coalesce(${tickets.clientWaitingSince}, now())` };
    const reopens = current.status === 'waiting_customer' || current.status === 'resolved' || current.status === 'closed';
    if (reopens) {
      const diff = { from: current.status, to: 'in_progress', source: input.source };
      await tx.insert(ticketEvents).values({ orgId: input.orgId, ticketId: input.ticketId, kind: 'status', actorType: 'client', actorId: input.authorId, payload: diff });
      await writeAudit(tx, { action: 'ticket.status_changed', objectType: 'ticket', objectId: input.ticketId, orgId: input.orgId, diff });
    }
    // События для правил автоматизации (FR-AUTO-02) в порядке действия: ответ клиента, затем смена статуса.
    await emitEventTx(tx, { orgId: input.orgId, ticketId: input.ticketId, kind: 'client_replied', payload: { source: input.source } });
    if (reopens) await emitEventTx(tx, { orgId: input.orgId, ticketId: input.ticketId, kind: 'status_changed', payload: { from: current.status, to: 'in_progress' } });
    // Отметки ответа, статус и сроки одним обновлением строки (аудит 23.11.2026, находка P8). Строка обращения
    // заблокирована выше, событие статуса уже записано: по его времени снимается пауза срока.
    await refreshSla(tx, input.ticketId, new Date(), reopens ? { status: 'in_progress', ...waiting } : waiting);
    // Решённое кнопкой "Помогло" открыто сообщением клиента: в "После AI" (независимая проверка M5b, I3).
    if (current.status === 'resolved' || current.status === 'closed') await aiReopenedTx(tx, { ticketId: input.ticketId, now: new Date() });
  }
  if (thanks) await emitEventTx(tx, { orgId: input.orgId, ticketId: input.ticketId, kind: 'client_replied', payload: { source: input.source, thanks: true } });
  await notifyTicketTx(tx, { ticketId: input.ticketId, kind: 'client_reply', actorUserId: input.authorId });
  return { messageId: message.messageId };
}
