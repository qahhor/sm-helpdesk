import { getTranslations } from 'next-intl/server';
import { queueHref, savedQueueHref, type QueueKey, type QueueLocation, type SavedFilter } from '@/modules/hdt/api';
import { Link } from '@/i18n/navigation';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { cn } from '@/ui/cn';
import { deleteFilterAction, renameFilterAction } from './actions';

// Боковая панель страницы очередей (FR-AG-01, FR-AG-11): очереди со счётчиками, "Неопознанные", благодарности
// и сохранённые фильтры. Серверный компонент. Вынесен из страницы (аудит 23.11.2026, находка A8).
// Свой список можно переименовать и удалить с подтверждением (план UX8, решение 4); у "Не открыли обращение" строка
// пояснения под названием (Р-12, ответ владельца на вопрос 1).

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
    <nav aria-label={t('queues.listLabel')} className="flex flex-col gap-4 laptop:w-60 laptop:shrink-0">
      <ul className="flex flex-wrap gap-1 laptop:flex-col">
        {keys.map((key) => (
          <li key={key}>
            <Link
              href={href({ queue: key, q: undefined, tag: undefined, page: 1 })}
              aria-current={key === queue ? 'page' : undefined}
              className={cn(
                'flex items-center justify-between gap-3 rounded-control px-3 py-2 text-sm',
                key === queue ? 'bg-card-soft font-semibold text-foreground' : 'text-secondary-foreground hover:bg-card-soft',
              )}
            >
              <span>{t(`queues.names.${key}`)}</span>
              {counts[key] !== null && <span className="tabular-nums">{counts[key]}</span>}
            </Link>
          </li>
        ))}
        <li>
          {/* Счётчик в том же виде, что у очередей выше: число справа, без скобок (проверка интерфейса, U28). */}
          <Link href="/agent/queues/unidentified" className="flex items-center justify-between gap-3 rounded-control px-3 py-2 text-sm text-secondary-foreground hover:bg-card-soft">
            <span>{t('queues.unidentified.title')}</span>
            <span className="tabular-nums" data-testid="unidentified-count">
              {unidentified}
            </span>
          </Link>
        </li>
        <li className="flex flex-col">
          <Link href="/agent/queues/thanks" aria-describedby="queue-thanks-hint" className="flex rounded-control px-3 pt-2 text-sm text-secondary-foreground hover:bg-card-soft">
            {t('queues.thanks.link')}
          </Link>
          <p id="queue-thanks-hint" className="px-3 pb-2 text-xs text-muted-foreground">
            {t('queues.thanks.hint')}
          </p>
        </li>
      </ul>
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
                  {filter.isShared && <span className="ms-1 text-xs text-muted-foreground">{t('queues.shared')}</span>}
                </Link>
                {filter.isMine && (
                  <details className="px-3">
                    <summary className="cursor-pointer text-xs text-secondary-foreground hover:text-foreground">
                      {t('queues.edit')}
                      <span className="sr-only">: {filter.name}</span>
                    </summary>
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
