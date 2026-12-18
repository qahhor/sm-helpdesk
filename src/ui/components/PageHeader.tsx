import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { PageTitle } from './typography';

export type Breadcrumb = { label: string; href?: string };

/**
 * Заголовок страницы рабочего места: путь от корня раздела, заголовок и одно основное действие (UX-S-07).
 * Путь по правилу навигации U1 "Группа / Раздел / Объект" (решение 0298): у группы верхней панели своей
 * страницы нет, поэтому отрезок без href показывается текстом. Последний отрезок отмечен как текущий.
 * action: основная кнопка и меню "Ещё" справа от заголовка (одна основная кнопка на экран). meta: строка под
 * заголовком (статус, приоритет, срок).
 */
export function PageHeader({
  title,
  breadcrumbs = [],
  breadcrumbsLabel,
  action,
  meta,
}: {
  /** Текст или разметка заголовка (номер обращения меткой и тема, решение 0300). */
  title: ReactNode;
  breadcrumbs?: Breadcrumb[];
  /** Подпись области пути для программ экранного доступа. Нужна, когда путь есть. */
  breadcrumbsLabel?: string;
  action?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {breadcrumbs.length > 0 && (
        <nav aria-label={breadcrumbsLabel}>
          <ol className="flex flex-wrap items-center gap-1 text-caption text-muted-foreground">
            {breadcrumbs.map((crumb, index) => (
              <li key={`${crumb.label}-${index}`} className="inline-flex min-w-0 items-center gap-1 wrap-anywhere">
                {index > 0 && <span aria-hidden="true">/</span>}
                {crumb.href ? (
                  <Link href={crumb.href} className="rounded-control text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    {crumb.label}
                  </Link>
                ) : index === breadcrumbs.length - 1 ? (
                  <span aria-current="page">{crumb.label}</span>
                ) : (
                  <span>{crumb.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      {/* Заголовок растёт от основы 8rem и переносится сам, кнопки не сжимаются (план TQ1, задача Б; решение 0390):
          место кнопок не зависит от длины темы и от того, загрузился ли шрифт. Раньше длинная тема после загрузки
          Montserrat выталкивала кнопки на новую строку и сдвигала страницу (CLS страницы обращения 0,57). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle className="min-w-0 flex-1 basis-32 wrap-anywhere">{title}</PageTitle>
        {action && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
      {meta && <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">{meta}</div>}
    </div>
  );
}
