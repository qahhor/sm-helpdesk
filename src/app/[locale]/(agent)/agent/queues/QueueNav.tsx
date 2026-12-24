import { Bot, Boxes, ClockAlert, Headset, Inbox, Layers, MessageSquareReply, MessagesSquare, ShoppingBag, UserRound } from 'lucide-react';
import { cn } from '@/ui/cn';
import { getTranslations } from 'next-intl/server';
import { queueHref, savedQueueHref, type QueueKey, type QueueLocation, type SavedFilter } from '@/modules/hdt/api';
import { Link } from '@/i18n/navigation';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { QueueStrip } from './QueueStrip';
import { QUEUE_NAV, queueLink } from '@/ui/agent/queue-nav-style';
import { SectionLabel } from '@/ui/components/typography';
import { deleteFilterAction, renameFilterAction } from './actions';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

// Боковая панель страницы очередей (FR-AG-01, FR-AG-11): очереди со счётчиками, "Неопознанные", благодарности
// и сохранённые фильтры. Серверный компонент. Вынесен из страницы (аудит 23.11.2026, находка A8).
// Свой список можно переименовать и удалить с подтверждением (план UX8, решение 4); у "Не открыли обращение" строка
// пояснения под названием (Р-12, ответ владельца на вопрос 1).

const icons = {
  new: Inbox, mine: UserRound, after_ai: Bot, ai_waiting: MessagesSquare, l2: Headset,
  sales: ShoppingBag, waiting: MessageSquareReply, development: Boxes, breached: ClockAlert, all: Layers,
} satisfies Record<QueueKey, typeof Inbox>;

const countStyle = 'inline-flex min-w-6 shrink-0 justify-center rounded-chip bg-card-soft px-1.5 py-0.5 text-xs font-bold tabular-nums group-aria-[current=page]:bg-card group-aria-[current=page]:text-link';

type Props = {
  /** Где сотрудник сейчас: по этому считаются адреса ссылок. */
  location: QueueLocation;
  /** Очереди роли сотрудника (queueKeysFor, решение 0348). */
  keys: readonly QueueKey[];
  counts: Record<QueueKey, number | null>;
  filters: SavedFilter[];
  unidentified: number;
};

export async function QueueNav({ location, keys, counts, filters, unidentified }: Props) {
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const { queue } = location;
  const href = (next: Parameters<typeof queueHref>[1]) => queueHref(location, next);

  return (
    <nav aria-label={t('queues.listLabel')} className={QUEUE_NAV}>
      {/* Подпись колонки видна от 1024 px; ниже очереди строкой чипов над списком, подпись читает программа экранного доступа. */}
      <SectionLabel className="px-3 max-laptop:sr-only">
        {t('queues.listLabel')}
      </SectionLabel>
      <QueueStrip queue={queue}>
        {keys.map((key) => {
          const Icon = icons[key];
          const alert = key === 'breached' && Boolean(counts[key]);
          return (
            <li key={key}>
              <Link
                href={href({ queue: key, q: undefined, tag: undefined, page: 1 })}
                aria-current={key === queue ? 'page' : undefined}
                className={cn(queueLink(key === queue), 'gap-2 laptop:px-2')}
              >
                <Icon aria-hidden className={cn('hidden size-4 shrink-0 laptop:block', alert && 'text-destructive-on-bg')} />
                <span className="flex-1">{t(`queues.names.${key}`)}</span>
                {counts[key] !== null && <span className={cn(countStyle, alert && 'bg-destructive-bg text-destructive-on-bg group-aria-[current=page]:text-destructive-on-bg')}>{counts[key]}</span>}
              </Link>
            </li>
          );
        })}
        <li className="laptop:mt-2 laptop:border-t laptop:border-border laptop:pt-2">
          {/* Счётчик в том же виде, что у очередей выше: число справа, без скобок (проверка интерфейса, U28). */}
          <Link href="/agent/queues/unidentified" className={queueLink(false)}>
            <span>{t('queues.unidentified.title')}</span>
            <span className={countStyle} data-testid="unidentified-count">
              {unidentified}
            </span>
          </Link>
        </li>
        <li className="flex flex-col">
          <Link href="/agent/queues/thanks" aria-describedby="queue-thanks-hint" className={queueLink(false)}>
            {t('queues.thanks.link')}
          </Link>
          <p id="queue-thanks-hint" className="px-3 pb-2 text-xs text-muted-foreground max-laptop:sr-only">
            {t('queues.thanks.hint')}
          </p>
        </li>
      </QueueStrip>
      {filters.length > 0 && (
        <section aria-labelledby="saved-filters" className="flex flex-col gap-1">
          <h2 id="saved-filters" className="px-3 text-xs font-medium text-secondary-foreground">
            {t('queues.savedTitle')}
          </h2>
          <ul className="flex flex-col gap-1">
            {filters.map((filter) => (
              <li key={filter.filterId} className="flex flex-col gap-1" data-saved-filter={filter.filterId}>
                <Link href={savedQueueHref(location, filter.query)} className="rounded-control px-3 py-1 text-sm text-link hover:underline">
                  {filter.name}
                  {filter.isShared && <span className="ms-1 text-xs text-muted-foreground">{filter.shareRole ? t(`settings.staff.roles.${filter.shareRole}`) : t('queues.shared')}</span>}
                </Link>
                {filter.isMine && (
                  <details className="px-3">
                    <DisclosureSummary className="text-xs text-secondary-foreground hover:text-foreground">
                      <span>
                        {t('queues.edit')}
                        <span className="sr-only">: {filter.name}</span>
                      </span>
                    </DisclosureSummary>
                    <div className="mt-2 flex flex-col gap-2">
                      <form action={renameFilterAction} className="flex flex-col gap-2">
                        <input type="hidden" name="filterId" value={filter.filterId} />
                        <input type="hidden" name="queue" value={queue} />
                        <Label htmlFor={`rename-${filter.filterId}`}>{t('queues.filterName')}</Label>
                        <Input id={`rename-${filter.filterId}`} name="name" defaultValue={filter.name} required maxLength={80} />
                        <SubmitButton variant="secondary" size="small" className="self-start">
                          {t('queues.renameAction')}
                        </SubmitButton>
                      </form>
                      <ConfirmDialog
                        action={deleteFilterAction}
                        fields={{ filterId: filter.filterId, queue }}
                        size="small"
                        labels={{
                          open: t('queues.delete'),
                          title: t('queues.deleteConfirm.title', { name: filter.name }),
                          text: t('queues.deleteConfirm.text'),
                          confirm: t('queues.delete'),
                          cancel: t('queues.deleteConfirm.cancel'),
                          close: c('close'),
                        }}
                      />
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </nav>
  );
}
