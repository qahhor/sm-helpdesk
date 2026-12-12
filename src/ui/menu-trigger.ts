// Вид кнопок меню в шапке. Один и тот же у лёгкой кнопки первого экрана и у кнопки
// загруженного меню: при подмене одной на другую страница не меняется.

export const LABELLED_TRIGGER =
  'inline-flex min-h-control min-w-control items-center justify-center gap-2 rounded-control px-3 text-sm font-medium outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-ring';

export const ICON_TRIGGER =
  'inline-flex size-control items-center justify-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Отметка текущей группы или раздела в тёмной панели (план U1, решение 1; решение 0299): полоса у нижнего края панели,
 * как в Smartup Web. С редакции Smartup Web 11.11.2026 полоса 3 px зелёного бренда со скруглением сверху (план U2, шаг U2-1). Ставится по aria-current: отметка видна и слышна, а не
 * только цветом. Кнопка стоит посередине панели высотой header, поэтому полоса опущена до края панели: на 8 px у
 * кнопки группы (control-small) и на 6 px у значка (control).
 */
const CURRENT_BAR =
  'relative aria-[current]:after:absolute aria-[current]:after:inset-x-2 aria-[current]:after:h-0.75 ' +
  'aria-[current]:after:rounded-t-chip aria-[current]:after:bg-nav-active';

/** Кнопка группы разделов в верхней панели рабочего места: та же у лёгкой кнопки и у загруженного меню. */
export const SECTIONS_TRIGGER =
  'inline-flex h-control-small items-center gap-1 rounded-control px-3 text-sm font-medium outline-none ' +
  'hover:bg-header-foreground/10 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-header-foreground/10 ' +
  `${CURRENT_BAR} aria-[current]:after:-bottom-2`;

/**
 * Группа разделов ссылкой в верхней панели рабочего места от 1024 px (план U2, шаг U2-3; решение 0352): как в прототипе
 * Smartup Web, текущая группа белая и полужирная с зелёной полосой, остальные приглушены.
 */
export const GROUP_TAB =
  'inline-flex h-control-small items-center rounded-control px-3 text-sm font-medium text-header-foreground/80 outline-none ' +
  'hover:bg-header-foreground/10 hover:text-header-foreground focus-visible:ring-2 focus-visible:ring-ring ' +
  `aria-[current]:font-semibold aria-[current]:text-header-foreground ${CURRENT_BAR} aria-[current]:after:-bottom-2`;

/** Пункт шапки открытой справки ("Справка", "Что нового"; план U2, шаг U2-5а): высота 44 px, черта у нижнего края шапки. */
export const READER_TAB =
  'inline-flex h-control-small items-center rounded-control px-3 text-sm font-medium text-header-foreground/80 outline-none ' +
  'hover:bg-header-foreground/10 hover:text-header-foreground focus-visible:ring-2 focus-visible:ring-ring ' +
  `aria-[current]:font-semibold aria-[current]:text-header-foreground ${CURRENT_BAR} aria-[current]:after:-bottom-1`;

/** Значок в тёмной панели рабочего места (поиск, настройки). */
export const HEADER_ICON =
  'inline-flex size-control shrink-0 items-center justify-center rounded-control outline-none hover:bg-header-foreground/10 ' +
  `focus-visible:ring-2 focus-visible:ring-ring ${CURRENT_BAR} aria-[current]:after:-bottom-1.5`;
