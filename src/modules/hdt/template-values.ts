import { formatTicketRef } from '@/lib/ticket-ref';
import type { TemplateValueMap } from '@/lib/templates';
import { noLinks, personName } from '@/modules/hdn/api/sanitize';

// Модуль hdt: значения переменных шаблона ответа (FR-AG-06; план HDR2, 1.4, решение 0667). Имя, тему и название
// организации задаёт клиент, а текст уходит от имени поддержки, поэтому они чистятся теми же правилами, что в письмах.

const VALUE_MAX = 120;

export function templateValuesOf(from: { clientName: string | null; number: number; title: string; staffName: string | null; orgName: string | null }): TemplateValueMap {
  return {
    client_name: personName(from.clientName ?? '', VALUE_MAX, ''),
    ticket_number: formatTicketRef(from.number),
    ticket_title: noLinks(from.title, VALUE_MAX),
    staff_name: personName(from.staffName ?? '', VALUE_MAX, ''),
    org_name: noLinks(from.orgName ?? '', VALUE_MAX),
  };
}
