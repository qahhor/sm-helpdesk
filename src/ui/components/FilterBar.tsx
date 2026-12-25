import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { buttonVariants } from './button-variants';
import { Card } from './card';
import { FilterLink } from './FilterLink';
import { SearchInput } from './SearchInput';
import { SubmitButton } from './SubmitButton';

// Образец "Панель отбора" (HDC2, У5; docs/design/hub-system.md): карточка над списком с видами, поиском, отборами,
// сбросом и числом найденного. Одна форма GET: отбор хранится в адресе, переживает возврат из карточки и работает без
// скриптов. Сброс и счёт показываются только при включённом отборе. Виды (views) это готовые отборы со счётом
// ("Все", "С ошибкой"); поля отбора (filters) стоят в той же форме. Простой список с одним поиском берёт SearchField.

export type FilterView = {
  key: string;
  href: string;
  label: string;
  count?: number;
  /** Счёт требует внимания (есть ошибки): выделяется цветом и насыщенностью, смысл несёт подпись вида. */
  alert?: boolean;
};

export function FilterBar({
  label,
  query,
  intro,
  name = 'find',
  id = 'list-q',
  submitLabel,
  keep = {},
  views,
  filters,
  reset,
  result,
  className,
}: {
  /** Подпись поля поиска и всей формы. */
  label: string;
  query: string;
  /** Пояснение списка над видами: одна строка или заголовок с текстом. */
  intro?: ReactNode;
  name?: string;
  id?: string;
  submitLabel: string;
  /** Параметры адреса, которые форма сохраняет (открытый вид, сортировка). Пустые не пишутся. */
  keep?: Record<string, string | undefined>;
  views?: { label: string; items: FilterView[]; current: string };
  /** Select и FilterPill с полями отбора. */
  filters?: ReactNode;
  /** Ссылка сброса: передаётся, когда отбор включён. */
  reset?: { href: string; label: string } | null;
  /** Готовая строка "Найдено 3" или "Ничего не найдено". Объявляется при смене отбора. */
  result?: string;
  className?: string;
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col gap-3 p-4', className)}>
      {intro}
      {views && (
        <nav className="flex flex-wrap gap-1" aria-label={views.label}>
          {views.items.map((view) => {
            const active = view.key === views.current;
            return (
              <FilterLink
                key={view.key}
                href={view.href}
                fieldId={id}
                param={name}
                data-view={view.key}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm focus-ring',
                  active ? 'bg-selected font-semibold text-selected-foreground' : 'font-medium hover:bg-accent',
                )}
              >
                {view.label}
                {view.count !== undefined && (
                  <span className={view.alert && view.count > 0 ? 'font-semibold tabular-nums text-destructive-on-bg' : 'tabular-nums'}>{view.count}</span>
                )}
              </FilterLink>
            );
          })}
        </nav>
      )}
      {/* Ключ по запросу: после сброса и возврата по истории поле показывает запрос из адреса. */}
      <form key={query} role="search" aria-label={label} method="get" className="flex min-w-0 flex-wrap items-center gap-2">
        {Object.entries(keep).map(([key, value]) => value && <input key={key} type="hidden" name={key} value={value} />)}
        <SearchInput id={id} name={name} label={label} defaultValue={query} live className="flex-1 basis-56" />
        {filters}
        <SubmitButton variant="secondary" className="h-field grow tablet:grow-0">
          {submitLabel}
        </SubmitButton>
        {reset && (
          <FilterLink href={reset.href} resetSearch className={buttonVariants({ variant: 'ghost' })}>
            {reset.label}
          </FilterLink>
        )}
        {result && (
          <p role="status" className="text-sm text-secondary-foreground">
            {result}
          </p>
        )}
      </form>
    </Card>
  );
}
