'use client';

import { ArrowDown } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

/** Следуем за перепиской, пока читатель не прокрутил её к предыдущим сообщениям. */
export function ChatHistory({ label, latest, fresh, children }: {
  label: string; latest: string; fresh: string; children: ReactNode;
}) {
  const log = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [pausedAt, setPausedAt] = useState<string | null>(null);
  const paused = pausedAt !== null;
  useLayoutEffect(() => {
    const pane = log.current;
    if (!pane || !content.current || paused) return;
    const follow = () => { pane.scrollTop = pane.scrollHeight; };
    follow();
    // Высота меняется при появлении вложения или ответа и после поворота телефона.
    const observer = new ResizeObserver(follow);
    observer.observe(content.current);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [latest, paused]);
  return (
    <>
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        data-chat-history=""
        ref={log}
        onScroll={(event) => {
          const pane = event.currentTarget;
          const atEnd = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 24;
          setPausedAt((key) => atEnd ? null : key ?? latest);
        }}
        className="max-h-chat-log min-w-0 overflow-y-auto rounded-b-card outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring print:max-h-none print:overflow-visible"
      >
        <div ref={content}>{children}</div>
      </div>
      {paused && pausedAt !== latest && (
        <div className="border-t border-border px-3 text-center" role="status">
          <button type="button" className="inline-flex min-h-control items-center gap-2 rounded-control text-sm font-semibold text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setPausedAt(null);
              log.current?.focus({ preventScroll: true });
            }}>
            {fresh}<ArrowDown aria-hidden className="size-4" />
          </button>
        </div>
      )}
    </>
  );
}
