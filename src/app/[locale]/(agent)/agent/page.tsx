import { AlarmClock, ArrowUpRight, Hourglass, Inbox, UserRound } from 'lucide-react';
import { cn } from '@/ui/cn';
import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { formatTicketRef } from '@/lib/ticket-ref';
import { listQueue, queueSidebar } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { SectionCard } from '@/ui/components/SectionCard';
import { TextLink } from '@/ui/components/TextLink';
import { queuesHintVisible } from '@/ui/agent/queue-list';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';

export const generateMetadata = localizedTitle('agent.home.title');

/** Очереди, с которых сотрудник начинает день (проверка интерфейса, U12; холст, метка РМ2). */
const HOME_QUEUES = ['mine', 'new', 'breached', 'waiting'] as const;
/** Строк в "Ближе всего к сроку" (холст, метка РМ3). */
const DUE_ROWS = 3;
const QUEUE_ICONS = { mine: UserRound, new: Inbox, breached: AlarmClock, waiting: Hourglass };

// Главная рабочего места: работа начинается с очередей (веха M3). Счётчики показывают, что ждёт прямо сейчас.
// Подсказка "Начните с очередей" только когда в "Моих" и "Новых" пусто (Р-10; план UX8, решение 6): иначе путь в
// очередь уже дают карточки счётчиков. По холсту (страница 5, метки РМ1-РМ3; план U2, шаг U2-10б): под заголовком имя
// и роль, в шапке "Обращение за клиента" и памятки, четыре счётчика и три обращения из "Моих" ближе всего к сроку.
export default async function AgentHomePage() {
  const staff = await requireStaffActor();
  const [{ counts }, mine] = await Promise.all([queueSidebar(staff), listQueue(staff, { queue: 'mine', sort: 'sla' })]);
  const t = await getTranslations('agent');
  // Если у сотрудника нет своих обращений, даём ему открыть новое прямо со стартовой страницы.
  const showNew = mine.items.length === 0 && (counts.new ?? 0) > 0;
  const work = showNew ? await listQueue(staff, { queue: 'new', sort: 'sla' }) : mine;
  const due = work.items.slice(0, DUE_ROWS);
  const slaText = (row: (typeof due)[number]) => {
    if (row.status === 'waiting_customer') return t('queues.sla.paused');
    const label = slaLabelKey(row.minutesLeft, row.overdue, row.slaClock);
    return t(`queues.sla.${label.key}`, { value: label.value });
  };
  return (
    <>
      <PageHeader
        title={t('home.title')}
        breadcrumbs={[{ label: t('home.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        meta={
          <p className="text-sm text-secondary-foreground" data-testid="home-who">
            {staff.user.name} · {t(`settings.staff.roles.${staff.actor.staffRole}`)}
          </p>
        }
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/agent/playbooks" className={buttonVariants({ variant: 'secondary' })}>
              {t('home.openPlaybooks')}
            </Link>
            <Link href="/agent/tickets/new" className={buttonVariants()}>
              {t('newTicket.open')}
            </Link>
          </div>
        }
      />
      <section aria-labelledby="home-counters" className="flex flex-col gap-3" data-testid="home-counters">
        <h2 id="home-counters" className="text-base font-semibold">
          {t('home.countersTitle')}
        </h2>
        <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
          {HOME_QUEUES.map((queue) => {
            const Icon = QUEUE_ICONS[queue];
            const urgent = queue === 'breached' && (counts[queue] ?? 0) > 0;
            return (
              <li key={queue}>
                <Link
                  href={`/agent/queues?queue=${queue}`}
                  className="group flex h-full flex-col gap-3 rounded-card bg-card p-4 shadow-hairline outline-none motion-safe:transition-shadow hover:shadow-primary-ring focus-visible:ring-2 focus-visible:ring-ring"
                  data-queue={queue}
                >
                  <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                    {t(`queues.names.${queue}`)}
                    <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-link" />
                  </span>
                  <span className="mt-auto flex items-center justify-between gap-2">
                    <span className={cn('text-figure font-bold tabular-nums', urgent && 'text-destructive-on-bg')}>
                      {counts[queue] ?? t('metrics.none')}
                    </span>
                    <span className={cn('inline-flex size-9 items-center justify-center rounded-control',
                      urgent ? 'bg-destructive-bg text-destructive-on-bg' : 'bg-selected text-selected-foreground')}>
                      <Icon aria-hidden className="size-5" />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {queuesHintVisible(counts) ? (
        <Card data-testid="home-hint">
          <EmptyState
            title={t('home.emptyTitle')}
            text={t('home.emptyText')}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/agent/queues" className={buttonVariants()}>
                  {t('home.openQueues')}
                </Link>
                <Link href="/agent/playbooks" className={buttonVariants({ variant: 'secondary' })}>
                  {t('home.openPlaybooks')}
                </Link>
              </div>
            }
          />
        </Card>
      ) : (
        <SectionCard
          title={showNew ? t('queues.names.new') : t('home.dueTitle')}
          action={
            <TextLink href={showNew ? '/agent/queues?queue=new' : '/agent/queues?queue=mine'} variant="standalone" className="text-sm">
              {t('home.openQueues')}
            </TextLink>
          }
        >
          {due.length === 0 ? (
            <p className="text-sm text-secondary-foreground">{t('home.dueEmpty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border" data-testid={showNew ? 'home-new' : 'home-due'}>
              {due.map((row) => (
                <li key={row.number} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <PriorityBadge priority={row.priority} />
                  <span className="text-sm text-secondary-foreground tabular-nums">{formatTicketRef(row.number)}</span>
                  <TextLink href={`/agent/tickets/${row.number}`} variant="standalone" className="min-w-0 flex-1 wrap-anywhere">
                    {row.title}
                  </TextLink>
                  <SlaBadge phase={row.slaPhase} label={slaText(row)} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
    </>
  );
}
