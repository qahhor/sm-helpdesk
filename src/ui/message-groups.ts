// Группы сообщений в переписке (план GAP1, CR-7; решение 0524; идея Crisp): сообщения одного автора подряд с
// промежутком не больше 5 минут идут одним блоком. Подпись (кто и когда) видна у первого, у остальных только для
// экранного доступа; хвост пузыря у последнего, угол у стыка меньше. События и ответы Теза группу прерывают.

/** Наибольший промежуток между сообщениями одной группы, мс. */
export const GROUP_GAP_MS = 5 * 60 * 1000;

/** Место сообщения в группе: single - одно, first/middle/last - начало, середина и конец группы. */
export type GroupPosition = 'single' | 'first' | 'middle' | 'last';

/**
 * Места в группах по порядку ленты. author: ключ автора (одинаковый у одного автора) или null, если запись не
 * сообщение-пузырь или сообщение с пометкой, которую нельзя прятать (автоматический ответ, обновление проблемы).
 */
export function groupPositions(items: readonly { author: string | null; at: Date | string }[]): GroupPosition[] {
  const time = (value: Date | string) => (value instanceof Date ? value.getTime() : new Date(value).getTime());
  const joins = items.map((item, index) => {
    const previous = items[index - 1];
    return index > 0 && item.author !== null && previous!.author === item.author && time(item.at) - time(previous!.at) <= GROUP_GAP_MS && time(item.at) >= time(previous!.at);
  });
  return items.map((_, index) => {
    const withPrevious = joins[index]!;
    const withNext = joins[index + 1] ?? false;
    if (withPrevious && withNext) return 'middle';
    if (withPrevious) return 'last';
    if (withNext) return 'first';
    return 'single';
  });
}
