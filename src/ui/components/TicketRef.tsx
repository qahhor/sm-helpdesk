import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { CopyButton } from './copy-button';
import type { TextLinkVariant } from './TextLink';

// Номер обращения в интерфейсе (FR-TK-05, UX-S-06; план U1, решение 7; решение 0298): SUP-1042 из одного места
// (src/lib/ticket-ref.ts), ссылкой на обращение в своей зоне и, по желанию, с кнопкой копирования. Текстом номер
// без ссылки берётся из formatTicketRef. Виды ссылки как у TextLink: отдельно (строка таблицы, список) подчёркивается при
// наведении, внутри текста ("SUP-1042 тема", перечисление через запятую) подчёркнут всегда, иначе его видно только по
// цвету (WCAG 1.4.1, axe link-in-text-block).

export function TicketRef({
  number,
  zone = 'agent',
  link = true,
  variant = 'standalone',
  copy,
  href,
  attrs,
  className,
}: {
  number: number;
  /** Чей адрес: сотрудника (/agent/tickets/...) или клиента (/tickets/...). */
  zone?: 'agent' | 'client';
  link?: boolean;
  /** inline: номер стоит в строке с текстом и подчёркнут всегда; standalone: отдельно, подчёркивается при наведении. */
  variant?: TextLinkVariant;
  /** Подписи кнопки копирования; без них кнопки нет. */
  copy?: { label: string; copied: string };
  /** Свой адрес вместо обычного: строка очереди ведёт в обращение с контекстом очереди (решение 0303). */
  href?: string;
  /** Атрибуты data-* ссылки (строка очереди: data-row-link, data-preview, data-open). */
  attrs?: Record<`data-${string}`, string | undefined>;
  className?: string;
}) {
  const text = formatTicketRef(number);
  const ref = link ? (
    <Link href={href ?? ticketPath(number, zone)} {...attrs} className={cn('font-semibold whitespace-nowrap text-link underline-offset-2', variant === 'inline' ? 'underline' : 'hover:underline', className)}>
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
