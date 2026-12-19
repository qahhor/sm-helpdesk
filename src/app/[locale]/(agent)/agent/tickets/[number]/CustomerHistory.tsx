'use client';

import { ArrowLeft, ChevronRight, ExternalLink, History, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { Button, buttonVariants } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { SectionTitle } from '@/ui/components/typography';
import { historyAction } from './history-actions';

type Result = Awaited<ReturnType<typeof historyAction>>;
type Item = Extract<Result, { kind: 'list' }>['items'][number];
type Labels = Record<'older' | 'newer' | 'title' | 'scope' | 'back' | 'open' | 'loading' | 'empty' | 'error' | 'retry' | 'description' | 'messages' | 'earlier' | 'profile' | 'close', string>;

function Summary({ item }: { item: Item }) {
  return (
    <span className="flex min-w-0 flex-col gap-1 wrap-anywhere">
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-caption font-semibold tabular-nums text-muted-foreground">{formatTicketRef(item.number)}</span>
        <TicketStatusLabel status={item.status} label={item.label} />
      </span>
      <span className="font-semibold">{item.title}</span>
      <span className="flex flex-wrap gap-x-3 text-caption text-muted-foreground">
        <span>{item.date}</span>
        <span>{item.source}</span>
      </span>
    </span>
  );
}

export function CustomerHistory({ number, profile, name, labels }: { number: number; profile: string; name: string | null; labels: Labels }) {
  const [result, setResult] = useState<Result>();
  const [selected, setSelected] = useState<number>();
  const request = useRef(0);
  const [numbers, setNumbers] = useState<number[]>([]);
  const index = selected === undefined ? -1 : numbers.indexOf(selected);
  const [previous, setPrevious] = useState<number>();
  const back = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const profileLink = useRef<HTMLAnchorElement>(null);
  // За время чтения выбранная строка может выйти из пятёрки или стать недоступной.
  const focusItem = result?.kind === 'list' ? result.items.find((item) => item.number === previous) ?? result.items[0] : null;

  async function load(target?: number) {
    const id = ++request.current;
    setSelected(target);
    if (target !== undefined) setPrevious(target);
    setResult(undefined);
    const next = await historyAction(number, target).catch(() => null);
    if (id !== request.current) return;
    if (next?.kind === 'list') setNumbers(next.items.map((item) => item.number));
    setResult(next);
  }

  useEffect(() => {
    if (selected !== undefined && result === undefined) back.current?.focus();
    if (result?.kind === 'list') (row.current ?? profileLink.current)?.focus();
  }, [selected, result]);

  return (
    <Dialog onOpenChange={(open) => {
      if (open) void load();
      else {
        // Закрытое окно не хранит переписку. Запоздавший ответ не заменит результат следующего открытия.
        request.current++;
        setNumbers([]);
        setPrevious(undefined);
        setSelected(undefined);
        setResult(undefined);
      }
    }}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="small" className="mt-2 w-full justify-start">
          <History className="size-4" aria-hidden />
          {labels.title}
          <ChevronRight className="ms-auto size-4" aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={labels.close}
        className="gap-0 overflow-hidden p-0 text-sm"
        onKeyDown={(event) => {
          event.stopPropagation();
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') event.preventDefault();
        }}
      >
        <header className="shrink-0 border-b border-border ps-5 pe-16">
          {selected !== undefined ? (
            <div className="flex items-center gap-3 py-3">
              <Button ref={back} size="small" variant="ghost" className="-ms-3 text-link" onClick={() => void load()}>
                <ArrowLeft className="size-4" aria-hidden />{labels.back}
              </Button>
              <DialogTitle className="min-w-0 truncate text-sm">
                <span className="sr-only">{labels.title} </span>{name}
              </DialogTitle>
              <DialogDescription className="sr-only">{labels.scope}</DialogDescription>
            </div>
          ) : (
            <div className="py-4">
              <DialogTitle className="flex flex-wrap items-baseline gap-x-3">
                {labels.title}
                <span className="max-w-full truncate text-sm font-medium text-muted-foreground">{name}</span>
              </DialogTitle>
              <DialogDescription className="mt-1 line-clamp-3 wrap-anywhere">{labels.scope}</DialogDescription>
            </div>
          )}
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain" key={selected ?? 'list'}>
          {result === undefined ? (
            <p role="status" className="flex items-center justify-center gap-2 p-8 text-muted-foreground">
              <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />{labels.loading}
            </p>
          ) : result === null ? (
            <div className="flex flex-col items-center gap-3 p-6 text-center">
              <p role="alert">{labels.error}</p>
              <Button variant="secondary" onClick={() => void load(selected)}>{labels.retry}</Button>
            </div>
          ) : result.kind === 'list' ? (
            result.items.length === 0 ? <p role="status" className="p-6 text-muted-foreground">{labels.empty}</p> : (
              <ul className="divide-y divide-border">
                {result.items.map((item) => (
                  <li key={item.number}>
                    <button
                      ref={item === focusItem ? row : undefined}
                      type="button"
                      className="flex w-full items-center justify-between gap-3 px-5 py-3 text-start outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={() => void load(item.number)}
                    >
                      <Summary item={item} />
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <article className="flex flex-col gap-4 p-5 wrap-anywhere">
              {numbers.length > 1 && index >= 0 && (
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Button variant="ghost" size="small" disabled={index === numbers.length - 1} onClick={() => void load(numbers[index + 1])}>
                    <ArrowLeft className="size-4" aria-hidden />{labels.older}
                  </Button>
                  <span className="text-caption text-muted-foreground" role="status">{index + 1} / {numbers.length}</span>
                  <Button variant="ghost" size="small" disabled={index === 0} onClick={() => void load(numbers[index - 1])}>
                    {labels.newer}<ChevronRight className="size-4" aria-hidden />
                  </Button>
                </div>
              )}
              <SectionTitle as="h3" className="font-normal"><Summary item={result.item} /></SectionTitle>
              <div className="flex flex-col gap-1">
                <h4 className="font-semibold">{labels.description}</h4>
                {result.description}
              </div>
              {result.messages.length > 0 && (
                <section className="flex flex-col gap-3 border-t border-border pt-4">
                  <h4 className="font-semibold">{labels.messages}</h4>
                  {result.hasEarlier && <p className="text-caption text-muted-foreground">{labels.earlier}</p>}
                  {result.messages.map((message, index) => (
                    <div key={index} className={message.fromClient ? 'rounded-control bg-card-soft p-3' : 'px-3'}>
                      <p className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-semibold">{message.author}</span>
                        <span className="text-caption text-muted-foreground">{message.date}</span>
                      </p>
                      {message.body}
                    </div>
                  ))}
                </section>
              )}
            </article>
          )}
        </div>
        <footer className="flex shrink-0 justify-end border-t border-border px-5 py-3">
          <Link
            ref={profileLink}
            className={buttonVariants({ variant: result?.kind === 'detail' ? 'primary' : 'secondary', size: 'small', className: 'max-w-full whitespace-normal' })}
            href={result?.kind === 'detail' ? ticketPath(result.item.number) : profile}
            prefetch={false}
            target="_blank"
            rel="noopener noreferrer"
          >
            {result?.kind === 'detail' ? labels.open : labels.profile}
            <ExternalLink className="size-4" aria-hidden />
          </Link>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
