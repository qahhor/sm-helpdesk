import { ChevronRight, Headphones, LockKeyhole } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { LinkPending } from '@/ui/components/LinkPending';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Строки списка обращений: номер, тема, статус словами и время изменения. Используется списком и главной.
// Со столбцами (список обращений, план U2, шаг U2-5з) от 1024 px строки стоят таблицей, как на холсте (метка О3):
// "№, Тема, Статус, Чей ход, Обновлено". Разметка одна: обёртки строки на компьютере становятся contents, и их части
// встают в колонки сетки. Ниже 1024 px строки карточками, как раньше. Полоса ожидания (LinkPending) стоит вне сетки.

export type TicketListItem = {
  number: number;
  title: string;
  status: string;
  statusLabel: string;
  when: string;
  privateLabel: string | null;
  /** Тип обращения под темой (только со столбцами). */
  typeLabel?: string;
  /** Чей ход: mine у клиента выделен, как "Ваш ход" на холсте. */
  turn?: { label: string; mine: boolean; action?: string };
};

export type TicketListColumns = { number: string; title: string; status: string; turn: string; when: string };

const ROW_GRID = 'laptop:grid laptop:grid-cols-ticket-row laptop:items-center laptop:gap-4';

export function TicketList({ items, columns }: { items: TicketListItem[]; columns?: TicketListColumns }) {
  return (
    <div className="flex flex-col">
      {columns && (
        // Заголовок только для глаз: в каждой строке те же сведения читаются ссылкой целиком.
        <div aria-hidden="true" data-ticket-head="" className={cn('hidden border-b border-border bg-card-soft px-4 py-3 text-xs font-semibold text-secondary-foreground', ROW_GRID)}>
          <span>{columns.number}</span>
          <span>{columns.title}</span>
          <span>{columns.status}</span>
          <span>{columns.turn}</span>
          <span className="pe-5 text-end">{columns.when}</span>
        </div>
      )}
      <ul className="flex flex-col divide-y divide-border">
        {items.map((item) => (
          <li key={item.number} className={columns ? 'client-list-row' : undefined}>
            <Link
              href={ticketPath(item.number, 'client')}
              prefetch={false}
              className={cn(
                'group relative flex min-h-row flex-col gap-1 px-4 py-3 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                columns && ROW_GRID,
                columns && 'gap-2 py-4 motion-safe:transition-colors',
                item.turn?.mine && 'before:absolute before:inset-y-3 before:start-0 before:w-1 before:rounded-chip before:bg-primary',
              )}
            >
              <span className={cn('flex min-w-0 flex-col gap-1', columns && 'laptop:contents')}>
                <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-link tabular-nums">
                  <span className="wrap-anywhere">{formatTicketRef(item.number)}</span>
                  <span className={cn('ms-auto text-end font-normal text-muted-foreground', columns && 'laptop:hidden')}>{item.when}</span>
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="min-w-0 wrap-anywhere font-semibold group-hover:text-link group-focus-visible:text-link">{item.title}</span>
                  {columns && (
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {item.typeLabel}
                      {item.privateLabel && <span className="inline-flex items-center gap-1"><LockKeyhole aria-hidden className="size-meta-icon" />{item.privateLabel}</span>}
                    </span>
                  )}
                </span>
              </span>
              <span className={cn('flex flex-wrap items-center gap-2 text-sm text-muted-foreground', columns && 'laptop:contents')}>
                <span className="flex flex-wrap items-center gap-2">
                  <TicketStatusLabel status={item.status} label={item.statusLabel} />
                  {!columns && item.privateLabel && <span className="inline-flex items-center gap-1 text-xs"><LockKeyhole aria-hidden className="size-meta-icon" />{item.privateLabel}</span>}
                </span>
                {item.turn && (
                  <span className={cn('ms-auto flex min-w-0 flex-wrap items-center gap-x-1.5', columns && 'laptop:ms-0', columns && item.turn.mine && 'laptop:flex-col laptop:items-start')}>
                    {columns && !item.turn.mine && <Headphones aria-hidden className="size-4" />}
                    <span
                      data-turn={item.turn.mine ? 'client' : 'other'}
                      className={cn(item.turn.mine ? 'font-bold text-link' : 'text-secondary-foreground', !columns && item.turn.action && 'sr-only')}
                    >
                      {item.turn.label}
                    </span>
                    {item.turn.action && <span className={columns ? 'text-xs text-secondary-foreground' : 'text-sm font-semibold text-link'}>{item.turn.action}</span>}
                  </span>
                )}
                {columns && !item.turn && <span aria-hidden className="hidden laptop:block" />}
                {columns && (
                  <span className="ms-auto hidden text-end text-xs tabular-nums laptop:flex laptop:items-center laptop:gap-1">
                    {item.when}
                    <ChevronRight aria-hidden className="size-4 shrink-0 rtl:rotate-180" />
                  </span>
                )}
              </span>
              {/* Скелетона у страницы обращения нет: строка сама показывает, что обращение открывается (решение 0470). */}
              <LinkPending />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
