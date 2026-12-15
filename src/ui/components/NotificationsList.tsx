import { BookOpen, CircleDot, Clock, Lightbulb, type LucideIcon, MessageSquare, Settings } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { SectionTitle } from '@/ui/components/typography';

// Список уведомлений (FR-NT-03, решение 5 вехи M4) для кабинета клиента и рабочего места. Тексты уже переведены
// на сервере. Строка - обычная ссылка на /notifications/[id] (план HDN1, часть В): отметка прочтения и переход ставятся
// на сервере, ссылка открывается в новой вкладке и работает без JavaScript. Ссылка не Link из next: Link заранее
// загружает адрес, а загрузка адреса отмечает уведомление прочитанным.

export type NoticeIconKey = 'reply' | 'status' | 'idea' | 'time' | 'kb' | 'system';
export type NoticeDayKey = 'today' | 'yesterday' | 'earlier';

/**
 * detail: тема обращения второй строкой (проверка интерфейса, U16): по одному номеру обращение не узнать.
 * more: свёрнутые однотипные непрочитанные этого обращения ("Ещё новых по обращению: 2").
 */
export type NotificationItem = {
  id: string;
  href: string;
  icon: NoticeIconKey;
  day: NoticeDayKey;
  text: string;
  detail?: string | null;
  more?: string | null;
  time: string;
  unread: boolean;
};

const ICONS: Record<NoticeIconKey, LucideIcon> = { reply: MessageSquare, status: CircleDot, idea: Lightbulb, time: Clock, kb: BookOpen, system: Settings };
const DAYS: NoticeDayKey[] = ['today', 'yesterday', 'earlier'];

export function NotificationsList({
  items,
  labels,
  markAll,
  moreHref,
  unread = false,
}: {
  items: NotificationItem[];
  labels: { empty: string; emptyText: string; markAll: string; unread: string; more: string; days: Record<NoticeDayKey, string> };
  markAll: (formData: FormData) => Promise<void>;
  moreHref: string | null;
  /** Открыт отбор "Непрочитанные": "Прочитать все" его не сбрасывает (решение 0389). */
  unread?: boolean;
}) {
  if (items.length === 0) return <EmptyState title={labels.empty} text={labels.emptyText} />;
  return (
    <div className="flex flex-col gap-4">
      {items.some((item) => item.unread) && (
        <form action={markAll} className="self-end">
          {unread && <input type="hidden" name="show" value="unread" />}
          <Button type="submit" variant="secondary">
            {labels.markAll}
          </Button>
        </form>
      )}
      {DAYS.map((day) => {
        const list = items.filter((item) => item.day === day);
        if (list.length === 0) return null;
        return (
          <section key={day} aria-labelledby={`notices-${day}`} data-notices-day={day} className="flex flex-col gap-2">
            <SectionTitle id={`notices-${day}`} size="sub" className="text-secondary-foreground">
              {labels.days[day]}
            </SectionTitle>
            <Card>
              <CardContent className="p-0">
                <ul className="divide-y divide-border">
                  {list.map((item) => {
                    const Icon = ICONS[item.icon];
                    return (
                      <li key={item.id}>
                        <a
                          href={item.href}
                          data-notification={item.id}
                          data-notice-icon={item.icon}
                          className="flex w-full items-start gap-3 px-4 py-3 text-start text-foreground no-underline outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-chip bg-card-soft text-secondary-foreground">
                            <Icon className="size-5" aria-hidden />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className={item.unread ? 'font-semibold' : undefined}>{item.text}</span>
                            {item.detail && (
                              <span className="wrap-anywhere" data-notification-detail>
                                {item.detail}
                              </span>
                            )}
                            {item.more && (
                              <span className="text-sm font-semibold text-link" data-notification-more>
                                {item.more}
                              </span>
                            )}
                            <span className="text-sm text-secondary-foreground">{item.time}</span>
                          </span>
                          {item.unread && <span className="rounded-chip bg-primary px-2 text-xs font-bold text-primary-foreground">{labels.unread}</span>}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          </section>
        );
      })}
      {moreHref && (
        <a href={moreHref} className="inline-flex min-h-11 items-center self-center text-link underline">
          {labels.more}
        </a>
      )}
    </div>
  );
}
