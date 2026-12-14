import { getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { AVAILABILITY_STATUSES } from '@/modules/hdt/api/availability';
import { chatsBoard, type LiveChatItem } from '@/modules/hdt/api/chats-board';
import { requireStaffActor } from '@/modules/hdu/api';

import { wholeListFooter } from '@/ui/components/list-footer';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { ListPage } from '@/ui/components/ListPage';
import { Select } from '@/ui/components/select';
import { StatusCounters } from '@/ui/components/StatusCounters';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { TicketRef } from '@/ui/components/TicketRef';
import { firstParam } from '@/lib/search-params';
import { setAvailabilityAction } from './actions';
import { ChatsLive } from './ChatsLive';
import { WaitTimer } from './WaitTimer';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.chats.title');

// Раздел "Чаты" (веха C3, ТЗ 19.14; план C3, решение 12; решение 0268): своё состояние на линии, ждущие ответа чаты с
// таймером до срока первого ответа, свои чаты "n из предела", очередь AI, число сотрудников на линии. Чат открывается
// полной страницей обращения: переписка, контекст экрана, ответ с шаблонами и передача (решение 0268, отступление 9).
// Шаблон списка ListPage (план U1, решение 6; решение 0303): карточки "Ждут ответа", "Мои", "Очередь AI" со счётчиками
// отбирают строки одной таблицы, по умолчанию видны все живые чаты.

const VIEWS = ['all', 'waiting', 'mine', 'ai'] as const;
type View = (typeof VIEWS)[number];
type Group = Exclude<View, 'all'>;
const GROUP_TONE: Record<Group, StatusTone> = { waiting: 'orange', mine: 'blue', ai: 'purple' };

export default async function ChatsPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const t = await getTranslations('agent.chats');
  const a = await getTranslations('agent');
  const board = await chatsBoard(staff);
  const params = await searchParams;
  const view: View = VIEWS.find((value) => value === firstParam(params.view)) ?? 'all';
  const timerLabels = { soon: t('timer.soon'), breached: t('timer.breached') };
  const groups: Record<Group, LiveChatItem[]> = { waiting: board.waiting, mine: board.mine, ai: board.ai };
  const rows = (Object.keys(groups) as Group[]).filter((group) => view === 'all' || view === group).flatMap((group) => groups[group].map((chat) => ({ group, chat })));
  const viewHref = (value: View) => (value === 'all' ? '/agent/chats' : `/agent/chats?view=${value}`);
  const counts: Record<View, number> = { all: board.waiting.length + board.mine.length + board.ai.length, waiting: board.waiting.length, mine: board.mine.length, ai: board.ai.length };

  return (
    <>
      <ChatsLive />
      <ListPage
        title={t('title')}
        breadcrumbs={[{ label: a('nav.groups.work') }, { label: t('title') }]}
        breadcrumbsLabel={a('breadcrumbs')}
        action={
          board.me.canGoLive ? (
            <form action={setAvailabilityAction} className="flex items-center gap-2">
              <label htmlFor="chat-status" className="text-sm text-secondary-foreground">
                {t('status.label')}
              </label>
              <Select id="chat-status" name="status" defaultValue={board.me.status}>
                {AVAILABILITY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
              <SubmitButton variant="secondary" size="small">
                {t('status.apply')}
              </SubmitButton>
            </form>
          ) : undefined
        }
        intro={
          <p className="text-sm" role="status">
            {t('online', { count: board.online })}
          </p>
        }
        counters={
          <StatusCounters
            label={t('views.label')}
            current={view}
            items={VIEWS.map((value) => ({
              key: value,
              label: value === 'mine' ? t('views.mineOf', { max: board.me.maxLiveChats }) : t(`views.${value}`),
              count: counts[value],
              href: viewHref(value),
              ...(value === 'all' ? {} : { tone: GROUP_TONE[value] }),
            }))}
          />
        }
        empty={rows.length === 0 ? <EmptyState title={t('emptyTitle')} text={view === 'all' ? t('empty.all') : t(`empty.${view}`)} /> : undefined}
      >
        <TableFrame label={t('caption')} footer={await wholeListFooter(rows.length)}>
          <Table data-chats-table="">
            <caption className="sr-only">{t('caption')}</caption>
            <THead>
              <tr>
                <Th>{t('columns.number')}</Th>
                <Th>{t('columns.client')}</Th>
                <Th>{t('columns.title')}</Th>
                <Th>{t('columns.state')}</Th>
                <Th>{t('columns.wait')}</Th>
              </tr>
            </THead>
            <tbody>
              {rows.map(({ group, chat }) => (
                <Tr key={chat.number} data-chat={chat.number} data-group={group}>
                  <Td className="whitespace-nowrap">
                    <TicketRef number={chat.number} />
                  </Td>
                  <Td>
                    <span className="block max-w-48 truncate" title={chat.visitor ? t('visitor') : chat.orgName}>
                      {chat.visitor ? t('visitor') : chat.orgName}
                    </span>
                  </Td>
                  <Td className="min-w-48">
                    <span className="line-clamp-2 break-words" title={chat.title}>
                      {chat.title}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <StatusLabel tone={GROUP_TONE[group]}>{t(`states.${group}`)}</StatusLabel>
                  </Td>
                  <Td className="whitespace-nowrap">
                    {group !== 'ai' && (
                      <WaitTimer
                        since={(chat.lastMessageOn ?? chat.createdOn).toISOString()}
                        due={chat.firstRespondedOn ? null : (chat.firstResponseDueOn?.toISOString() ?? null)}
                        start={chat.createdOn.toISOString()}
                        labels={timerLabels}
                      />
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      </ListPage>
    </>
  );
}
