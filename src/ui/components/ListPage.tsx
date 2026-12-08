import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { Card } from './card';
import { type Breadcrumb, PageHeader } from './PageHeader';
import { SectionNav } from './SectionNav';

// Шаблон страницы списка рабочего места (образец "Список" Smartup Web 3.15, ТЗ 8.11, UX-S-13; план U1, решение 7;
// аудит 08.12.2026, Н-07 и раздел 4; решение 0303). Один порядок на все списки: путь и заголовок с основным
// действием, вкладки, сообщения, панель списка (поиск, отборы, "N из M"), карточки статусов, таблица или пустое
// состояние, страницы, служебное под списком. Слева может стоять колонка видов (очереди), справа панель рядом со списком
// (предпросмотр обращения). Шаблон отвечает только за порядок и отступы: таблицу, панель и страницы собирает страница
// из DataTable, ListToolbar, Pagination, StatusCounters и EmptyState.

/** Колонка раздела с подразделами (SectionNav) без содержимого: его подставляет ListPage. */
export type ListSectionNav = Omit<ComponentProps<typeof SectionNav>, 'children'>;

export function ListPage({
  sectionNav,
  title,
  breadcrumbs,
  breadcrumbsLabel,
  action,
  tabs,
  intro,
  notices,
  counters,
  toolbar,
  empty,
  pagination,
  footer,
  aside,
  preview,
  children,
  className,
}: {
  /** Раздел с подразделами (база знаний): путь и заголовок над колонкой, вкладки и список справа от неё. */
  sectionNav?: ListSectionNav;
  title: ReactNode;
  breadcrumbs?: Breadcrumb[];
  breadcrumbsLabel?: string;
  /** Основное действие списка ("Создать"). Одно на экран. */
  action?: ReactNode;
  /** Вкладки раздела (Tabs) под заголовком. */
  tabs?: ReactNode;
  /** Строка пояснения под заголовком. */
  intro?: ReactNode;
  /** Итог действия, предупреждения, плашка новых строк. */
  notices?: ReactNode;
  /** StatusCounters: карточки статусов со счётчиками. */
  counters?: ReactNode;
  /** ListToolbar или форма отбора с ним. */
  toolbar?: ReactNode;
  /** Пустое состояние (EmptyState). Задано: показывается в карточке вместо таблицы. */
  empty?: ReactNode;
  /** Pagination. */
  pagination?: ReactNode;
  /** Служебное под списком: сохранить отбор, создать запись. */
  footer?: ReactNode;
  /** Колонка слева от списка (виды и сохранённые списки очередей). */
  aside?: ReactNode;
  /** Панель справа от списка (предпросмотр выбранной строки). */
  preview?: ReactNode;
  /** Таблица списка (TableFrame с Table) и то, что стоит прямо над ней (панель массовых действий). */
  children?: ReactNode;
  className?: string;
}) {
  const body = (
    <>
      {tabs}
      {intro && <div className="text-secondary-foreground">{intro}</div>}
      <div className="flex flex-col gap-4 laptop:flex-row laptop:items-start">
        {aside}
        <div data-list-main="" className="flex min-w-0 flex-1 flex-col gap-3">
          {notices}
          {toolbar}
          {counters}
          {empty ? <Card>{empty}</Card> : children}
          {pagination}
          {footer}
        </div>
        {preview}
      </div>
    </>
  );
  return (
    <div data-list-page="" className={cn('flex flex-col gap-4', className)}>
      <PageHeader title={title} breadcrumbs={breadcrumbs} breadcrumbsLabel={breadcrumbsLabel} action={action} />
      {sectionNav ? <SectionNav {...sectionNav}>{body}</SectionNav> : body}
    </div>
  );
}
