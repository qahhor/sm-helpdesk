import { buttonVariants } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { SiteAnchor } from './SiteAddress';

/**
 * "Создать обращение" для посетителя открытой справки (план KB1, решение 6; находка P1-3 оценки 11.12.2026). Подпись
 * кнопки прежняя (кнопка не длиннее трёх слов), под ней строка, что для обращения нужен вход в кабинет: посетитель не
 * попадает на вход без предупреждения. Адрес строит signInTicketPath: вход с возвратом в форму обращения с вопросом.
 * Без хуков: компонент ставят и серверные страницы, и страница поиска в браузере.
 */
export function VisitorAsk({
  href,
  label,
  note,
  variant = 'secondary',
  newTab = false,
  className,
}: {
  href: string;
  label: string;
  /** Строка о входе под кнопкой; без неё, если строку уже показывает полоса Теза рядом. */
  note?: string;
  variant?: 'primary' | 'secondary';
  /** Поиск во встроенном окне сайта: вход и форма открываются в новой вкладке. */
  newTab?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-start gap-1', className)} data-testid="visitor-ask">
      {/* Вход и кабинет закрыты от поисковиков: ссылка из открытой справки с nofollow (план IMP2, решение 13). */}
      <SiteAnchor href={href} target={newTab ? '_blank' : undefined} rel={newTab ? 'nofollow noopener noreferrer' : 'nofollow'} className={buttonVariants({ variant })}>
        {label}
      </SiteAnchor>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
    </div>
  );
}
