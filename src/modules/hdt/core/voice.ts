import 'server-only';
import { and, eq, like } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { attachments, ticketMessages } from '../schema';

// Модуль hdt, слой core: голосовые вложения для машинной расшифровки (веха C7; ТЗ CH-30, CH-50; план C7, решения
// 5-8; решение 0273). Модуль каналов (hdh) расшифровывает звук вложения: здесь только чистое вложение-звук в
// постоянном хранилище (не карантин, не заражённое) и голосовые вложения человека для удаления расшифровок при
// отвязке канала и обезличивании. Читается под актором вызывающего: сотрудник видит вложения по политикам базы.

export type VoiceAttachment = {
  attachmentId: string;
  orgId: string;
  ticketId: string | null;
  messageId: string | null;
  storageKey: string;
  mime: string;
  /** Канал сообщения: telegram, whatsapp, portal и другие; пусто, если вложение не у сообщения. */
  source: string | null;
};

/** Голосовое вложение, которое можно отдать в расшифровку: чистое, в files/, тип audio/*. Иначе null. */
export async function voiceAttachmentFor(actor: StaffActor | SystemActor, attachmentId: string): Promise<VoiceAttachment | null> {
  const [row] = await withActor(actor, (tx) =>
    tx
      .select({
        attachmentId: attachments.attachmentId,
        orgId: attachments.orgId,
        ticketId: attachments.ticketId,
        messageId: attachments.messageId,
        storageKey: attachments.storageKey,
        mime: attachments.mime,
        source: ticketMessages.source,
      })
      .from(attachments)
      .leftJoin(ticketMessages, eq(ticketMessages.messageId, attachments.messageId))
      .where(and(eq(attachments.attachmentId, attachmentId), eq(attachments.scanStatus, 'clean'), like(attachments.storageKey, 'files/%'), like(attachments.mime, 'audio/%')))
      .limit(1),
  );
  return row ?? null;
}

/** Голосовые вложения, которые загрузил человек (из канала source или из любого), для удаления их расшифровок. */
export async function voiceAttachmentIdsOf(system: SystemActor, input: { userId: string; source: 'telegram' | 'whatsapp' | null }): Promise<string[]> {
  const rows = await withActor(system, (tx) =>
    tx
      .select({ attachmentId: attachments.attachmentId })
      .from(attachments)
      .leftJoin(ticketMessages, eq(ticketMessages.messageId, attachments.messageId))
      .where(and(eq(attachments.uploaderId, input.userId), like(attachments.mime, 'audio/%'), input.source ? eq(ticketMessages.source, input.source) : undefined))
      .limit(10_000),
  );
  return rows.map((row) => row.attachmentId);
}
