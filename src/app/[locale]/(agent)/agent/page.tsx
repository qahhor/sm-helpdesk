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

// Главная рабочего места: работа начинается с очередей (веха M3). Счётчики показывают, что ждёт прямо сейчас.
// Подсказка "Начните с очередей" только когда в "Моих" и "Новых" пусто (Р-10; план UX8, решение 6): иначе путь в
// очередь уже дают карточки счётчиков. По холсту (страница 5, метки РМ1-РМ3; план U2, шаг U2-10б): под заголовком имя
// и роль, в шапке "Обращение за клиента" и памятки, четыре счётчика и три обращения из "Моих" ближе всего к сроку.
export default async function AgentHomePage() {
  const staff = await requireStaffActor();
  const [{ counts }, mine] = await Promise.all([queueSidebar(staff), listQueue(staff, { queue: 'mine', sort: 'sla' })]);
  const t = await getTranslations('agent');
  const due = mine.items.slice(0, DUE_ROWS);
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
          {HOME_QUEUES.map((queue) => (
            <li key={queue}>
              <Link href={`/agent/queues?queue=${queue}`} className="flex flex-col gap-1 rounded-card border border-border bg-card p-4 hover:bg-card-soft" data-queue={queue}>
                <span className="text-sm text-secondary-foreground">{t(`queues.names.${queue}`)}</span>
                <span className="text-figure font-bold tabular-nums">{counts[queue] ?? t('metrics.none')}</span>
              </Link>
            </li>
          ))}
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
          title={t('home.dueTitle')}
          action={
            <TextLink href="/agent/queues?queue=mine" variant="standalone" className="text-sm">
              {t('home.openQueues')}
            </TextLink>
          }
        >
          {due.length === 0 ? (
            <p className="text-sm text-secondary-foreground">{t('home.dueEmpty')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border" data-testid="home-due">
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
