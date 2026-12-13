// Кнопки тёмной панели, которых нет в кабинете клиента: группа разделов и значки рабочего места, пункты шапки
// справки. Вынесены из menu-trigger.ts, чтобы не попадать в скрипты кабинета клиента (бюджет 170 КБ, ТЗ 8.9).

import { CURRENT_BAR } from '@/ui/menu-trigger';

/** Кнопка группы разделов в верхней панели рабочего места: та же у лёгкой кнопки и у загруженного меню. */
export const SECTIONS_TRIGGER =
  'inline-flex h-control-small items-center gap-1 rounded-control px-3 text-sm font-medium outline-none ' +
  'hover:bg-header-foreground/10 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-header-foreground/10 ' +
  `${CURRENT_BAR} aria-[current]:after:-bottom-2`;

/** Пункт шапки открытой справки ("Справка", "Что нового"; план U2, шаг U2-5а): высота 44 px, черта у нижнего края шапки. */
export const READER_TAB =
  'inline-flex h-control-small items-center rounded-control px-3 text-sm font-medium text-header-foreground/80 outline-none ' +
  'hover:bg-header-foreground/10 hover:text-header-foreground focus-visible:ring-2 focus-visible:ring-ring ' +
  `aria-[current]:font-semibold aria-[current]:text-header-foreground ${CURRENT_BAR} aria-[current]:after:-bottom-1`;

/** Значок в тёмной панели рабочего места (поиск, настройки). */
export const HEADER_ICON =
  'inline-flex size-control shrink-0 items-center justify-center rounded-control outline-none hover:bg-header-foreground/10 ' +
  `focus-visible:ring-2 focus-visible:ring-ring ${CURRENT_BAR} aria-[current]:after:-bottom-1.5`;
