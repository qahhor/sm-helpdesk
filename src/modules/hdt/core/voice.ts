import 'server-only';
import { and, eq, like, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { attachments, ticketMessages, tickets } from '../schema';

// Модуль hdt, слой core: голосовые вложения для машинной расшифровки (веха C7; ТЗ CH-30, CH-50; план C7, решения
// 5-8; решение 0273). Модуль каналов (hdh) расшифровывает звук вложения: здесь только чистое вложение-звук в
// постоянном хранилище (не карантин, не заражённое) и голосовые вложения человека для удаления расшифровок при
// отвязке канала и обезличивании. Читается под актором вызывающего: сотрудник видит вложения по политикам базы.

/**
 * Канал голосового вложения: источник сообщения, а у вложения без сообщения (голосовое, которым открыто обращение
 * из канала, channel-intake) источник обращения. Проверка C7, С2: без этого отвязка канала не удаляла расшифровку
 * первого голосового, а учёт секунд его не видел.
 */
const voiceSource = sql<string | null>`coalesce(${ticketMessages.source}, ${tickets.source})`;

export type VoiceAttachment = {
  attachmentId: string;
  orgId: string;
  ticketId: string | null;
  messageId: string | null;
  storageKey: string;
  mime: string;
  /** Канал: источник сообщения или, у вложения без сообщения, источник обращения; пусто без обоих. */
  source: string | null;
  /** Размер файла, байт (предел авто-расшифровки, VC1-3). */
  size: number;
  /** Язык обращения клиента: подсказка сервису расшифровки (VC1-3, решение 0443). */
  locale: string | null;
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
        source: voiceSource,
        size: attachments.size,
        locale: tickets.locale,
      })
      .from(attachments)
      .leftJoin(ticketMessages, eq(ticketMessages.messageId, attachments.messageId))
      .leftJoin(tickets, eq(tickets.ticketId, sql`coalesce(${attachments.ticketId}, ${ticketMessages.ticketId})`))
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
      .leftJoin(tickets, eq(tickets.ticketId, attachments.ticketId))
      .where(and(eq(attachments.uploaderId, input.userId), like(attachments.mime, 'audio/%'), input.source ? sql`${voiceSource} = ${input.source}` : undefined))
      .limit(10_000),
  );
  return rows.map((row) => row.attachmentId);
}
