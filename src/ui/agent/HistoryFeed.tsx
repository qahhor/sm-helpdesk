import type { ReactNode } from 'react';
import { ChannelIcon } from './ChannelIcon';

// Лента истории клиента (веха C7, CH-07): обращения и звонки одним списком по времени. Компонент только раскладывает
// готовые строки: тексты, ссылки и время собирает страница. Список, а не таблица: у обращения и звонка разные поля, и
// на ширине телефона строки переносятся без горизонтальной прокрутки.

export type HistoryFeedItem = {
  key: string;
  /** Вид для значка: источник обращения или call, missed. */
  icon: string;
  /** Вид записи для тестов и стилей: ticket или call. */
  kind: 'ticket' | 'call';
  when: string;
  title: ReactNode;
  /** Вторая строка: канал, статус, человек. */
  meta: ReactNode;
};

export function HistoryFeed({ items, label }: { items: HistoryFeedItem[]; label: string }) {
  return (
    <ol aria-label={label} className="flex flex-col" data-history-feed="">
      {items.map((item) => (
        <li key={item.key} className="flex gap-3 border-b border-border py-3 last:border-b-0" data-feed-kind={item.kind}>
          <ChannelIcon kind={item.icon} className="mt-0.5" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="min-w-0 text-sm font-medium wrap-anywhere">{item.title}</p>
              <p className="text-xs whitespace-nowrap text-muted-foreground">{item.when}</p>
            </div>
            <p className="text-xs text-secondary-foreground wrap-anywhere">{item.meta}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
