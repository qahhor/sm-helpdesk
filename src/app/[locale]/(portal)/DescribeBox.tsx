'use client';

import { ArrowRight, Clock3, MessagesSquare, Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { Link, useLocale } from '@/i18n/navigation';
import { helpSearchPath } from '@/modules/hdk/api/search-paths';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { KB_QUERY_MAX, KB_QUERY_MIN, TICKET_QUESTION_MAX, ticketQuestion } from '@/ui/kb/search-client';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { chatHref } from './describe-href';
import { type SuggestFeedback, type SuggestLabels, Suggestions } from './tickets/new/Suggestions';

// Главная (ТЗ 8.3, решения 0302 и 0304). Поиск и обращение работают обычным GET до загрузки скриптов.
// Сессия подсказки передаётся в форму обращения, текст в чат только подставляется.
export type DescribeLabels = {
  label: string;
  hint: string;
  example?: string;
  search: string;
  clear: string;
  short: string;
  long: string;
  contact: string;
  report: string;
  chat: string | null;
  suggest: SuggestLabels;
  feedback: SuggestFeedback;
};

const noop = () => {};

export function DescribeBox({ sessionId, labels, note, topics }: {
  sessionId: string;
  labels: DescribeLabels;
  note?: string | null;
  topics?: ReactNode;
}) {
  const locale = useLocale();
  const router = useRouter();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLButtonElement>(null);
  useTypedBeforeHydration(field, true, setText);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = ticketQuestion(field.current?.value ?? text);
    if ((event.nativeEvent as SubmitEvent).submitter === search.current) {
      if (q.length < KB_QUERY_MIN || q.length > KB_QUERY_MAX) {
        setError(q.length < KB_QUERY_MIN ? labels.short : labels.long);
        field.current?.focus();
        return;
      }
      router.push(helpSearchPath(locale, q));
      return;
    }
    router.push(q ? `/${locale}/tickets/new?${new URLSearchParams({ q, s: sessionId })}` : `/${locale}/tickets/new`);
  };

  return (
    <form action={`/${locale}/tickets/new`} method="get" onSubmit={submit} className="flex min-w-0 flex-col" data-testid="home-describe">
      <input type="hidden" name="s" value={sessionId} />
      <div className="flex min-w-0 flex-col gap-2 px-4 pb-4 tablet:px-6 tablet:pb-5">
        <Label htmlFor="home-describe" className="font-semibold">{labels.label}</Label>
        <div className="flex items-center gap-1 rounded-control border border-input bg-card p-1 shadow-field motion-safe:transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 has-aria-invalid:border-destructive">
          <Textarea
            ref={field}
            id="home-describe"
            name="q"
            rows={1}
            className="min-h-control max-h-44 flex-1 resize-none border-0 px-2 py-2.5 shadow-none focus-visible:ring-0"
            placeholder={labels.example}
            maxLength={TICKET_QUESTION_MAX}
            enterKeyHint="search"
            value={text}
            onChange={(event) => { setText(event.target.value); setError(''); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!event.repeat) search.current?.click();
              }
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'home-error' : 'home-describe-hint'}
          />
          {text && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={labels.clear}
              title={labels.clear}
              onClick={() => { setText(''); setError(''); field.current?.focus(); }}
            >
              <X aria-hidden className="size-4" />
            </Button>
          )}
          <Button
            ref={search}
            type="submit"
            formAction={helpSearchPath(locale)}
            title={labels.search}
            variant="ghost"
            className="bg-selected px-3 text-selected-foreground hover:bg-selected hover:shadow-primary-ring tablet:px-4"
          >
            <Search aria-hidden className="size-5" />
            <span className="max-tablet:sr-only">{labels.search}</span>
          </Button>
        </div>
        {error && <p role="alert" id="home-error" className="text-sm text-destructive-on-bg">{error}</p>}
        <p id="home-describe-hint" className={text.trim() || error ? 'sr-only' : 'text-sm text-secondary-foreground'}>{labels.hint}</p>
        {!text.trim() && !error && topics}
        <Suggestions text={text} moduleId="" sessionId={sessionId} open labels={labels.suggest} feedback={error ? undefined : labels.feedback} onChange={noop} onNotHelped={noop} />
      </div>
      <div className="flex flex-col gap-3 border-t border-border px-4 py-4 tablet:px-6 tablet:py-5">
        <h2 className="font-semibold">{labels.contact}</h2>
        <div className="flex flex-col gap-2 tablet:flex-row tablet:flex-wrap tablet:gap-3">
          <Button type="submit" className="h-auto min-h-control whitespace-normal py-2">{labels.report}<ArrowRight aria-hidden className="size-4 shrink-0" /></Button>
          {labels.chat !== null && (
            <Button asChild variant="secondary" className="h-auto min-h-control whitespace-normal py-2">
              <Link href={chatHref(text)}><MessagesSquare aria-hidden className="size-4 shrink-0" />{labels.chat}</Link>
            </Button>
          )}
        </div>
        {note && (
          <p className="flex items-start gap-2 text-sm text-secondary-foreground" data-testid="off-hours">
            <Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden />
            {note}
          </p>
        )}
      </div>
    </form>
  );
}
