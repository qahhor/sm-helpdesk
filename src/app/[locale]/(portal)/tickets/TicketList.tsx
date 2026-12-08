import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Строки списка обращений: номер, тема, статус словами и время изменения. Используется списком и главной.

export type TicketListItem = { number: number; title: string; status: string; statusLabel: string; when: string; privateLabel: string | null };

export function TicketList({ items }: { items: TicketListItem[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {items.map((item) => (
        <li key={item.number}>
          <Link href={ticketPath(item.number, 'client')} className="flex min-h-row flex-col gap-1 px-4 py-3 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0 text-sm font-semibold text-secondary-foreground">{formatTicketRef(item.number)}</span>
              <span className="min-w-0 break-words font-medium">{item.title}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <TicketStatusLabel status={item.status} label={item.statusLabel} />
              {item.privateLabel && <span>{item.privateLabel}</span>}
              <span>{item.when}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
