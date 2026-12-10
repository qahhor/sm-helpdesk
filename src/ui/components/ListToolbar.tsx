import type { ReactNode } from 'react';

// Панель над таблицей списка (образец "Список" Smartup Web, ТЗ 8.11, UX-S-13; решение 0298): основное действие
// ("Создать"), поиск, фильтры и счёт "N из M" в одной строке, на узком экране переносятся. Сами поля и кнопки
// передаёт страница: панель отвечает только за порядок и отступы. Одна основная кнопка на экран: action.

export function ListToolbar({
  action,
  search,
  filters,
  count,
}: {
  /** Основное действие списка, обычно "Создать". */
  action?: ReactNode;
  search?: ReactNode;
  filters?: ReactNode;
  /**
   * Готовая строка "50 из 240" (common.list.count). Объявляется при смене отбора. Может прийти позже панели: очередь
   * передаёт границу Suspense, строка встаёт вместе со списком (решение 0320).
   */
  count?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {action}
      {search && <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">{search}</div>}
      {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
      {count && (
        <p role="status" className="ms-auto text-sm tabular-nums text-secondary-foreground">
          {count}
        </p>
      )}
    </div>
  );
}
