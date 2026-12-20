'use server';

import { createElement } from 'react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { customerHistory, type HistoryTicket } from '@/modules/hdt/api/history';
import { requireStaffActor } from '@/modules/hdu/api';
import { Markdown } from '@/ui/components/markdown';
import { AgentMark } from '@/ui/components/AgentMark';
import { threadDay, threadTime } from './ThreadMessage';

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
    day: threadDay(d, result.item.createdOn),
    timestamp: threadTime(d, result.item.createdOn),
    description: createElement(Markdown, { text: result.description }),
    hasEarlier: result.hasEarlier,
    messages: result.messages.map((message, index) => ({
      author: message.author ?? t(`ticket.authors.${message.authorType}`),
      authorType: message.authorType,
      day: threadDay(d, message.createdOn, result.messages[index - 1]?.createdOn ?? result.item.createdOn),
      timestamp: threadTime(d, message.createdOn),
      badge: message.authorType === 'agent' ? createElement(AgentMark, { label: t('aiStaff.mark') }) : null,
      body: message.authorType === 'agent'
        ? createElement('p', { className: 'whitespace-pre-wrap break-words', 'data-agent-text': '' }, message.body)
        : createElement(Markdown, { text: message.body }),
    })),
  };
}
