// Вид кнопок меню в шапке. Один и тот же у лёгкой кнопки первого экрана и у кнопки
// загруженного меню: при подмене одной на другую страница не меняется.

export const LABELLED_TRIGGER =
  'inline-flex min-h-control min-w-control items-center justify-center gap-2 rounded-control px-3 text-sm font-medium outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-ring';

export const ICON_TRIGGER =
  'inline-flex size-control items-center justify-center rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Кнопка группы разделов в верхней панели рабочего места: та же у лёгкой кнопки и у загруженного меню. */
export const SECTIONS_TRIGGER =
  'inline-flex h-control-small items-center gap-1 rounded-control px-3 text-sm font-medium outline-none ' +
  'hover:bg-header-foreground/10 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-header-foreground/10';
