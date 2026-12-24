import 'server-only';
import { eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { tickets } from '../schema';
import { knownName } from './notice-identity';

/** clientName: имя автора, если задача прочитала его до транзакции (withTicketsPeople). */
export type TemplateFacts = { number: number; title: string; authorId: string; clientName: string | null; orgName: string | null };

/** Данные обращения для переменных шаблона: автоответ правила и макрос (план HDR2, 1.4, решение 0667). */
export async function ticketTemplateFactsTx(tx: Tx, ticketId: string): Promise<TemplateFacts | null> {
  const [row] = await tx.select({ number: tickets.number, title: tickets.title, authorId: tickets.authorId, orgId: tickets.orgId }).from(tickets).where(eq(tickets.ticketId, ticketId)).limit(1);
  if (!row) return null;
  const { orgId, ...facts } = row;
  // Посетитель сайта и неопознанный отправитель до привязки: служебная организация клиенту ничего не говорит.
  const orgName = orgId === SERVICE_ORG_ID ? null : ((await orgFactsTx(tx, [orgId])).get(orgId)?.name ?? null);
  return { ...facts, clientName: knownName(facts.authorId), orgName };
}
