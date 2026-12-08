import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { type Breadcrumb, PageHeader } from './PageHeader';

// Шаблон карточки объекта рабочего места (образец "Карточка" ТЗ 8.11; план U1, решение 7; аудит 08.12.2026, Н-16 и
// раздел 4; решение 0306): путь "Группа / Раздел / Объект", шапка с названием, метками и действиями, вкладки Tabs
// под шапкой, ниже основная колонка (две трети на ноутбуке) и правая колонка сведений (InfoList в SectionCard).
// Ниже ноутбука колонки идут одна под другой: сначала содержимое, потом сведения. Шаблон отвечает только за порядок и
// отступы: вкладки, сведения и блоки собирает страница. Левой колонки у карточки нет (правило навигации U1).

export function RecordPage({
  title,
  breadcrumbs,
  breadcrumbsLabel,
  labels,
  action,
  tabs,
  notices,
  aside,
  asideLabel,
  testId,
  className,
  children,
}: {
  /** Название объекта: номер и тема, имя организации. */
  title: ReactNode;
  breadcrumbs?: Breadcrumb[];
  breadcrumbsLabel?: string;
  /** Метки под названием: статус, видимость клиентам, приоритет. */
  labels?: ReactNode;
  /** Действия шапки: одна основная кнопка и вторичные. */
  action?: ReactNode;
  /** Вкладки объекта (Tabs). */
  tabs?: ReactNode;
  /** Итог действия, ошибки, подтверждения над содержимым основной колонки. */
  notices?: ReactNode;
  /** Правая колонка сведений. Не задана: основная колонка на всю ширину. */
  aside?: ReactNode;
  /** Подпись правой колонки для программ экранного доступа. */
  asideLabel?: string;
  /** data-testid сетки колонок (браузерные тесты карточек). */
  testId?: string;
  className?: string;
  /** Основная колонка: содержимое открытой вкладки. */
  children?: ReactNode;
}) {
  const hasAside = aside !== undefined && aside !== null && aside !== false;
  return (
    <div data-record-page="" className={cn('flex flex-col gap-4', className)}>
      <PageHeader title={title} breadcrumbs={breadcrumbs} breadcrumbsLabel={breadcrumbsLabel} action={action} meta={labels} />
      {tabs}
      <div data-testid={testId} className={cn('grid grid-cols-1 items-start gap-4', hasAside && 'laptop:grid-cols-3')}>
        {/* min-w-0 у обеих колонок: иначе колонка сетки берёт ширину широкой таблицы (решение 0126). */}
        <div data-record-main="" className={cn('flex min-w-0 flex-col gap-4', hasAside && 'laptop:col-span-2')}>
          {notices}
          {children}
        </div>
        {hasAside && (
          <aside data-record-aside="" aria-label={asideLabel} className="flex min-w-0 flex-col gap-4">
            {aside}
          </aside>
        )}
      </div>
    </div>
  );
}
