import { cn } from '@/ui/cn';

// Вид колонки очередей рабочего места по холсту "4 · Рабочее место" (метка М1; план U2, шаг U2-5л): от 1024 px
// колонка 208 px на ноутбуке и 240 px на широком экране, пункты 40 px, текущая очередь на подложке выбора; ниже 1024 строка чипов с прокруткой
// вбок, как на доске 1024 холста.

export const QUEUE_NAV = 'flex min-w-0 flex-col gap-4 laptop:w-60 laptop:shrink-0 laptop:rounded-card laptop:bg-card laptop:p-3 laptop:shadow-hairline laptop:max-wide:w-52 laptop:max-wide:p-2';

/** Список очередей: строка чипов с прокруткой ниже 1024 px, столбец от 1024 px. relative держит скрытую подсказку
 * благодарностей (sr-only, absolute) внутри прокрутки: иначе на телефоне она раздвигает страницу вбок. */
export const QUEUE_LIST = 'relative flex gap-1.5 overflow-x-auto pb-0.5 laptop:flex-col laptop:gap-0.5 laptop:overflow-visible laptop:pb-0';

export function queueLink(active: boolean): string {
  return cn(
    'group flex min-h-control-small shrink-0 items-center justify-between gap-3 whitespace-nowrap rounded-chip px-3 text-sm outline-none',
    'motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring laptop:min-h-10 laptop:rounded-control laptop:whitespace-normal',
    active
      ? 'bg-selected font-semibold text-selected-foreground'
      : 'bg-card text-secondary-foreground shadow-hairline hover:bg-card-soft hover:text-foreground laptop:bg-transparent laptop:shadow-none',
  );
}
