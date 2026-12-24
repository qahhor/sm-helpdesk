'use server';

import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { bindCall, isHdhError } from '@/modules/hdh/api/calls';
import { createTicketForClient, isHdtError } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { ticketAuthors, matchingAuthors } from './authors';
import { getOrganization } from '@/modules/hdu/api/orgs';
import { rateKey, consumeRateLimit } from '@/modules/hdc/api';
import { z } from 'zod';

// Обращение от имени клиента (FR-AG-08). Организацию, участника и поля проверяет модуль hdt, итог в адресе.

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export async function createForClientAction(_previous: { message: string } | null, form: FormData): Promise<{ message: string }> {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const locale = await getLocale();
  const orgId = text(form, 'orgId');
  let number: number;
  try {
    ({ number } = await createTicketForClient(staff, {
      orgId,
      authorId: text(form, 'authorId'),
      assigneeId: text(form, 'assigneeId'),
      intakeChannel: text(form, 'intakeChannel'),
      type: text(form, 'type'),
      impact: text(form, 'impact'),
      priority: text(form, 'priority'),
      title: text(form, 'title'),
      description: String(form.get('description') ?? ''),
      moduleId: text(form, 'moduleId'),
      visibility: text(form, 'visibility'),
      locale: text(form, 'locale'),
      attachmentIds: form.getAll('attachmentIds').map(String),
    }));
  } catch (error) {
    if (!isHdtError(error)) throw error;
    const t = await getTranslations('agent.newTicket.errors');
    return { message: t.has(error.code) ? t(error.code) : t('invalid_input') };
  }
  // Обращение после звонка (веха C6, CH-47): звонок привязывается к новому обращению. Уже разобран коллегой: обращение
  // остаётся, звонок нет.
  const callId = text(form, 'callId');
  let callNote = '';
  if (callId)
    await bindCall(staff, { callId, ticketNumber: number }).catch((error: unknown) => {
      if (!isHdhError(error)) throw error;
      callNote = '&call=already_bound';
    });
  redirect(`/${locale}/agent/tickets/SUP-${number}?done=created${callNote}`);
}

// Организацию и ключ проверяет pageMembersForStaff. Роли и маска телефона те же, что при первом открытии формы.
export async function loadMoreAuthors(orgId: string, after: string | undefined, query = '') {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const input = z.object({orgId:z.uuid(), after:z.string().max(2048).optional(), query:z.string().trim().max(100)}).safeParse({orgId,after,query});
  if (!input.success || !(await consumeRateLimit(rateKey('ticket-authors',staff.actor.userId),{limit:90,windowSec:60})).allowed) return null;
  const org = await getOrganization(staff, orgId);
  if (org?.kind !== 'client' || org.state !== 'active') return null;
  return input.data.query ? matchingAuthors(staff, orgId, after, input.data.query) : ticketAuthors(staff, orgId, after);
}
