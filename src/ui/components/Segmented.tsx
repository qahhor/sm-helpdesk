import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';

// Переключатель видов одного содержимого (ws-seg Smartup Web 11.11.2026; план U2, шаг U2-1): "Smartup Web" или
// "Мобильное приложение", "Список" или "Доска". Активный вид залит цветом текста, буквы цветом карточки. Ссылки с aria-current работают без
// скриптов и с клавиатуры, как Tabs. Вкладки объекта остаются Tabs, быстрые фильтры списка FilterChips.

export type SegmentedItem = {
  key: string;
  href: string;
  label: string;
  active?: boolean;
};

export function Segmented({ label, items, className, soft }: { label: string; items: SegmentedItem[]; className?: string; soft?: boolean }) {
  // Один вид ничего не переключает.
  if (items.length < 2) return null;
  return (
    <nav
      aria-label={label}
      className={cn('inline-flex max-w-full gap-0.5 overflow-x-auto rounded-control p-0.75', soft ? 'bg-card-soft ring-1 ring-inset ring-border' : 'bg-card ring-1 ring-input ring-inset', className)}
    >
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-control-small shrink-0 items-center rounded-control px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
            soft && 'focus-visible:ring-inset',
            item.active
              ? soft ? 'bg-selected text-selected-foreground shadow-primary-ring' : 'bg-foreground text-card'
              : 'text-secondary-foreground hover:bg-card-soft hover:text-foreground',
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
