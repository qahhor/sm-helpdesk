'use client';

import { ArrowRight, Clock3, MessagesSquare } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Link, useLocale } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { TICKET_QUESTION_MAX, ticketQuestion } from '@/ui/kb/search-client';
import { chatHref } from './describe-href';
import { type SuggestLabels, Suggestions } from './tickets/new/Suggestions';

// Поле "Опишите проблему или вопрос" на главной кабинета (ТЗ 8.3; план U1, решение 10; решение 0302). Пока клиент
// печатает, блок "Похоже, это уже решали" показывает опубликованные решения и статьи справки: тот же поиск и та же
// сессия формы, что на странице нового обращения (suggestAction, только опубликованное для клиентов). "Сообщить о
// проблеме" ведёт к форме обращения с этим текстом (?q=, как из поиска по справке) и той же сессией (?s=): исход
// подсказки пишется в одну строку. Без скриптов форма уходит обычным переходом GET.

/** chat: подпись кнопки "Чат с поддержкой"; null, когда чат не включён организации (решение 0304): кнопки нет. */
export type DescribeLabels = { label: string; hint: string; example?: string; report: string; chat: string | null; suggest: SuggestLabels };

const noop = () => {};

export function DescribeBox({ sessionId, labels, note }: { sessionId: string; labels: DescribeLabels; note?: string | null }) {
  const locale = useLocale();
  const router = useRouter();
  const [text, setText] = useState('');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = ticketQuestion(text);
    router.push(q ? `/${locale}/tickets/new?${new URLSearchParams({ q, s: sessionId })}` : `/${locale}/tickets/new`);
  };

  return (
    <form action={`/${locale}/tickets/new`} method="get" onSubmit={submit} className="flex flex-col gap-3" data-testid="home-describe">
      <input type="hidden" name="s" value={sessionId} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="home-describe">{labels.label}</Label>
        <Textarea
          id="home-describe"
          name="q"
          rows={2}
          className="min-h-20 max-h-44"
          placeholder={labels.example}
          maxLength={TICKET_QUESTION_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-describedby="home-describe-hint"
        />
        <p id="home-describe-hint" className="text-sm text-muted-foreground">
          {labels.hint}
        </p>
      </div>
      {/* "Не помогло" здесь не нужно: форма обращения открывается кнопкой ниже. */}
      <Suggestions text={text} moduleId="" sessionId={sessionId} open labels={labels.suggest} onChange={noop} onNotHelped={noop} />
      <div className="flex flex-col gap-3 tablet:flex-row tablet:flex-wrap">
        <Button type="submit">{labels.report}<ArrowRight aria-hidden className="size-4" /></Button>
        {labels.chat !== null && (
          <Button asChild variant="secondary">
            {/* Описанное уходит в поле первого сообщения чата (HDT2, И20). */}
            <Link href={chatHref(text)}><MessagesSquare aria-hidden className="size-4" />{labels.chat}</Link>
          </Button>
        )}
      </div>
      {note && (
        <p className="flex items-start gap-2 border-t border-border pt-3 text-sm text-secondary-foreground" data-testid="off-hours">
          <Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden />
          {note}
        </p>
      )}
    </form>
  );
}
