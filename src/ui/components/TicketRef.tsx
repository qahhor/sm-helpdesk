import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { CopyButton } from './copy-button';

// Номер обращения в интерфейсе (FR-TK-05, UX-S-06; план U1, решение 7; решение 0298): SUP-1042 из одного места
// (src/lib/ticket-ref.ts), ссылкой на обращение в своей зоне и, по желанию, с кнопкой копирования. Текстом номер
// без ссылки берётся из formatTicketRef.

export function TicketRef({
  number,
  zone = 'agent',
  link = true,
  copy,
  className,
}: {
  number: number;
  /** Чей адрес: сотрудника (/agent/tickets/...) или клиента (/tickets/...). */
  zone?: 'agent' | 'client';
  link?: boolean;
  /** Подписи кнопки копирования; без них кнопки нет. */
  copy?: { label: string; copied: string };
  className?: string;
}) {
  const text = formatTicketRef(number);
  const ref = link ? (
    <Link href={ticketPath(number, zone)} className={cn('font-semibold whitespace-nowrap text-link underline-offset-2 hover:underline', className)}>
      {text}
    </Link>
  ) : (
    <span className={cn('font-semibold whitespace-nowrap', className)}>{text}</span>
  );
  if (!copy) return ref;
  return (
    <span className="inline-flex items-center gap-1">
      {ref}
      <CopyButton text={text} label={copy.label} copiedLabel={copy.copied} />
    </span>
  );
}
