'use client';

import { useId, useState } from 'react';
import type { Locale } from '@/i18n/locales';
import { COMMENT_BODY_MAX } from '@/modules/hdk/api/constants';
import { Button } from '@/ui/components/button';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { COMMENT_LINK_REL, commentParts } from './comment-text';
import { useAnnounce } from './LiveStatus';
import { SectionTitle } from '@/ui/components/typography';

// Комментарии клиентов к статье в кабинете (веха K3, задача В2; KB-04, KB-60, K-T9; решение 0232). Только для
// вошедшего клиента: на открытой странице компонента нет. Чужой комментарий показан после модерации, с именем автора
// без организации; свой виден автору и до решения, с пометкой состояния. Текст комментария это простой текст: React
// выводит его как текст, ссылками становятся только адреса https (comment-text.ts) с rel из K-T9.

export type CommentItem = {
  id: string;
  body: string;
  /** Имя автора без организации; null у обезличенного автора. */
  authorName: string | null;
  /** Время для показа, уже на языке и в поясе страницы, и машинное время ISO. */
  createdLabel: string;
  createdIso: string;
  mine: boolean;
  status: 'pending' | 'published' | 'rejected';
  rejectReason: string | null;
};

export type AddCommentResult = { ok: true; item: CommentItem } | { ok: false; code: 'invalid' | 'limited' | 'not_found' | 'failed' };
/** Серверное действие кабинета: комментарий под актором клиента, в состоянии "ждёт проверки". */
export type AddCommentAction = (input: { number: number; locale: Locale; body: string }) => Promise<AddCommentResult>;

export type CommentsLabels = {
  title: string;
  intro: string;
  empty: string;
  label: string;
  hint: string;
  send: string;
  sent: string;
  pending: string;
  rejected: string;
  /** Шаблон с местом {reason}. */
  rejectedReason: string;
  mine: string;
  anonymous: string;
  errors: Record<'invalid' | 'limited' | 'not_found' | 'failed', string>;
};

/** Текст комментария: строки и адреса https, остальное как есть. */
export function CommentBody({ body }: { body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {commentParts(body).map((part, index) =>
        'href' in part ? (
          <a key={index} href={part.href} rel={COMMENT_LINK_REL} target="_blank" className="text-link underline underline-offset-2">
            {part.href}
          </a>
        ) : (
          part.text
        ),
      )}
    </p>
  );
}

export function Comments({
  number,
  locale,
  items,
  action,
  labels,
}: {
  /** Номер статьи. */
  number: number;
  /** Язык показанной копии: комментарии ведутся по языкам. */
  locale: Locale;
  /** Комментарии, которые отдал articleComments: опубликованные и свои. */
  items: readonly CommentItem[];
  action: AddCommentAction;
  labels: CommentsLabels;
}) {
  const id = useId();
  const [added, setAdded] = useState<CommentItem[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<keyof CommentsLabels['errors'] | null>(null);
  // Общая живая область страницы статьи (LiveStatus): итог отправки объявляется там (находка U-M1).
  const announce = useAnnounce();
  const all = [...items, ...added.filter((item) => !items.some((known) => known.id === item.id))];

  const submit = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setSent(false);
    const result = await action({ number, locale, body: text }).catch((): AddCommentResult => ({ ok: false, code: 'failed' }));
    setBusy(false);
    if (!result.ok) {
      setError(result.code);
      return;
    }
    setAdded((list) => [...list, result.item]);
    setBody('');
    setSent(true);
    announce?.(labels.sent);
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby={`${id}-title`} data-testid="article-comments">
      <SectionTitle id={`${id}-title`}>
        {labels.title}
      </SectionTitle>
      {all.length === 0 ? (
        <p className="text-secondary-foreground">{labels.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {all.map((item) => (
            <li key={item.id} className="flex flex-col gap-1 py-3" data-comment={item.id} data-status={item.status}>
              <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
                <span className="font-medium text-foreground">{item.mine ? labels.mine : (item.authorName ?? labels.anonymous)}</span>
                <time dateTime={item.createdIso}>{item.createdLabel}</time>
                {item.status === 'pending' && <StatusLabel tone="orange">{labels.pending}</StatusLabel>}
                {item.status === 'rejected' && <StatusLabel tone="danger">{labels.rejected}</StatusLabel>}
              </div>
              <CommentBody body={item.body} />
              {item.status === 'rejected' && item.rejectReason && <p className="text-sm text-secondary-foreground">{labels.rejectedReason.replace('{reason}', () => item.rejectReason ?? '')}</p>}
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor={`${id}-body`} className="text-sm font-medium text-foreground">
          {labels.label}
        </label>
        <Textarea id={`${id}-body`} name="body" required maxLength={COMMENT_BODY_MAX} value={body} onChange={(event) => setBody(event.target.value)} aria-describedby={`${id}-hint`} aria-invalid={error === 'invalid' || undefined} />
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {labels.hint} {labels.intro}
        </p>
        <Button type="submit" className="self-start" disabled={busy || body.trim() === ''} aria-busy={busy || undefined}>
          {labels.send}
        </Button>
        {sent && (
          <p role={announce ? undefined : 'status'} className="text-sm font-medium">
            {labels.sent}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-on-bg">
            {labels.errors[error]}
          </p>
        )}
      </form>
    </section>
  );
}
