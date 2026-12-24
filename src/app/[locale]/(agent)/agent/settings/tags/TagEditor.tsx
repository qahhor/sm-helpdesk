'use client';

import { Check, Tag as TagIcon } from 'lucide-react';
import { useActionState, useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import type { TagColor } from '@/modules/hdr/api';
import { TagChip } from '@/ui/agent/TagChip';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button-variants';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { saveTagAction, type TagState } from './actions';
import { type Filters, queryFor, TAGS_PATH } from './directory';

type Labels = {
  title: string; name: string; hint: string; description: string; descriptionHint: string; color: string; colors: { value: TagColor; label: string }[];
  preview: string; example: string; impact: string; save: string; cancel: string; reauth: string;
};

export function TagEditor({ current, initial, labels, filters, reauthHref, maxLength, descriptionMax }: {
  current?: { tagId: string; name: string; color: TagColor; description: string | null };
  initial: string;
  maxLength: number;
  descriptionMax: number;
  labels: Labels;
  filters: Filters;
  reauthHref: string;
}) {
  const [state, action, pending] = useActionState<TagState, FormData>(saveTagAction, {});
  const [name, setName] = useState(state.name ?? current?.name ?? initial);
  const [color, setColor] = useState<TagColor>(labels.colors.find(c => c.value === state.color)?.value ?? current?.color ?? (filters.color || 'gray'));
  const field = useRef<HTMLInputElement>(null);
  useTypedBeforeHydration(field, true, setName);
  useEffect(() => {
    if (document.activeElement === document.body) field.current?.focus({ preventScroll: true });
  }, []);
  const preview = name.replace(/\s+/gu, ' ').trim();
  const error = state.name === name && state.color === color ? state.error : undefined;
  // При ошибке сервер возвращает состояние, а React запрашивает сброс формы.
  // Не даём браузеру вернуть переключатель цвета к начальному значению.
  return (
    <form onReset={event => event.preventDefault()} id="tag-editor" aria-labelledby="tag-editor-title" action={action} data-tag-editor=""
      className="@container grid min-w-0 scroll-mt-20 gap-3 bg-card-soft p-4">
      {current && <input type="hidden" name="tagId" value={current.tagId} />}
      <input type="hidden" name="find" value={filters.find} />
      <input type="hidden" name="filterColor" value={filters.color} />
      <input type="hidden" name="usage" value={filters.usage} />
      <input type="hidden" name="sort" value={filters.sort} />
      <SectionTitle id="tag-editor-title" as="h3" size="sub" className="flex items-center gap-2">
        <TagIcon aria-hidden className="size-4 text-link" />{labels.title}
      </SectionTitle>
      <div className="grid min-w-0 gap-3 @xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center justify-between gap-1">
            <Label htmlFor="tag-name">{labels.name}</Label>
            <span className="text-caption text-secondary-foreground tabular-nums">{name.length} / {maxLength}</span>
          </div>
          <Input id="tag-name" name="name" ref={field} required maxLength={maxLength} autoComplete="off"
            placeholder={labels.hint} value={name} onChange={event => setName(event.target.value)} readOnly={pending}
            aria-invalid={!!error} aria-describedby={error ? 'tag-error' : undefined} />
        </div>
        <div data-tag-preview="" className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-medium">{labels.preview}</span>
          <div className="flex min-h-field min-w-0 items-center rounded-control border border-border bg-card px-3 py-2">
            <TagChip color={color}>{preview || labels.example}</TagChip>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor="tag-description">{labels.description}</Label>
        <Textarea id="tag-description" name="description" maxLength={descriptionMax} defaultValue={state.description ?? current?.description ?? ''} readOnly={pending}
          aria-describedby="tag-description-hint" className="min-h-16 resize-y text-sm" />
        <p id="tag-description-hint" className="text-caption text-secondary-foreground">{labels.descriptionHint}</p>
      </div>
      <fieldset className="min-w-0" disabled={pending}>
        <legend className="mb-1 text-sm font-medium">{labels.color}</legend>
        <div className="grid grid-cols-1 gap-2 @2xs:grid-cols-2 @2xl:grid-cols-4">
          {labels.colors.map(({ value: tone, label }) => (
            <label key={tone} className={cn(
              'flex min-h-control cursor-pointer items-center justify-between gap-1 rounded-control border px-2 py-1 has-focus-visible:ring-2 has-focus-visible:ring-ring',
              tone === color ? 'border-ring bg-selected' : 'border-border bg-card hover:border-ring',
            )}>
              <input type="radio" name="color" value={tone} checked={color === tone}
                onChange={() => setColor(tone)} className="size-4 shrink-0 cursor-pointer accent-primary" />
              <TagChip className="me-auto px-1.5 @md:px-2.5" color={tone}>{label}</TagChip>
              {tone === color && <Check aria-hidden className="hidden size-4 shrink-0 text-link @sm:block" />}
            </label>
          ))}
        </div>
      </fieldset>
      {current && <p className="text-sm text-secondary-foreground">{labels.impact}</p>}
      {error && <Alert tone="danger"><span id="tag-error">{error}</span>
        {state.reauth && <a className="ms-2 font-semibold underline" href={reauthHref}>{labels.reauth}</a>}
      </Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton disabled={pending}>{labels.save}</SubmitButton>
        <Link href={TAGS_PATH + queryFor(filters)} scroll={false} className={buttonVariants({ variant: 'ghost' })}>{labels.cancel}</Link>
      </div>
    </form>
  );
}
