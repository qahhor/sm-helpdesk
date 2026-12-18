'use server';

import { createElement } from 'react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { customerHistory, type HistoryTicket } from '@/modules/hdt/api/history';
import { requireStaffActor } from '@/modules/hdu/api';
import { Markdown } from '@/ui/components/markdown';

// Только читаем. Форматирование и разметка остаются на сервере, как в основной переписке.
export async function historyAction(number: number, selected?: number) {
  const staff = await requireStaffActor();
  const result = await customerHistory(staff, { number, selected });
  if (!result) return null;
  const [t, d] = await Promise.all([getTranslations('agent'), getDates()]);
  const summary = (item: Omit<HistoryTicket, 'authorId' | 'orgId'>) => ({
    number: item.number,
    title: item.title,
    status: item.status,
    label: t(`queues.statuses.${item.status}`),
    source: t(`metrics.sources.names.${item.source}`),
    date: d.dateTime(item.createdOn),
  });
  if (result.kind === 'list') return { kind: 'list' as const, items: result.items.map(summary) };
  return {
    kind: 'detail' as const,
    item: summary(result.item),
    description: createElement(Markdown, { text: result.description }),
    hasEarlier: result.hasEarlier,
    messages: result.messages.map((message) => ({
      author: message.author ?? t(`ticket.authors.${message.authorType}`),
      date: d.dateTime(message.createdOn),
      fromClient: message.authorType === 'client',
      body: createElement(Markdown, { text: message.body }),
    })),
  };
}
