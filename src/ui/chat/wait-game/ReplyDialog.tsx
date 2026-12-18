import { ArrowDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { TezMark } from '@/ui/brand/TezMark';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { fillText, type WaitGameLabels } from './labels';
import type { GameMessage } from './offer';

export type ReplyDialogProps = {
  messages: readonly GameMessage[];
  first: number;
  count: number;
  labels: WaitGameLabels;
  locale: Locale;
  timeZone: string;
  replyFieldId: string;
  canResume: boolean;
  resume: () => void;
};

export function ReplyDialog({ messages, first, count, labels, locale, timeZone, replyFieldId, canResume, resume }: ReplyDialogProps) {
  const toReply = useRef<HTMLButtonElement>(null);
  useEffect(() => { toReply.current?.focus(); }, []);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  const [history, setHistory] = useState(first < 0);
  const start = history ? 0 : Math.max(0, first);
  const last = messages.at(-1)?.messageId;
  const previous = useRef(last);
  const jump = () => {
    const node = list.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    follow.current = true;
  };

  // Первое длинное сообщение читаем с начала. При поступлении новых следуем за концом,
  // только если читатель уже был внизу. Не двигаем саму страницу и не перехватываем фокус.
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    // Значок чата открывает конец переписки. По кнопке предыдущих сообщений показываем начало.
    if (history && previous.current === last) node.scrollTop = first < 0 ? node.scrollHeight : 0;
    if (previous.current !== last && follow.current) node.scrollTop = node.scrollHeight;
    previous.current = last;
    follow.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
  }, [last, history, first]);

  const badge = fillText(labels.newReplies, { n: count });
  return (
    <div role="alertdialog" aria-labelledby="wait-game-reply" aria-describedby={canResume ? 'wait-game-saved' : undefined}
      className="absolute inset-0 flex flex-col justify-center bg-background/50 p-2">
      <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto rounded-card border border-border bg-card p-3 shadow-card">
        <div className="@container flex shrink-0 items-center gap-2">
          <TezMark size={40} pose="virazh" className="hidden @2xs:inline-flex" />
          <div className="min-w-0 grow wrap-anywhere">
            <p id="wait-game-reply" className="text-sm font-semibold">{count === 1 ? labels.replyTitle : labels.thread}</p>
            {canResume && <p id="wait-game-saved" className="text-xs text-secondary-foreground">{labels.replyTez}</p>}
          </div>
          <button type="button" onClick={jump} aria-controls="wait-game-reply-text" title={labels.latest}
            aria-label={count ? badge + '. ' + labels.latest : labels.latest} data-game-new={count}
            className="flex min-h-control-small shrink-0 items-center gap-1 rounded-chip bg-primary px-2.5 text-xs font-semibold text-primary-foreground tabular-nums hover:brightness-95">
            {count > 0 && <span aria-live="polite" aria-atomic="true">{badge}</span>}
            <ArrowDown aria-hidden className="size-4" />
          </button>
        </div>
        <div id="wait-game-reply-text" ref={list} role="log" aria-label={labels.thread} tabIndex={0}
          onScroll={(event) => {
            const node = event.currentTarget;
            follow.current = node.scrollHeight - node.clientHeight - node.scrollTop <= 2;
          }}
          className="flex min-h-12 flex-col gap-2 overflow-y-auto overscroll-contain rounded-control bg-card-soft p-2 text-start text-sm">
          {start > 0 && (
            <button type="button" onClick={() => { setHistory(true); list.current?.focus({ preventScroll: true }); }}
              className="min-h-control-small max-w-full shrink-0 self-center rounded-chip border border-border bg-card px-3 text-xs font-semibold wrap-anywhere text-link hover:underline">
              {labels.earlier}
            </button>
          )}
          {messages.slice(start).map((message) => (
            <div key={message.messageId} data-game-author={message.mine ? 'me' : 'support'}
              className={cn('max-w-11/12 shrink-0 rounded-card px-3 py-2 wrap-anywhere', message.mine
                ? 'self-end rounded-ee-control bg-primary text-primary-foreground'
                : 'self-start rounded-es-control border border-border bg-card text-foreground')}>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                <span className={cn('font-semibold', !message.mine && 'text-link')}>{message.mine ? labels.you : labels.support}</span>
                <time className={cn('tabular-nums', !message.mine && 'text-secondary-foreground')} dateTime={message.createdOn}>
                  {formatTime(new Date(message.createdOn), locale, timeZone)}
                </time>
              </div>
              <p className="leading-relaxed whitespace-pre-wrap" dir="auto">{message.body.trim() || (message.mine ? labels.attachment : labels.replyText)}</p>
            </div>
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button ref={toReply} type="button" className="grow" size="small" aria-controls={replyFieldId}
            onClick={() => document.getElementById(replyFieldId)?.focus()}>{labels.toReply}</Button>
          <Button type="button" className="grow" size="small" variant="secondary" onClick={resume}>{canResume ? labels.resume : labels.allGames}</Button>
        </div>
      </div>
    </div>
  );
}
