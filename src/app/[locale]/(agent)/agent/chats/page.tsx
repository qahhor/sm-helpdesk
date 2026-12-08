import { getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { AVAILABILITY_STATUSES } from '@/modules/hdt/api/availability';
import { chatsBoard, type LiveChatItem } from '@/modules/hdt/api/chats-board';
import { requireStaffActor } from '@/modules/hdu/api';
import { Button } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Select } from '@/ui/components/select';
import { setAvailabilityAction } from './actions';
import { ChatsLive } from './ChatsLive';
import { WaitTimer } from './WaitTimer';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.chats.title');

// Раздел "Чаты" (веха C3, ТЗ 19.14; план C3, решение 12; решение 0268): своё состояние на линии, ждущие ответа чаты с
// таймером до срока первого ответа, свои чаты "n из предела", очередь AI, число сотрудников на линии. Чат открывается
// полной страницей обращения: переписка, контекст экрана, ответ с шаблонами и передача (решение 0268, отступление 9).
export default async function ChatsPage() {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin'] });
  const t = await getTranslations('agent.chats');
  const board = await chatsBoard(staff);
  const timerLabels = { soon: t('timer.soon'), breached: t('timer.breached') };
  const list = (items: LiveChatItem[], empty: string, timer: boolean) =>
    items.length === 0 ? (
      <p className="text-sm text-secondary-foreground">{empty}</p>
    ) : (
      <ul className="flex flex-col divide-y divide-border">
        {items.map((c) => (
          <li key={c.number} className="flex items-center justify-between gap-3 py-2">
            <Link href={ticketPath(c.number)} className="flex min-w-0 flex-col text-link underline-offset-2 hover:underline">
              <span className="truncate font-medium">
                {formatTicketRef(c.number)} {c.visitor ? t('visitor') : c.orgName}
              </span>
              <span className="truncate text-sm text-secondary-foreground">{c.title}</span>
            </Link>
            {timer && (
              <WaitTimer
                since={(c.lastMessageOn ?? c.createdOn).toISOString()}
                due={c.firstRespondedOn ? null : (c.firstResponseDueOn?.toISOString() ?? null)}
                start={c.createdOn.toISOString()}
                labels={timerLabels}
              />
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <>
      <ChatsLive />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t('title')}</PageTitle>
        {board.me.canGoLive && (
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
            <Button type="submit" variant="secondary" size="small">
              {t('status.apply')}
            </Button>
          </form>
        )}
      </div>
      <p className="text-sm text-secondary-foreground" role="status">
        {t('online', { count: board.online })}
      </p>
      <div className="grid gap-4 laptop:grid-cols-3">
        <Card>
          <CardHeader>
            <h2 className="font-semibold">{t('waiting', { count: board.waiting.length })}</h2>
          </CardHeader>
          <CardContent>{list(board.waiting, t('empty.waiting'), true)}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <h2 className="font-semibold">{t('mine', { count: board.mine.length, max: board.me.maxLiveChats })}</h2>
          </CardHeader>
          <CardContent>{list(board.mine, t('empty.mine'), true)}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <h2 className="font-semibold">{t('ai', { count: board.ai.length })}</h2>
          </CardHeader>
          <CardContent>{list(board.ai, t('empty.ai'), false)}</CardContent>
        </Card>
      </div>
    </>
  );
}
